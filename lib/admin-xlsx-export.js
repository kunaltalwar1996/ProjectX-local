import { strToU8, zipSync } from 'fflate';

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SPREADSHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RELATIONSHIP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function escapeXml(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function columnName(index) {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  }
  return name;
}

function cellXml(reference, value, styleId) {
  const style = styleId ? ` s="${styleId}"` : '';
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const serial = value.getTime() / 86400000 + 25569;
    return `<c r="${reference}"${style || ' s="2"'}><v>${serial}</v></c>`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${reference}"${style}><v>${value}</v></c>`;
  }
  if (typeof value === 'boolean') {
    return `<c r="${reference}"${style} t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  return `<c r="${reference}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function worksheetXml(sheet) {
  if (!Array.isArray(sheet.columns) || sheet.columns.length === 0 || !Array.isArray(sheet.rows)) {
    throw new TypeError(`Worksheet "${sheet.name}" must have columns and rows.`);
  }

  const allRows = [sheet.columns, ...sheet.rows];
  const rowsXml = allRows.map((row, rowIndex) => {
    if (!Array.isArray(row)) {
      throw new TypeError(`Worksheet "${sheet.name}" contains an invalid row.`);
    }
    const cells = row.map((value, columnIndex) => {
      let styleId = rowIndex === 0 ? 1 : 5;
      if (rowIndex > 0) {
        const format = sheet.columnFormats && sheet.columnFormats[columnIndex];
        if (format === 'date' && value instanceof Date) styleId = 2;
        else if (format === 'currency' && typeof value === 'number') styleId = 3;
        else if (format === 'percentage' && typeof value === 'number') styleId = 4;
      }
      return cellXml(`${columnName(columnIndex)}${rowIndex + 1}`, value, styleId);
    }).join('');
    return rowIndex === 0
      ? `<row r="1" ht="28" customHeight="1">${cells}</row>`
      : `<row r="${rowIndex + 1}" ht="21" customHeight="1">${cells}</row>`;
  }).join('');
  const lastColumn = columnName(Math.max(0, sheet.columns.length - 1));
  const lastRow = Math.max(1, allRows.length);
  const widths = sheet.columnWidths || sheet.columns.map(column =>
    Math.min(48, Math.max(16, String(column).length + 4))
  );
  const columnsXml = widths.map((width, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${Math.max(8, Math.min(80, Number(width) || 16))}" customWidth="1"/>`
  ).join('');

  return `${XML_HEADER}<worksheet xmlns="${SPREADSHEET_NS}"><dimension ref="A1:${lastColumn}${lastRow}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="21"/><cols>${columnsXml}</cols><sheetData>${rowsXml}</sheetData><autoFilter ref="A1:${lastColumn}${lastRow}"/></worksheet>`;
}

function stylesXml() {
  const currencyFormat = escapeXml('"₹"#,##0.00;[Red]-"₹"#,##0.00');
  return `${XML_HEADER}<styleSheet xmlns="${SPREADSHEET_NS}"><numFmts count="1"><numFmt numFmtId="164" formatCode="${currencyFormat}"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Aptos"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Aptos"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17365D"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFD9E2F3"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf><xf numFmtId="22" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="10" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

export function createAdminWorkbook(sheets) {
  if (!Array.isArray(sheets) || sheets.length === 0) {
    throw new TypeError('At least one worksheet is required.');
  }

  const names = new Set();
  for (const sheet of sheets) {
    if (!sheet.name || sheet.name.length > 31 || /[\\/*?:[\]]/.test(sheet.name) || names.has(sheet.name)) {
      throw new TypeError(`Invalid or duplicate worksheet name: "${sheet.name}".`);
    }
    names.add(sheet.name);
  }

  const files = {};
  const sheetOverrides = sheets.map((_, index) =>
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  ).join('');
  files['[Content_Types].xml'] = strToU8(
    `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheetOverrides}</Types>`
  );
  files['_rels/.rels'] = strToU8(
    `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
  );
  files['xl/workbook.xml'] = strToU8(
    `${XML_HEADER}<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="${RELATIONSHIP_NS}"><bookViews><workbookView activeTab="0" firstSheet="0"/></bookViews><sheets>${sheets.map((sheet, index) =>
      `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
    ).join('')}</sheets></workbook>`
  );
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
    ).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
  );
  files['xl/styles.xml'] = strToU8(stylesXml());
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet));
  });

  return zipSync(files, { level: 1 });
}
