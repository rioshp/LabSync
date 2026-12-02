'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');

const { mapMidtransStatus, verifyMidtransSignature } = require('../lib/midtrans');
const { sendPaymentStatusNotification } = require('../lib/notifications');
const {
  handleCreatePayment,
  handleMidtransWebhook,
  handleSyncPaymentStatus,
} = require('../lib/service');

function makeTs(date) {
  const d = date instanceof Date ? date : new Date(date);
  return {
    __isFakeTs: true,
    toDate: () => d,
    toMillis: () => d.getTime(),
  };
}

function cloneValue(val) {
  if (val === null || typeof val !== 'object') return val;
  if (val.__isFakeTs) return val;
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(cloneValue);
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    out[k] = cloneValue(v);
  }
  return out;
}

function createFakeFirestore(initial = {}) {
  const store = new Map();
  for (const [col, docs] of Object.entries(initial)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, cloneValue(data));
    }
    store.set(col, colMap);
  }

  function getCol(name) {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  }

  function docRef(col, id) {
    return {
      __col: col,
      __id: id,
      async get() {
        const colMap = getCol(col);
        const exists = colMap.has(id);
        return {
          exists,
          id,
          data: () => (exists ? cloneValue(colMap.get(id)) : undefined),
        };
      },
    };
  }

  return {
    store,
    collection(name) {
      return {
        doc: (id) => docRef(name, id),
      };
    },
    async runTransaction(fn) {
      const writes = [];
      const tx = {
        async get(ref) {
          return ref.get();
        },
        set(ref, data) {
          writes.push({ type: 'set', ref, data: cloneValue(data) });
        },
        update(ref, patch) {
          writes.push({ type: 'update', ref, patch: cloneValue(patch) });
        },
      };
      const result = await fn(tx);
      for (const write of writes) {
        const colMap = getCol(write.ref.__col);
        if (write.type === 'set') {
          colMap.set(write.ref.__id, write.data);
        } else {
          const prev = colMap.get(write.ref.__id) || {};
          colMap.set(write.ref.__id, { ...prev, ...write.patch });
        }
      }
      return result;
    },
  };
}

function signMidtrans({ orderId, statusCode, grossAmount, serverKey }) {
  return crypto
    .createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');
}

function sampleFine(overrides = {}) {
  return {
    attendanceId: 'ses1~stu1',
    studentUid: 'stu1',
    studentNameSnapshot: 'Budi Santoso',
    nimSnapshot: '225150200111001',
    classId: 'cls1',
    labId: 'lab1',
    sessionId: 'ses1',
    aslabUid: 'aslab1',
    assistantUid: 'aslab1',
    sessionSnapshot: {
      practicumName: 'PPK',
      className: 'PPK C1',
      moduleTitle: 'Modul 4 - Midtrans',
      startsAt: makeTs('2026-12-02T01:00:00.000Z'),
      timeZone: 'Asia/Jakarta',
    },
    amount: 10000,
    currency: 'IDR',
    lateMinutes: 10,
    gracePeriodMinutes: 15,
    status: 'unpaid',
    latestOrderId: null,
    createdAt: makeTs('2026-12-02T01:25:00.000Z'),
    paidAt: null,
    updatedAt: makeTs('2026-12-02T01:25:00.000Z'),
    ...overrides,
  };
}

test('verifyMidtransSignature validates SHA-512 and safely rejects mismatched lengths', () => {
  const serverKey = 'SB-Mid-server-test-key';
  const validSig = signMidtrans({
    orderId: 'LS-100-ABC',
    statusCode: '200',
    grossAmount: '10000.00',
    serverKey,
  });

  assert.equal(
    verifyMidtransSignature({
      orderId: 'LS-100-ABC',
      statusCode: '200',
      grossAmount: '10000.00',
      signatureKey: validSig,
      serverKey,
    }),
    true,
  );
  assert.equal(
    verifyMidtransSignature({
      orderId: 'LS-100-ABC',
      statusCode: '200',
      grossAmount: '10000.00',
      signatureKey: 'short-invalid',
      serverKey,
    }),
    false,
  );
  assert.equal(
    verifyMidtransSignature({
      orderId: 'LS-100-ABC',
      statusCode: '200',
      grossAmount: '10000.00',
      signatureKey: validSig.replace(/^./, validSig[0] === 'a' ? 'b' : 'a'),
      serverKey,
    }),
    false,
  );
});

test('mapMidtransStatus maps settlement, capture, pending, and failure statuses accurately', () => {
  assert.deepEqual(mapMidtransStatus('settlement', 'accept'), {
    paymentStatus: 'success',
    fineStatus: 'paid',
  });
  assert.deepEqual(mapMidtransStatus('capture', 'accept'), {
    paymentStatus: 'success',
    fineStatus: 'paid',
  });
  assert.deepEqual(mapMidtransStatus('capture', 'challenge'), {
    paymentStatus: 'pending',
    fineStatus: 'pending',
  });
  assert.deepEqual(mapMidtransStatus('pending', ''), {
    paymentStatus: 'pending',
    fineStatus: 'pending',
  });
  assert.deepEqual(mapMidtransStatus('expire', ''), {
    paymentStatus: 'failed',
    fineStatus: 'failed',
  });
  assert.deepEqual(mapMidtransStatus('cancel', ''), {
    paymentStatus: 'failed',
    fineStatus: 'failed',
  });
});

