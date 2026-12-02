const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTypeScript } = require('./load-typescript.cjs');

test('createPaymentTransaction sends Bearer ID token and returns Snap payload', async () => {
  const prevUrl = process.env.EXPO_PUBLIC_PAYMENT_API_URL;
  const prevFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_PAYMENT_API_URL = 'https://pay.labsync.test/';

  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        orderId: 'LS-123',
        fineId: 'ses1~stu1',
        amount: 10000,
        currency: 'IDR',
        status: 'pending',
        snapToken: 'snap-tok',
        redirectUrl: 'https://app.sandbox.midtrans.com/snap/v4/redirection/snap-tok',
        expiresAt: '2026-12-02T01:00:00.000Z',
      }),
    };
  };

  try {
    const { createPaymentTransaction } = loadTypeScript('src/lib/payments.ts', {
      './firebase': {
        auth: {
          currentUser: { getIdToken: async () => 'id-token-abc' },
        },
      },
    });

    const res = await createPaymentTransaction('ses1~stu1');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://pay.labsync.test/api/payments/create');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer id-token-abc');
    assert.equal(calls[0].options.body, JSON.stringify({ fineId: 'ses1~stu1' }));
    assert.equal(res.orderId, 'LS-123');
    assert.equal(res.snapToken, 'snap-tok');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.EXPO_PUBLIC_PAYMENT_API_URL;
    else process.env.EXPO_PUBLIC_PAYMENT_API_URL = prevUrl;
  }
});

test('createPaymentTransaction surfaces 409 ALREADY_PAID clearly and syncPaymentStatus calls status endpoint', async () => {
  const prevUrl = process.env.EXPO_PUBLIC_PAYMENT_API_URL;
  const prevFetch = globalThis.fetch;
  process.env.EXPO_PUBLIC_PAYMENT_API_URL = 'https://pay.labsync.test';

  let step = 0;
  globalThis.fetch = async (url, options) => {
    step += 1;
    if (step === 1) {
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'ALREADY_PAID' }),
      };
    }
    assert.equal(url, 'https://pay.labsync.test/api/payments/LS-123/status');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.Authorization, 'Bearer id-token-xyz');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        orderId: 'LS-123',
        fineId: 'ses1~stu1',
        paymentStatus: 'success',
        fineStatus: 'paid',
        paymentType: 'qris',
        paidAt: '2026-12-02T00:10:00.000Z',
      }),
    };
  };

  try {
    const { createPaymentTransaction, syncPaymentStatus } = loadTypeScript('src/lib/payments.ts', {
      './firebase': {
        auth: {
          currentUser: { getIdToken: async () => 'id-token-xyz' },
        },
      },
    });

    await assert.rejects(() => createPaymentTransaction('ses1~stu1'), /sudah lunas/i);
    const status = await syncPaymentStatus('LS-123');
    assert.equal(status.fineStatus, 'paid');
    assert.equal(status.paymentType, 'qris');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevUrl === undefined) delete process.env.EXPO_PUBLIC_PAYMENT_API_URL;
    else process.env.EXPO_PUBLIC_PAYMENT_API_URL = prevUrl;
  }
});

test('getPaymentApiBaseUrl throws when EXPO_PUBLIC_PAYMENT_API_URL is missing', () => {
  const prevUrl = process.env.EXPO_PUBLIC_PAYMENT_API_URL;
  delete process.env.EXPO_PUBLIC_PAYMENT_API_URL;
  try {
    const { getPaymentApiBaseUrl } = loadTypeScript('src/lib/payments.ts', {
      './firebase': { auth: { currentUser: null } },
    });
    assert.throws(() => getPaymentApiBaseUrl(), /EXPO_PUBLIC_PAYMENT_API_URL/);
  } finally {
    if (prevUrl === undefined) delete process.env.EXPO_PUBLIC_PAYMENT_API_URL;
    else process.env.EXPO_PUBLIC_PAYMENT_API_URL = prevUrl;
  }
});
