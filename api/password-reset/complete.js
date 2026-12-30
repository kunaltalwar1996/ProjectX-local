const { applyApiMiddleware } = require('../_middleware');
const { sendJson, readBody, getConfig, normalizeEmail, hashOtp, serviceHeaders, supabaseRpc } = require('../_password-reset');

module.exports = async function handler(req, res) {
  if (!applyApiMiddleware(req, res, { limit: 20 })) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST to reset the password.' });
  try {
    const body = await readBody(req);
    const email = normalizeEmail(body?.email);
    const otp = String(body?.otp || '').trim();
    const password = String(body?.password || '');
    if (!email) return sendJson(res, 400, { error: 'Enter the email address used to request the code.' });
    if (!/^\d{6}$/.test(otp)) return sendJson(res, 400, { error: 'Enter the 6-digit verification code.' });
    if (password.length < 8 || password.length > 128) return sendJson(res, 400, { error: 'Use a password between 8 and 128 characters.' });

    const config = getConfig();
    const otpHash = hashOtp(email, otp);
    const result = await supabaseRpc(config, 'consume_password_reset_otp', {
      p_email: email,
      p_otp_hash: otpHash,
      p_now: new Date().toISOString()
    });
    if (result?.result === 'expired') return sendJson(res, 400, { error: 'That code has expired. Request a new one to continue.' });
    if (result?.result === 'locked') return sendJson(res, 429, { error: 'Too many incorrect codes. Request a new code and try again.' });
    if (result?.result !== 'verified' || !result.user_id) return sendJson(res, 400, { error: 'That verification code is incorrect. Check it and try again.' });

    const response = await fetch(`${config.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(result.user_id)}`, {
      method: 'PUT',
      headers: serviceHeaders(config),
      body: JSON.stringify({ password })
    });
    const authResult = await response.json().catch(() => null);
    if (!response.ok) {
      console.error('Supabase Auth password update failed:', authResult?.message || response.status);
      return sendJson(res, 502, { error: 'The code was verified, but the password could not be updated. Request a new code and try again.' });
    }
    return sendJson(res, 200, { ok: true });
  } catch (error) {
    console.error('Password reset completion failed:', error.code || error.name || 'unknown error');
    return sendJson(res, 500, { error: 'We could not reset the password right now. Check the server configuration and try again.' });
  }
};
