'use strict';

const crypto = require('node:crypto');

const SNAP_EXPIRY_MINUTES = 60;

function isProduction() {
  return String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
}

function getMidtransServerKey() {
  const key = process.env.MIDTRANS_SERVER_KEY?.trim();
  if (!key) {
    const err = new Error('MIDTRANS_SERVER_KEY belum dikonfigurasi pada backend.');
    err.statusCode = 500;
    err.code = 'MIDTRANS_CONFIG_MISSING';
    throw err;
  }
  return key;
}

function getSnapBaseUrl() {
  return isProduction() ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
}

function getCoreApiBaseUrl() {
  return isProduction() ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
}

function buildBasicAuthHeader(serverKey) {
  return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`;
}

function formatSnapStartTime(date) {
  // Midtrans expects "yyyy-MM-dd hh:mm:ss +0700"
  const offsetMs = 7 * 60 * 60 * 1000;
  const local = new Date(date.getTime() + offsetMs);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} ` +
    `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())} +0700`
  );
}

/**
 * Verifies Midtrans webhook SHA-512 signature with safe length check before timingSafeEqual.
 */
function verifyMidtransSignature({ orderId, statusCode, grossAmount, signatureKey, serverKey }) {
  if (
    typeof orderId !== 'string' ||
    typeof statusCode !== 'string' ||
    typeof grossAmount !== 'string' ||
    typeof signatureKey !== 'string' ||
    typeof serverKey !== 'string' ||
    !orderId ||
    !statusCode ||
    !grossAmount ||
    !signatureKey ||
    !serverKey
  ) {
    return false;
  }

  const expected = crypto
    .createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(signatureKey.trim().toLowerCase(), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Maps Midtrans transaction_status + fraud_status to LabSync payment & fine statuses.
 */
function mapMidtransStatus(transactionStatus, fraudStatus) {
  const tx = String(transactionStatus || '').toLowerCase();
  const fraud = String(fraudStatus || '').toLowerCase();

  if (tx === 'settlement') {
    return { paymentStatus: 'success', fineStatus: 'paid' };
  }
  if (tx === 'capture') {
    if (!fraud || fraud === 'accept') {
      return { paymentStatus: 'success', fineStatus: 'paid' };
    }
    if (fraud === 'challenge') {
      return { paymentStatus: 'pending', fineStatus: 'pending' };
    }
    return { paymentStatus: 'failed', fineStatus: 'failed' };
  }
  if (tx === 'pending' || tx === 'authorize') {
    return { paymentStatus: 'pending', fineStatus: 'pending' };
  }
  if (['deny', 'cancel', 'expire', 'failure', 'refund', 'partial_refund', 'chargeback'].includes(tx)) {
    return { paymentStatus: 'failed', fineStatus: 'failed' };
  }
  return { paymentStatus: 'pending', fineStatus: 'pending' };
}

function createOrderId(nowMs = Date.now()) {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `LS-${nowMs}-${rand}`;
}

async function createSnapTransaction({
  orderId,
  amount,
  fine,
  customerEmail,
  now = new Date(),
  fetchImpl = globalThis.fetch,
}) {
  const serverKey = getMidtransServerKey();
  const moduleTitle = String(fine?.sessionSnapshot?.moduleTitle || 'Denda Keterlambatan Praktikum').slice(0, 50);
  const className = String(fine?.sessionSnapshot?.className || '').slice(0, 50);
  const itemName = (className ? `Denda ${className} - ${moduleTitle}` : `Denda ${moduleTitle}`).slice(0, 50);

  const payload = {
    transaction_details: {
      order_id: orderId,
      gross_amount: amount,
    },
    item_details: [
      {
        id: String(fine?.id || orderId).slice(0, 50),
        price: amount,
        quantity: 1,
        name: itemName,
      },
    ],
    customer_details: {
      first_name: String(fine?.studentNameSnapshot || 'Praktikan').slice(0, 50),
      ...(customerEmail ? { email: customerEmail } : {}),
    },
    expiry: {
      start_time: formatSnapStartTime(now),
      unit: 'minutes',
      duration: SNAP_EXPIRY_MINUTES,
    },
  };

  const response = await fetchImpl(`${getSnapBaseUrl()}/snap/v1/transactions`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: buildBasicAuthHeader(serverKey),
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.token !== 'string' || typeof data.redirect_url !== 'string') {
    const err = new Error(
      Array.isArray(data.error_messages)
        ? data.error_messages.join('; ')
        : data.status_message || 'Midtrans Snap API mengembalikan respons gagal.',
    );
    err.statusCode = 502;
    err.code = 'MIDTRANS_ERROR';
    throw err;
  }

  return {
    snapToken: data.token,
    redirectUrl: data.redirect_url,
    expiresAt: new Date(now.getTime() + SNAP_EXPIRY_MINUTES * 60 * 1000),
  };
}

async function fetchMidtransTransactionStatus(orderId, { fetchImpl = globalThis.fetch } = {}) {
  const serverKey = getMidtransServerKey();
  const response = await fetchImpl(
    `${getCoreApiBaseUrl()}/v2/${encodeURIComponent(orderId)}/status`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: buildBasicAuthHeader(serverKey),
      },
    },
  );

  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 404) {
    const err = new Error(data.status_message || 'Gagal memeriksa status transaksi ke Midtrans.');
    err.statusCode = 502;
    err.code = 'MIDTRANS_STATUS_ERROR';
    throw err;
  }

  return {
    notFound: response.status === 404 || String(data.status_code) === '404',
    orderId: data.order_id || orderId,
    transactionId: data.transaction_id || null,
    transactionStatus: data.transaction_status || null,
    fraudStatus: data.fraud_status || null,
    paymentType: data.payment_type || null,
    settlementTime: data.settlement_time || null,
  };
}

module.exports = {
  SNAP_EXPIRY_MINUTES,
  createOrderId,
  createSnapTransaction,
  fetchMidtransTransactionStatus,
  getMidtransServerKey,
  mapMidtransStatus,
  verifyMidtransSignature,
};