test('handleCreatePayment creates Snap payment, updates fine to pending, and reuses active pending order', async () => {
  const db = createFakeFirestore({
    fines: { 'ses1~stu1': sampleFine() },
    users: { stu1: { email: 'budi@student.ub.ac.id' } },
  });

  let snapCalls = 0;
  const fixedNow = new Date('2026-12-02T02:00:00.000Z');
  const deps = {
    db,
    makeTimestamp: makeTs,
    now: () => fixedNow,
    generateOrderId: () => 'LS-1733104800000-AA11BB',
    createSnap: async ({ orderId, amount }) => {
      snapCalls += 1;
      assert.equal(orderId, 'LS-1733104800000-AA11BB');
      assert.equal(amount, 10000);
      return {
        snapToken: 'snap-token-1',
        redirectUrl: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-token-1',
        expiresAt: new Date('2026-12-02T03:00:00.000Z'),
      };
    },
  };

  const first = await handleCreatePayment({ uid: 'stu1', fineId: 'ses1~stu1', deps });
  assert.equal(snapCalls, 1);
  assert.equal(first.orderId, 'LS-1733104800000-AA11BB');
  assert.equal(first.status, 'pending');
  assert.equal(first.currency, 'IDR');
  assert.equal(db.store.get('fines').get('ses1~stu1').status, 'pending');
  assert.equal(db.store.get('payments').get('LS-1733104800000-AA11BB').gateway, 'midtrans_sandbox');

  // Double-tap before expiry reuses existing pending order without calling Midtrans again
  const second = await handleCreatePayment({ uid: 'stu1', fineId: 'ses1~stu1', deps });
  assert.equal(snapCalls, 1);
  assert.equal(second.orderId, first.orderId);
  assert.equal(second.snapToken, 'snap-token-1');
});

test('handleCreatePayment enforces ownership (403) and already-paid guard (409)', async () => {
  const db = createFakeFirestore({
    fines: {
      'ses1~stu1': sampleFine(),
      'ses2~stu1': sampleFine({ status: 'paid' }),
    },
  });
  const deps = { db, makeTimestamp: makeTs };

  await assert.rejects(
    () => handleCreatePayment({ uid: 'other-student', fineId: 'ses1~stu1', deps }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );
  await assert.rejects(
    () => handleCreatePayment({ uid: 'stu1', fineId: 'ses2~stu1', deps }),
    (err) => err.statusCode === 409 && err.code === 'ALREADY_PAID',
  );
});

test('handleMidtransWebhook rejects invalid signature, settles paid fine once, preserves attendance, and blocks stale downgrade', async () => {
  const serverKey = 'SB-Mid-server-secret';
  const attendanceRecord = { attendanceStatus: 'late', lateMinutes: 10 };
  const db = createFakeFirestore({
    attendances: { 'ses1~stu1': attendanceRecord },
    fines: {
      'ses1~stu1': sampleFine({ status: 'pending', latestOrderId: 'LS-NEW' }),
    },
    payments: {
      'LS-OLD': {
        orderId: 'LS-OLD',
        fineId: 'ses1~stu1',
        studentUid: 'stu1',
        amount: 10000,
        status: 'pending',
        sessionSnapshot: { moduleTitle: 'Modul 4' },
        paidAt: null,
      },
      'LS-NEW': {
        orderId: 'LS-NEW',
        fineId: 'ses1~stu1',
        studentUid: 'stu1',
        amount: 10000,
        status: 'pending',
        sessionSnapshot: { moduleTitle: 'Modul 4' },
        paidAt: null,
      },
    },
  });

  const notifications = [];
  const deps = {
    db,
    makeTimestamp: makeTs,
    serverKey,
    now: () => new Date('2026-12-02T02:15:00.000Z'),
    notify: async (args) => {
      notifications.push(args);
      return { sent: true };
    },
  };

  // 1. Invalid signature -> 403
  await assert.rejects(
    () =>
      handleMidtransWebhook({
        payload: {
          order_id: 'LS-NEW',
          status_code: '200',
          gross_amount: '10000.00',
          signature_key: 'bad-sig',
          transaction_status: 'settlement',
        },
        deps,
      }),
    (err) => err.statusCode === 403 && err.code === 'INVALID_SIGNATURE',
  );

  // 2. Valid settlement webhook -> transitions to success/paid & notifies once
  const settlementPayload = {
    order_id: 'LS-NEW',
    status_code: '200',
    gross_amount: '10000.00',
    signature_key: signMidtrans({
      orderId: 'LS-NEW',
      statusCode: '200',
      grossAmount: '10000.00',
      serverKey,
    }),
    transaction_status: 'settlement',
    fraud_status: 'accept',
    payment_type: 'qris',
    transaction_id: 'mid-tx-1',
    settlement_time: '2026-12-02 09:15:00',
  };

  const res1 = await handleMidtransWebhook({ payload: settlementPayload, deps });
  assert.equal(res1.paymentStatus, 'success');
  assert.equal(res1.fineStatus, 'paid');
  assert.equal(res1.transitioned, true);
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].paymentStatus, 'success');
  assert.deepEqual(db.store.get('attendances').get('ses1~stu1'), attendanceRecord);

  // 3. Duplicate settlement webhook -> idempotent, no duplicate notification
  const res2 = await handleMidtransWebhook({ payload: settlementPayload, deps });
  assert.equal(res2.transitioned, false);
  assert.equal(notifications.length, 1);

  // 4. Stale expire webhook for older order LS-OLD -> must NOT downgrade paid fine
  const staleExpirePayload = {
    order_id: 'LS-OLD',
    status_code: '407',
    gross_amount: '10000.00',
    signature_key: signMidtrans({
      orderId: 'LS-OLD',
      statusCode: '407',
      grossAmount: '10000.00',
      serverKey,
    }),
    transaction_status: 'expire',
  };

  const res3 = await handleMidtransWebhook({ payload: staleExpirePayload, deps });
  assert.equal(res3.paymentStatus, 'failed');
  assert.equal(res3.fineStatus, 'paid');
  assert.equal(db.store.get('fines').get('ses1~stu1').status, 'paid');
});

