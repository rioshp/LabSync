'use strict';

const {
  createOrderId,
  createSnapTransaction,
  fetchMidtransTransactionStatus,
  getMidtransServerKey,
  mapMidtransStatus,
  verifyMidtransSignature,
} = require('./midtrans');
const { sendPaymentStatusNotification } = require('./notifications');

function httpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function toIsoString(ts) {
  if (!ts) return null;
  if (typeof ts === 'string') return ts;
  if (ts instanceof Date) return ts.toISOString();
  if (typeof ts.toDate === 'function') return ts.toDate().toISOString();
  if (typeof ts.toMillis === 'function') return new Date(ts.toMillis()).toISOString();
  return null;
}

function toMillis(ts) {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts.toDate === 'function') return ts.toDate().getTime();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function parseSettlementTimestamp(settlementTime, fallbackDate, makeTimestamp) {
  if (typeof settlementTime === 'string' && settlementTime.trim()) {
    // Midtrans settlement_time is usually "YYYY-MM-DD HH:mm:ss" in WIB (+07:00)
    const normalized = settlementTime.includes('T')
      ? settlementTime
      : `${settlementTime.trim().replace(' ', 'T')}+07:00`;
    const parsed = Date.parse(normalized);
    if (Number.isFinite(parsed)) {
      return makeTimestamp(new Date(parsed));
    }
  }
  return makeTimestamp(fallbackDate);
}

/**
 * Applies a server-verified payment status transition to both `payments/{orderId}` and `fines/{fineId}`
 * in a single Firestore transaction without ever mutating `attendances`.
 *
 * Anti race-condition rules:
 * 1. A fine already marked `'paid'` is never downgraded by a late/stale webhook.
 * 2. A fine's status is only updated to `'pending'` or `'failed'` when `fine.latestOrderId === orderId`.
 * 3. `transitioned` is true only when `payments/{orderId}.status` actually changes into `'success'` or `'failed'`.
 */
async function applyVerifiedPaymentStatus({
  db,
  orderId,
  transactionStatus,
  fraudStatus,
  paymentType,
  midtransTransactionId,
  settlementTime,
  makeTimestamp,
  now = new Date(),
}) {
  const { paymentStatus, fineStatus } = mapMidtransStatus(transactionStatus, fraudStatus);
  const paymentRef = db.collection('payments').doc(orderId);

  return db.runTransaction(async (tx) => {
    const paymentSnap = await tx.get(paymentRef);
    if (!paymentSnap.exists) {
      throw httpError(404, 'PAYMENT_NOT_FOUND', 'Transaksi pembayaran tidak ditemukan.');
    }

    const payment = paymentSnap.data();
    const fineRef = db.collection('fines').doc(payment.fineId);
    const fineSnap = await tx.get(fineRef);
    const fine = fineSnap.exists ? fineSnap.data() : null;

    const nowTs = makeTimestamp(now);
    const prevPaymentStatus = payment.status;
    const isAlreadySuccess = prevPaymentStatus === 'success';

    // Do not downgrade an already successful payment record.
    const nextPaymentStatus = isAlreadySuccess ? 'success' : paymentStatus;
    const settledTs =
      nextPaymentStatus === 'success'
        ? payment.paidAt || parseSettlementTimestamp(settlementTime, now, makeTimestamp)
        : payment.paidAt || null;

    tx.update(paymentRef, {
      status: nextPaymentStatus,
      midtransTransactionId: midtransTransactionId || payment.midtransTransactionId || null,
      midtransTransactionStatus: transactionStatus || payment.midtransTransactionStatus || null,
      paymentType: paymentType || payment.paymentType || null,
      paidAt: settledTs,
      updatedAt: nowTs,
    });

    let nextFineStatus = fine?.status || fineStatus;
    let finePaidAt = fine?.paidAt || null;

    if (fine) {
      if (fine.status === 'paid') {
        // Never downgrade a paid fine even if an older order expires later.
        nextFineStatus = 'paid';
      } else if (nextPaymentStatus === 'success') {
        nextFineStatus = 'paid';
        finePaidAt = settledTs || nowTs;
        tx.update(fineRef, {
          status: 'paid',
          latestOrderId: orderId,
          paidAt: finePaidAt,
          updatedAt: nowTs,
        });
      } else if (fine.latestOrderId === orderId) {
        nextFineStatus = fineStatus;
        tx.update(fineRef, {
          status: fineStatus,
          updatedAt: nowTs,
        });
      }
    }

    const transitioned =
      prevPaymentStatus !== nextPaymentStatus &&
      (nextPaymentStatus === 'success' || nextPaymentStatus === 'failed');

    return {
      orderId,
      fineId: payment.fineId,
      studentUid: payment.studentUid,
      amount: payment.amount,
      moduleTitle: payment.sessionSnapshot?.moduleTitle || fine?.sessionSnapshot?.moduleTitle || '',
      paymentStatus: nextPaymentStatus,
      fineStatus: nextFineStatus,
      paymentType: paymentType || payment.paymentType || null,
      paidAt: toIsoString(nextPaymentStatus === 'success' ? settledTs : finePaidAt),
      transitioned,
    };
  });
}

