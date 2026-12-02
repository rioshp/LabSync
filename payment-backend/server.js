'use strict';

const http = require('node:http');

const healthHandler = require('./api/health');
const createPaymentHandler = require('./api/payments/create');
const webhookHandler = require('./api/payments/midtrans/webhook');
const statusHandler = require('./api/payments/[orderId]/status');
const { sendJson } = require('./lib/http');

const PORT = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  if (pathname === '/api/health') {
    await healthHandler(req, res);
    return;
  }

  if (pathname === '/api/payments/create') {
    await createPaymentHandler(req, res);
    return;
  }

  if (pathname === '/api/payments/midtrans/webhook') {
    await webhookHandler(req, res);
    return;
  }

  const statusMatch = pathname.match(/^\/api\/payments\/([^/]+)\/status$/);
  if (statusMatch) {
    req.query = { orderId: decodeURIComponent(statusMatch[1]) };
    await statusHandler(req, res);
    return;
  }

  sendJson(res, 404, { error: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`LabSync Payment Backend listening on http://localhost:${PORT}`);
  });
}

module.exports = { server };
