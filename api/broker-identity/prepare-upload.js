const {
  callRpc,
  callStorage,
  encodeObjectPath,
  getAuthenticatedUser,
  getConfig,
  getProfile,
  readBody,
  sendJson
} = require('../_broker-identity');
const { applyApiMiddleware } = require('../_middleware');

const allowedMimeTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);

module.exports = async function handler(req, res) {
  if (!applyApiMiddleware(req, res, { limit: 60 })) return;
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST to prepare a document upload.' });
  try {
    const config = getConfig();
    const user = await getAuthenticatedUser(req, config);
    if (!user?.id) return sendJson(res, 401, { error: 'Sign in as a broker before uploading a document.' });
    const profile = await getProfile(config, user.id);
    if (profile?.role !== 'Broker') return sendJson(res, 403, { error: 'Only broker accounts can upload identity documents.' });

    const body = await readBody(req);
    if (body.document_type !== 'Aadhaar') return sendJson(res, 400, { error: 'Only Aadhaar cards can be submitted.' });
    if (!allowedMimeTypes.has(body.file_type)) return sendJson(res, 400, { error: 'Upload a PDF, JPEG, or PNG file.' });
    if (!Number.isInteger(body.file_size) || body.file_size < 1 || body.file_size > 10 * 1024 * 1024) {
      return sendJson(res, 400, { error: 'The document must be smaller than 10 MB.' });
    }

    const upload = await callRpc(config, 'create_broker_identity_upload_session', {
      p_broker_id: user.id,
      p_document_type: 'Aadhaar',
      p_ttl_seconds: 900
    });
    if (!upload?.object_key || !upload?.upload_session_id) {
      throw new Error('Upload authorization was not created.');
    }

    const signedUpload = await callStorage(
      config,
      `/object/upload/sign/broker-identity-documents/${encodeObjectPath(upload.object_key)}`,
      { upsert: false }
    );
    if (!signedUpload?.token) throw new Error('The storage service did not issue an upload token.');

    return sendJson(res, 200, {
      upload_session_id: upload.upload_session_id,
      path: upload.object_key,
      token: signedUpload.token
    });
  } catch (error) {
    console.error('Broker identity upload preparation failed:', error.status || error.name || 'unknown');
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500
      ? error.status
      : 500;
    return sendJson(res, status, { error: error.message || 'Could not prepare the document upload.' });
  }
};