/**
 * POST /api/payments/create
 */
async function handleCreatePayment({ uid, fineId, deps }) {
  const {
    db,
    makeTimestamp,
    now = () => new Date(),
    createSnap = createSnapTransaction,
    generateOrderId = createOrderId,
  } = deps;

  if (typeof fineId !== 'string' || !fineId.trim() || fineId.includes('/')) {
    throw httpError(400, 'INVALID_FINE_ID', 'ID tagihan denda tidak valid.');
  }

  const normalizedFineId = fineId.trim();
  const fineRef = db.collection('fines').doc(normalizedFineId);
  const userRef = db.collection('users').doc(uid);

  // Step 1: Validate ownership, status, and reuse an active unexpired pending order (anti double-tap).
  const check = await db.runTransaction(async (tx) => {
    const fineSnap = await tx.get(fineRef);
    if (!fineSnap.exists) {
      throw httpError(404, 'FINE_NOT_FOUND', 'Tagihan denda tidak ditemukan.');
    }
    const fine = fineSnap.data();
    if (fine.studentUid !== uid) {
      throw httpError(403, 'FORBIDDEN', 'Kamu tidak memiliki akses untuk memproses tagihan ini.');
    }
    if (fine.status === 'paid') {
      throw httpError(409, 'ALREADY_PAID', 'Tagihan ini sudah lunas.');
    }
    if (typeof fine.amount !== 'number' || !Number.isInteger(fine.amount) || fine.amount <= 0) {
      throw httpError(400, 'INVALID_AMOUNT', 'Nominal tagihan tidak valid.');
    }

    const currentNow = now();
    if (fine.status === 'pending' && typeof fine.latestOrderId === 'string' && fine.latestOrderId) {
      const existingPaymentSnap = await tx.get(db.collection('payments').doc(fine.latestOrderId));
      if (existingPaymentSnap.exists) {
        const existingPayment = existingPaymentSnap.data();
        if (
          existingPayment.status === 'pending' &&
          toMillis(existingPayment.expiresAt) > currentNow.getTime() &&
          typeof existingPayment.snapToken === 'string' &&
          typeof existingPayment.redirectUrl === 'string'
        ) {
          return {
            reused: {
              orderId: existingPayment.orderId,
              fineId: normalizedFineId,
              amount: existingPayment.amount,
              currency: 'IDR',
              status: 'pending',
              snapToken: existingPayment.snapToken,
              redirectUrl: existingPayment.redirectUrl,
              expiresAt: toIsoString(existingPayment.expiresAt),
            },
          };
        }
      }
    }

    const userSnap = await tx.get(userRef);
    const user = userSnap.exists ? userSnap.data() : null;

    return {
      reused: null,
      fine: { ...fine, id: normalizedFineId },
      customerEmail: typeof user?.email === 'string' ? user.email : null,
    };
  });

  if (check.reused) {
    return check.reused;
  }

  // Step 2: Create a fresh Midtrans Snap Sandbox transaction.
  const createdNow = now();
  const orderId = generateOrderId(createdNow.getTime());
  const snap = await createSnap({
    orderId,
    amount: check.fine.amount,
    fine: check.fine,
    customerEmail: check.customerEmail,
    now: createdNow,
  });

  // Step 3: Persist `payments/{orderId}` and mark `fines/{fineId}` as `pending` atomically.
  const paymentRef = db.collection('payments').doc(orderId);
  const nowTs = makeTimestamp(createdNow);
  const expiresTs = makeTimestamp(snap.expiresAt);

  return db.runTransaction(async (tx) => {
    const latestFineSnap = await tx.get(fineRef);
    if (!latestFineSnap.exists) {
      throw httpError(404, 'FINE_NOT_FOUND', 'Tagihan denda tidak ditemukan.');
    }
    const latestFine = latestFineSnap.data();
    if (latestFine.status === 'paid') {
      throw httpError(409, 'ALREADY_PAID', 'Tagihan ini sudah lunas.');
    }

    tx.set(paymentRef, {
      orderId,
      fineId: normalizedFineId,
      studentUid: uid,
      aslabUid: latestFine.aslabUid ?? null,
      labId: latestFine.labId,
      classId: latestFine.classId,
      sessionId: latestFine.sessionId,
      sessionSnapshot: latestFine.sessionSnapshot,
      fineCreatedAt: latestFine.createdAt,
      amount: latestFine.amount,
      status: 'pending',
      gateway: 'midtrans_sandbox',
      midtransTransactionId: null,
      midtransTransactionStatus: 'pending',
      paymentType: null,
      snapToken: snap.snapToken,
      redirectUrl: snap.redirectUrl,
      expiresAt: expiresTs,
      createdAt: nowTs,
      paidAt: null,
      updatedAt: nowTs,
    });

    tx.update(fineRef, {
      status: 'pending',
      latestOrderId: orderId,
      updatedAt: nowTs,
    });

    return {
      orderId,
      fineId: normalizedFineId,
      amount: latestFine.amount,
      currency: 'IDR',
      status: 'pending',
      snapToken: snap.snapToken,
      redirectUrl: snap.redirectUrl,
      expiresAt: snap.expiresAt.toISOString(),
    };
  });
}

