'use strict';

const { getFirebaseAdmin } = require('./firebase-admin');
const { httpError } = require('./service');

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function sendJson(res, statusCode, body) {
  setCorsHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    return JSON.parse(req.body);
  }

  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw httpError(400, 'INVALID_JSON', 'Body permintaan harus berupa JSON yang valid.');
  }
}

async function requireAuthenticatedUid(req, auth) {
  const header = req.headers?.authorization || req.headers?.Authorization || '';
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    throw httpError(401, 'UNAUTHORIZED', 'Token autentikasi Firebase tidak ditemukan.');
  }
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken) {
    throw httpError(401, 'UNAUTHORIZED', 'Token autentikasi Firebase kosong.');
  }
  try {
    const decoded = await auth.verifyIdToken(idToken);
    return decoded.uid;
  } catch {
    throw httpError(401, 'UNAUTHORIZED', 'Sesi login tidak valid atau telah kedaluwarsa.');
  }
}

function makeDefaultDeps() {
  const { auth, db, Timestamp } = getFirebaseAdmin();
  return {
    auth,
    db,
    makeTimestamp: (date) => Timestamp.fromDate(date instanceof Date ? date : new Date(date)),
  };
}

function withErrorHandling(handler) {
  return async (req, res) => {
    setCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    try {
      await handler(req, res);
    } catch (error) {
      const statusCode =
        typeof error?.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
          ? error.statusCode
          : 500;
      const code = typeof error?.code === 'string' ? error.code : 'INTERNAL_ERROR';
      const message =
        statusCode >= 500
          ? 'Terjadi kesalahan internal pada layanan pembayaran.'
          : error?.message || 'Permintaan tidak dapat diproses.';
      if (statusCode >= 500) {
        console.error('Payment backend error:', error);
      }
      sendJson(res, statusCode, { error: code, message });
    }
  };
}

module.exports = {
  makeDefaultDeps,
  readJsonBody,
  requireAuthenticatedUid,
  sendJson,
  withErrorHandling,
};
