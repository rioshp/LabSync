'use strict';

const {
  makeDefaultDeps,
  readJsonBody,
  requireAuthenticatedUid,
  sendJson,
  withErrorHandling,
} = require('../../lib/http');
const { handleCreatePayment } = require('../../lib/service');

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode POST.' });
    return;
  }

  const deps = makeDefaultDeps();
  const uid = await requireAuthenticatedUid(req, deps.auth);
  const body = await readJsonBody(req);
  const result = await handleCreatePayment({
    uid,
    fineId: body.fineId,
    deps,
  });

  sendJson(res, 200, result);
});
