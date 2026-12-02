'use strict';

const {
  makeDefaultDeps,
  readJsonBody,
  sendJson,
  withErrorHandling,
} = require('../../../lib/http');
const { handleMidtransWebhook } = require('../../../lib/service');

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode POST.' });
    return;
  }

  const deps = makeDefaultDeps();
  const payload = await readJsonBody(req);
  const result = await handleMidtransWebhook({ payload, deps });

  sendJson(res, 200, result);
});
