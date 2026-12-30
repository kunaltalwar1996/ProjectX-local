const {
  callStorage,
  encodeObjectPath,
  getAuthenticatedUser,
  getConfig,
  getProfile,
  readBody,
  sendJson,
  signedUrlFromStorageResponse,
  writeAuditEvent
} = require('../_broker-identity');
const { applyApiMiddleware } = require('../_middleware');

function normalizeId(value) {
  return typeof value === 'string' ? value.toLowerCase() : '';
}

module.exports = async function handler(req, res) {
  if (!applyApiMiddleware(req, res, { limit: 60 })) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST to access a verification document.' });
  try {
    const config = getConfig();
    const user = await getAuthenticatedUser(req, config);
    if (!user?.id) return sendJson(res, 401, { error: 'Sign in to review verification documents.' });
    const profile = await getProfile(config, user.id);
    const currentRole = profile?.role === 'Employee' ? profile.employee_type : profile?.role;
    const isAdmin = currentRole === 'Admin';
    const isEmployee2 = currentRole === 'Employee 2';
    if (!isAdmin && !isEmployee2) return sendJson(res, 403, { error: 'You are not authorized to review verification documents.' });

    const body = await readBody(req);
    const submissionId = String(body.submission_id || '');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(submissionId)) {
      return sendJson(res, 400, { error: 'A valid submission is required.' });
    }
    const expectedBrokerId = body.broker_id == null ? null : normalizeId(String(body.broker_id));
    if (expectedBrokerId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(expectedBrokerId)) {
      return sendJson(res, 400, { error: 'A valid broker is required.' });
    }

    const query = new URLSearchParams({
      id: `eq.${submissionId}`,
      select: 'id,broker_id,object_key,review_status,withdrawn_at,superseded_at,assigned_reviewer_id'
    });
    const response = await fetch(`${config.supabaseUrl}/rest/v1/broker_verification_submissions?${query}`, {
      headers: {
        apikey: config.serviceKey,
        ...(config.serviceKey.startsWith('eyJ') ? { Authorization: `Bearer ${config.serviceKey}` } : {})
      }
    });
    const rows = await response.json().catch(() => null);
    if (!response.ok) throw new Error('Could not load the verification submission.');
    const submission = Array.isArray(rows) ? rows[0] : null;
    if (!submission || (expectedBrokerId && normalizeId(submission.broker_id) !== expectedBrokerId)
      || submission.review_status !== 'Pending' || submission.withdrawn_at || submission.superseded_at) {
      return sendJson(res, 404, { error: 'This submission is no longer available for review.' });
    }
    if (isEmployee2 && normalizeId(submission.assigned_reviewer_id) !== normalizeId(user.id)) {
      return sendJson(res, 403, { error: 'This submission is assigned to another reviewer.' });
    }

    await writeAuditEvent(config, [
      { broker_id: submission.broker_id, submission_id: submission.id, actor_id: user.id, event_type: 'review_url_requested' }
    ]);

    const signedDocument = await callStorage(
      config,
      `/object/sign/broker-identity-documents/${encodeObjectPath(submission.object_key)}`,
      { expiresIn: 300 }
    );
    const url = signedUrlFromStorageResponse(config, signedDocument);
    if (!url) throw new Error('The storage service did not return a document URL.');

    await writeAuditEvent(config, [
      { broker_id: submission.broker_id, submission_id: submission.id, actor_id: user.id, event_type: 'review_url_issued' }
    ]);
    return sendJson(res, 200, { document_url: url, expires_in: 300 });
  } catch (error) {
    console.error('Broker identity document access failed:', error.status || error.name || 'unknown');
    const status = error.status === 401 || error.status === 403 ? error.status : 500;
    return sendJson(res, status, { error: error.message || 'Could not open this document.' });
  }
};
