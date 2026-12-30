function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 16384) throw new Error('Request is too large.');
  }
  try { return JSON.parse(raw || '{}'); }
  catch { throw new Error('Enter a valid request.'); }
}

function getConfig() {
  const rawUrl = process.env.SUPABASE_URL || '';
  const supabaseUrl = rawUrl.match(/https?:\/\/[^\s"'<>]+/i)?.[0]?.replace(/[),]+$/, '').replace(/\/$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !serviceKey || !anonKey) {
    throw new Error('Configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY), and SUPABASE_ANON_KEY for the server-side broker identity API.');
  }
  return { supabaseUrl, serviceKey, anonKey };
}

function serviceHeaders(config, extra = {}) {
  const headers = {
    apikey: config.serviceKey,
    Accept: 'application/json',
    ...extra
  };
  if (config.serviceKey.startsWith('eyJ')) {
    headers.Authorization = `Bearer ${config.serviceKey}`;
  }
  return headers;
}

function getBearerToken(req) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] || null;
}

async function getAuthenticatedUser(req, config) {
  const token = getBearerToken(req);
  if (!token) return null;
  const response = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok) return null;
  return response.json();
}

async function getProfile(config, userId) {
  const query = new URLSearchParams({
    id: `eq.${userId}`,
    select: 'id,role,employee_type'
  });
  const response = await fetch(`${config.supabaseUrl}/rest/v1/profiles?${query}`, {
    headers: serviceHeaders(config)
  });
  const rows = await response.json().catch(() => null);
  if (!response.ok) throw new Error('Could not verify the account role.');
  return Array.isArray(rows) ? rows[0] || null : null;
}

async function callRpc(config, name, body, token = null) {
  const headers = serviceHeaders(config, { 'Content-Type': 'application/json' });
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(result?.message || 'The verification service could not process the request.');
    error.status = response.status;
    throw error;
  }
  return Array.isArray(result) ? result[0] : result;
}

async function callStorage(config, pathname, body) {
  const response = await fetch(`${config.supabaseUrl}/storage/v1${pathname}`, {
    method: 'POST',
    headers: serviceHeaders(config, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(result?.message || result?.error || 'Private document storage could not process the request.');
    error.status = response.status;
    throw error;
  }
  return result;
}

async function writeAuditEvent(config, values) {
  const response = await fetch(`${config.supabaseUrl}/rest/v1/broker_verification_audit_events`, {
    method: 'POST',
    headers: serviceHeaders(config, {
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    }),
    body: JSON.stringify(values)
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.message || 'Could not record the document access audit event.');
  }
}

function encodeObjectPath(path) {
  return String(path).split('/').map(segment => encodeURIComponent(segment)).join('/');
}

function signedUrlFromStorageResponse(config, response) {
  if (!response?.signedURL) return null;
  if (/^https?:\/\//i.test(response.signedURL)) return response.signedURL;
  return `${config.supabaseUrl}/storage/v1${response.signedURL.startsWith('/') ? '' : '/'}${response.signedURL}`;
}

module.exports = {
  callRpc,
  callStorage,
  encodeObjectPath,
  getAuthenticatedUser,
  getBearerToken,
  getConfig,
  getProfile,
  readBody,
  sendJson,
  signedUrlFromStorageResponse,
  writeAuditEvent
};
