const windows = new Map();
const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 120;

const ALLOWED_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.co.in'
]);

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
}

function getClientKey(req) {
  const forwardedFor = req.headers['x-forwarded-for'];
  const ip = typeof forwardedFor === 'string' ? forwardedFor.split(',')[0].trim() : '';
  return ip || req.socket?.remoteAddress || 'unknown';
}

function applyApiMiddleware(req, res, { limit = DEFAULT_LIMIT } = {}) {
  applySecurityHeaders(res);
  const now = Date.now();
  if (windows.size > 5000) {
    for (const [storedKey, storedEntry] of windows) {
      if (now - storedEntry.startedAt >= WINDOW_MS) windows.delete(storedKey);
    }
  }
  const pathname = String(req.url || '/').split('?')[0];
  const key = `${getClientKey(req)}:${pathname}`;
  let entry = windows.get(key);
  if (!entry || now - entry.startedAt >= WINDOW_MS) {
    entry = { startedAt: now, count: 0 };
    windows.set(key, entry);
  }
  entry.count += 1;
  if (entry.count <= limit) return true;

  const retryAfter = Math.max(1, Math.ceil((WINDOW_MS - (now - entry.startedAt)) / 1000));
  res.statusCode = 429;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Retry-After', String(retryAfter));
  res.end(JSON.stringify({ error: 'Too many requests. Please wait a moment and try again.' }));
  return false;
}

function isAllowedEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) return false;
  return ALLOWED_EMAIL_DOMAINS.has(email.slice(email.lastIndexOf('@') + 1));
}

module.exports = { applyApiMiddleware, isAllowedEmail };
