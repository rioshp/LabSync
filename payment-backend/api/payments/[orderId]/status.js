'use strict';

const {
  makeDefaultDeps,
  requireAuthenticatedUid,
  sendJson,
  withErrorHandling,
} = require('../../../lib/http');
const { handleSyncPaymentStatus } = require('../../../lib/service');

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode GET.' });
    return;
  }

  const deps = makeDefaultDeps();
  const uid = await requireAuthenticatedUid(req, deps.auth);
  const orderId = Array.isArray(req.query?.orderId) ? req.query.orderId[0] : req.query?.orderId;
  const result = await handleSyncPaymentStatus({ uid, orderId, deps });

  sendJson(res, 200, result);
});
