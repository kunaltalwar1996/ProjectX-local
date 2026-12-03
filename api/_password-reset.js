const crypto = require('node:crypto');
const nodemailer = require('nodemailer');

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
  const rawSupabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  // Accept a URL even if an environment dashboard accidentally pasted several
  // KEY=value entries into this one value. Never include the raw value in errors.
  const supabaseUrl = rawSupabaseUrl.match(/https?:\/\/[^\s"'<>]+/i)?.[0]?.replace(/[),]+$/, '');
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const smtpHost = process.env.SMTP_HOST;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const from = process.env.SMTP_FROM || process.env.EMAIL_FROM || smtpUser;
  if (!supabaseUrl || !serviceKey) throw new Error('Password reset is not configured: add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to the server environment.');
  if (!smtpHost || !smtpUser || !smtpPass || !from) throw new Error('Password reset email is not configured: add SMTP_HOST, SMTP_USER, SMTP_PASS, and SMTP_FROM to the server environment.');
  return { supabaseUrl: supabaseUrl.replace(/\/$/, ''), serviceKey, smtpHost, smtpUser, smtpPass, from };
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

function hashOtp(email, otp) {
  const secret = process.env.PASSWORD_RESET_OTP_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!secret) throw new Error('Password reset is not configured: add a server-side OTP signing secret.');
  return crypto.createHmac('sha256', secret).update(`${email}:${otp}`).digest('hex');
}

function serviceHeaders(config, extra = {}) {
  const headers = {
    apikey: config.serviceKey,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra
  };
  // New sb_secret keys are opaque API keys, not JWTs. Legacy service_role
  // keys are JWTs and still need the Bearer header for older projects.
  if (config.serviceKey.startsWith('eyJ')) headers.Authorization = `Bearer ${config.serviceKey}`;
  return headers;
}

async function supabaseRpc(config, name, body) {
  const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: serviceHeaders(config),
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.message || 'The database could not process the password reset.');
  return Array.isArray(result) ? result[0] : result;
}

function createMailer(config) {
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465;
  return nodemailer.createTransport({
    host: config.smtpHost,
    port,
    secure,
    auth: { user: config.smtpUser, pass: config.smtpPass },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

async function sendOtpEmail(config, email, otp) {
  const mailer = createMailer(config);
  await mailer.sendMail({
    from: config.from,
    to: email,
    subject: 'Your ProjectX password reset code',
    text: `Your ProjectX password reset code is ${otp}. It expires in 3 minutes. If you did not request this, you can ignore this email.`,
    html: `<div style="background:#f8fafc;padding:32px;font-family:Arial,sans-serif;color:#0f172a"><div style="max-width:520px;margin:auto;background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:32px"><div style="font-size:12px;font-weight:700;letter-spacing:2px;color:#4f46e5;text-transform:uppercase">ProjectX account security</div><h1 style="font-size:24px;margin:14px 0 8px">Reset your password</h1><p style="font-size:15px;line-height:1.6;color:#475569">Enter this one-time code to choose a new password. It expires in <strong>3 minutes</strong>.</p><div style="margin:24px 0;padding:18px;border-radius:14px;background:#eef2ff;text-align:center;font-size:34px;font-weight:800;letter-spacing:10px;color:#1e1b4b">${otp}</div><p style="font-size:13px;color:#64748b">If you did not request this reset, ignore this email. Your password will not change.</p></div></div>`
  });
}

module.exports = { sendJson, readBody, getConfig, normalizeEmail, hashOtp, serviceHeaders, supabaseRpc, sendOtpEmail };