/**
 * POST /api/payments/midtrans/webhook
 */
async function handleMidtransWebhook({ payload, deps }) {
  const {
    db,
    makeTimestamp,
    serverKey = getMidtransServerKey(),
    now = () => new Date(),
    notify = sendPaymentStatusNotification,
  } = deps;

  if (!payload || typeof payload !== 'object') {
    throw httpError(400, 'INVALID_PAYLOAD', 'Payload webhook tidak valid.');
  }

  const orderId = String(payload.order_id || '');
  const statusCode = String(payload.status_code || '');
  const grossAmount = String(payload.gross_amount || '');
  const signatureKey = String(payload.signature_key || '');

  const valid = verifyMidtransSignature({
    orderId,
    statusCode,
    grossAmount,
    signatureKey,
    serverKey,
  });

  if (!valid) {
    throw httpError(403, 'INVALID_SIGNATURE', 'Signature Midtrans tidak valid.');
  }

  const result = await applyVerifiedPaymentStatus({
    db,
    orderId,
    transactionStatus: payload.transaction_status,
    fraudStatus: payload.fraud_status,
    paymentType: payload.payment_type || null,
    midtransTransactionId: payload.transaction_id || null,
    settlementTime: payload.settlement_time || null,
    makeTimestamp,
    now: now(),
  });

  if (result.transitioned) {
    await notify({
      db,
      studentUid: result.studentUid,
      fineId: result.fineId,
      orderId: result.orderId,
      amount: result.amount,
      moduleTitle: result.moduleTitle,
      paymentStatus: result.paymentStatus,
    });
  }

  return {
    received: true,
    orderId: result.orderId,
    fineId: result.fineId,
    paymentStatus: result.paymentStatus,
    fineStatus: result.fineStatus,
    transitioned: result.transitioned,
  };
}

/**
 * GET /api/payments/:orderId/status
 */
async function handleSyncPaymentStatus({ uid, orderId, deps }) {
  const {
    db,
    makeTimestamp,
    now = () => new Date(),
    fetchStatus = fetchMidtransTransactionStatus,
    notify = sendPaymentStatusNotification,
  } = deps;

  if (typeof orderId !== 'string' || !orderId.trim() || orderId.includes('/')) {
    throw httpError(400, 'INVALID_ORDER_ID', 'Order ID tidak valid.');
  }

  const normalizedOrderId = orderId.trim();
  const paymentSnap = await db.collection('payments').doc(normalizedOrderId).get();
  if (!paymentSnap.exists) {
    throw httpError(404, 'PAYMENT_NOT_FOUND', 'Transaksi pembayaran tidak ditemukan.');
  }
  const payment = paymentSnap.data();
  if (payment.studentUid !== uid) {
    throw httpError(403, 'FORBIDDEN', 'Kamu tidak memiliki akses ke transaksi ini.');
  }

  const remote = await fetchStatus(normalizedOrderId);
  if (remote.notFound) {
    // Midtrans returns 404 before the user selects a payment channel on Snap.
    const fineSnap = await db.collection('fines').doc(payment.fineId).get();
    const fine = fineSnap.exists ? fineSnap.data() : null;
    return {
      orderId: normalizedOrderId,
      fineId: payment.fineId,
      paymentStatus: payment.status,
      fineStatus: fine?.status || 'pending',
      paymentType: payment.paymentType || null,
      paidAt: toIsoString(payment.paidAt),
    };
  }

  const result = await applyVerifiedPaymentStatus({
    db,
    orderId: normalizedOrderId,
    transactionStatus: remote.transactionStatus,
    fraudStatus: remote.fraudStatus,
    paymentType: remote.paymentType,
    midtransTransactionId: remote.transactionId,
    settlementTime: remote.settlementTime,
    makeTimestamp,
    now: now(),
  });

  if (result.transitioned) {
    await notify({
      db,
      studentUid: result.studentUid,
      fineId: result.fineId,
      orderId: result.orderId,
      amount: result.amount,
      moduleTitle: result.moduleTitle,
      paymentStatus: result.paymentStatus,
    });
  }

  return {
    orderId: result.orderId,
    fineId: result.fineId,
    paymentStatus: result.paymentStatus,
    fineStatus: result.fineStatus,
    paymentType: result.paymentType,
    paidAt: result.paidAt,
  };
}

module.exports = {
  applyVerifiedPaymentStatus,
  handleCreatePayment,
  handleMidtransWebhook,
  handleSyncPaymentStatus,
  httpError,
};