test('handleSyncPaymentStatus verifies ownership and syncs status from Midtrans Core API', async () => {
  const db = createFakeFirestore({
    fines: { 'ses1~stu1': sampleFine({ status: 'pending', latestOrderId: 'LS-SYNC' }) },
    payments: {
      'LS-SYNC': {
        orderId: 'LS-SYNC',
        fineId: 'ses1~stu1',
        studentUid: 'stu1',
        amount: 10000,
        status: 'pending',
        sessionSnapshot: { moduleTitle: 'Modul 4' },
        paidAt: null,
      },
    },
  });

  const notifications = [];
  const deps = {
    db,
    makeTimestamp: makeTs,
    now: () => new Date('2026-12-02T02:20:00.000Z'),
    fetchStatus: async () => ({
      notFound: false,
      orderId: 'LS-SYNC',
      transactionId: 'mid-tx-sync',
      transactionStatus: 'settlement',
      fraudStatus: 'accept',
      paymentType: 'bank_transfer',
      settlementTime: '2026-12-02 09:20:00',
    }),
    notify: async (args) => {
      notifications.push(args);
      return { sent: true };
    },
  };

  await assert.rejects(
    () => handleSyncPaymentStatus({ uid: 'wrong-user', orderId: 'LS-SYNC', deps }),
    (err) => err.statusCode === 403 && err.code === 'FORBIDDEN',
  );

  const synced = await handleSyncPaymentStatus({ uid: 'stu1', orderId: 'LS-SYNC', deps });
  assert.equal(synced.paymentStatus, 'success');
  assert.equal(synced.fineStatus, 'paid');
  assert.equal(synced.paymentType, 'bank_transfer');
  assert.equal(notifications.length, 1);
});

test('sendPaymentStatusNotification sends Expo push with matching LabSync deep-link payload', async () => {
  const db = createFakeFirestore({
    pushTokens: {
      stu1: { token: 'ExponentPushToken[abc123]', enabled: true },
    },
  });

  const sentBodies = [];
  const fetchImpl = async (_url, options) => {
    sentBodies.push(JSON.parse(options.body));
    return { ok: true, status: 200 };
  };

  const okRes = await sendPaymentStatusNotification({
    db,
    studentUid: 'stu1',
    fineId: 'ses1~stu1',
    orderId: 'LS-1',
    amount: 10000,
    moduleTitle: 'Modul 4',
    paymentStatus: 'success',
    fetchImpl,
  });
  assert.equal(okRes.sent, true);
  assert.equal(sentBodies[0][0].data.type, 'payment_success');
  assert.equal(sentBodies[0][0].data.url, '/praktikan/riwayat-pembayaran');

  const failRes = await sendPaymentStatusNotification({
    db,
    studentUid: 'stu1',
    fineId: 'ses1~stu1',
    orderId: 'LS-2',
    amount: 10000,
    moduleTitle: 'Modul 4',
    paymentStatus: 'failed',
    fetchImpl,
  });
  assert.equal(failRes.sent, true);
  assert.equal(sentBodies[1][0].data.type, 'payment_failed');
  assert.equal(sentBodies[1][0].data.url, '/praktikan/tagihan-detail?fineId=ses1~stu1');
});
