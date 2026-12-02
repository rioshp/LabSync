'use strict';

const { sendJson, withErrorHandling } = require('../lib/http');

module.exports = withErrorHandling(async (req, res) => {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED', message: 'Gunakan metode GET.' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    service: 'labsync-payment-backend',
    mode: String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true'
      ? 'production'
      : 'sandbox',
  });
});
