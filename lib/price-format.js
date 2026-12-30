const numberFormat = new Intl.NumberFormat('en-IN', {
  maximumFractionDigits: 2,
  minimumFractionDigits: 0
});

const formatNumber = value => numberFormat.format(value);

function normalizeSalePriceToCrores(amount) {
  // Sale prices entered through the listing form are stored in crores. Treat
  // very large legacy values as rupees so they do not render as millions of Cr.
  return amount >= 100_000 ? amount / 10_000_000 : amount;
}

export function formatListingPrice(price, intent, { html = false, compact = false } = {}) {
  if (price == null || price === '') return 'Price on Request';
  const amount = Number(price);
  if (!Number.isFinite(amount) || amount < 0) return 'Price on Request';

  if (intent === 'Rent') {
    let formattedAmount = `₹${formatNumber(amount)}`;
    if (compact && amount >= 10_000_000) formattedAmount = `₹${formatNumber(amount / 10_000_000)}Cr`;
    else if (compact && amount >= 100_000) formattedAmount = `₹${formatNumber(amount / 100_000)}L`;
    else if (compact && amount >= 1_000) formattedAmount = `₹${formatNumber(amount / 1_000)}k`;
    const suffix = html
      ? '<span class="text-[10px] font-normal text-slate-400">/mo</span>'
      : '/mo';
    return `${formattedAmount}${suffix}`;
  }

  const croreAmount = normalizeSalePriceToCrores(amount);
  if (croreAmount >= 1) {
    return `₹${formatNumber(croreAmount)}${compact ? 'Cr' : ' Cr'}`;
  }
  const lakhAmount = croreAmount * 100;
  return `₹${formatNumber(lakhAmount)}${compact ? 'L' : ' Lac'}`;
}
