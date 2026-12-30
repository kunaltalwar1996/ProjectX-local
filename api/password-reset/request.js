const crypto = require('node:crypto');
const { applyApiMiddleware } = require('../_middleware');
const { sendJson, readBody, getConfig, normalizeEmail, hashOtp, supabaseRpc, sendOtpEmail } = require('../_password-reset');

module.exports = async function handler(req, res) {
  if (!applyApiMiddleware(req, res, { limit: 10 })) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST to request a reset code.' });
  try {
    const body = await readBody(req);
    const email = normalizeEmail(body?.email);
    if (!email) return sendJson(res, 400, { error: 'Enter a valid email address.' });
    const config = getConfig();
    const otp = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const otpHash = hashOtp(email, otp);
    const issuedAt = new Date();
    const result = await supabaseRpc(config, 'issue_password_reset_otp', {
      p_email: email,
      p_otp_hash: otpHash,
      p_now: issuedAt.toISOString()
    });

    if (result?.result === 'not_found') return sendJson(res, 404, { error: 'No Dhundho account was found for that email address. Check it and try again.' });
    if (result?.result === 'cooldown') return sendJson(res, 429, { error: `Please wait ${result.retry_after || 60} seconds before requesting another code.`, retryAfter: result.retry_after || 60 });
    if (result?.result === 'rate_limited') return sendJson(res, 429, { error: `Too many reset codes were requested. Try again in ${Math.ceil((result.retry_after || 3600) / 60)} minutes.`, retryAfter: result.retry_after || 3600 });
    if (result?.result !== 'sent') throw new Error('The reset code could not be issued. Try again.');

    try {
      await sendOtpEmail(config, email, otp);
    } catch (mailError) {
      await supabaseRpc(config, 'clear_password_reset_otp', { p_email: email, p_otp_hash: otpHash }).catch(() => {});
      console.error('Password reset email delivery failed:', mailError.code || mailError.name || 'unknown error');
      return sendJson(res, 503, { error: 'We could not send the email right now. Check the SMTP settings and try again shortly.' });
    }

    return sendJson(res, 200, { ok: true, expiresAt: new Date(issuedAt.getTime() + 180000).toISOString(), resendAfter: 60 });
  } catch (error) {
    console.error('Password reset request failed:', error.code || error.name || 'unknown error');
    return sendJson(res, 500, { error: 'We could not start the password reset. Check the server configuration and try again.' });
  }
};
