'use strict';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const NOTIFICATION_CHANNEL_ID = 'labsync-alerts';

function formatRupiah(amount) {
  return `Rp ${Number(amount || 0).toLocaleString('id-ID')}`;
}

/**
 * Sends verified payment status push notification to the student's registered Expo push token.
 * Deep-link payload aligns with `src/hooks/useNotifications.ts` (`resolveNotificationUrl`).
 */
async function sendPaymentStatusNotification({
  db,
  studentUid,
  fineId,
  orderId,
  amount,
  moduleTitle,
  paymentStatus,
  fetchImpl = globalThis.fetch,
}) {
  if (!studentUid || (paymentStatus !== 'success' && paymentStatus !== 'failed')) {
    return { sent: false, reason: 'ignored_status' };
  }

  try {
    const tokenSnap = await db.collection('pushTokens').doc(studentUid).get();
    if (!tokenSnap.exists) {
      return { sent: false, reason: 'no_token' };
    }
    const tokenData = tokenSnap.data();
    if (!tokenData?.enabled || typeof tokenData?.token !== 'string' || !tokenData.token.startsWith('ExponentPushToken')) {
      return { sent: false, reason: 'invalid_or_disabled_token' };
    }

    const labelSesi = moduleTitle || 'sesi praktikum';
    const isSuccess = paymentStatus === 'success';

    const message = {
      to: tokenData.token,
      title: isSuccess ? 'Pembayaran Denda Berhasil' : 'Pembayaran Denda Gagal',
      body: isSuccess
        ? `Pembayaran denda ${formatRupiah(amount)} untuk ${labelSesi} telah terverifikasi.`
        : `Pembayaran denda ${formatRupiah(amount)} untuk ${labelSesi} gagal atau kedaluwarsa. Silakan lakukan pembayaran ulang.`,
      sound: 'default',
      channelId: NOTIFICATION_CHANNEL_ID,
      priority: 'high',
      data: isSuccess
        ? {
            type: 'payment_success',
            fineId,
            orderId,
            url: '/praktikan/riwayat-pembayaran',
          }
        : {
            type: 'payment_failed',
            fineId,
            orderId,
            url: `/praktikan/tagihan-detail?fineId=${encodeURIComponent(fineId)}`,
          },
    };

    const response = await fetchImpl(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify([message]),
    });

    return { sent: response.ok, status: response.status };
  } catch (error) {
    console.warn('Gagal mengirim push notification pembayaran:', error);
    return { sent: false, reason: 'network_error' };
  }
}

module.exports = {
  sendPaymentStatusNotification,
};
