import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthError } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { formatRupiah } from '@/features/dashboard/period';
import { Card, Feedback, Page, styles as ui } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import { createPaymentTransaction, syncPaymentStatus } from '@/lib/payments';
import { useStudentFine, useStudentPayments } from './data';
import { FINE_STATUS_UI } from './student-fines';

export function StudentFineDetailScreen() {
  const { fineId } = useLocalSearchParams<{ fineId?: string }>();
  const { user, role } = useAuth();
  const uid = role === 'praktikan' ? (user?.uid ?? '') : '';
  const resolvedFineId = typeof fineId === 'string' ? fineId : '';

  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const lock = useRef(false);

  const fineState = useStudentFine(uid, resolvedFineId, attempt);
  const paymentsState = useStudentPayments(uid, attempt);
  const fine = fineState.data;

  const latestPayment = fine?.latestOrderId
    ? (paymentsState.data ?? []).find(
        (p) => p.orderId === fine.latestOrderId || p.id === fine.latestOrderId,
      )
    : undefined;

  async function handlePay() {
    if (!fine || lock.current) return;
    lock.current = true;
    setBusy(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const now = Date.now();
      if (
        fine.status === 'pending' &&
        latestPayment &&
        latestPayment.status === 'pending' &&
        latestPayment.expiresAt.toMillis() > now &&
        latestPayment.redirectUrl
      ) {
        await WebBrowser.openBrowserAsync(latestPayment.redirectUrl);
        return;
      }
      const created = await createPaymentTransaction(fine.id);
      await WebBrowser.openBrowserAsync(created.redirectUrl);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal memulai pembayaran.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function handleSyncStatus() {
    if (!fine?.latestOrderId || lock.current) return;
    lock.current = true;
    setSyncing(true);
    setActionError(null);
    setStatusMessage(null);
    try {
      const result = await syncPaymentStatus(fine.latestOrderId);
      if (result.fineStatus === 'paid') {
        setStatusMessage('Pembayaran telah terverifikasi lunas.');
      } else if (result.fineStatus === 'failed') {
        setStatusMessage('Transaksi gagal atau kedaluwarsa. Silakan bayar ulang.');
      } else {
        setStatusMessage('Pembayaran masih menunggu penyelesaian di Midtrans.');
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal memeriksa status pembayaran.');
    } finally {
      lock.current = false;
      setSyncing(false);
    }
  }

  const badge = fine ? FINE_STATUS_UI[fine.status] : null;

  return (
    <Page detail title="Detail Tagihan" subtitle="Rincian denda keterlambatan presensi">
      <Feedback
        loading={fineState.loading}
        error={fineState.error}
        offline={fineState.offline}
        retry={() => setAttempt((n) => n + 1)}
      />

      {!fineState.loading && !fineState.error && !fine ? (
        <Card title="Tagihan tidak ditemukan." />
      ) : fine && badge ? (
        <>
          <Card title={fine.sessionSnapshot.moduleTitle}>
            <Text style={ui.muted}>
              {fine.sessionSnapshot.practicumName} · {fine.sessionSnapshot.className}
            </Text>
            <Text
              style={
                badge.tone === 'dark'
                  ? ui.badgeSuccess
                  : badge.tone === 'danger'
                    ? ui.badgeDanger
                    : ui.badgeWarning
              }
            >
              {badge.label}
            </Text>

            <View style={local.amountBox}>
              <Text style={ui.muted}>Nominal Denda Tetap</Text>
              <Text style={local.amountValue}>{formatRupiah(fine.amount)}</Text>
            </View>

            <Text style={ui.text}>
              Terlambat {fine.lateMinutes} menit melewati batas toleransi ({fine.gracePeriodMinutes}{' '}
              menit).
            </Text>
            <Text style={ui.muted}>
              Dibuat: {formatDateTime(fine.createdAt.toDate(), fine.sessionSnapshot.timeZone)}
            </Text>
            {fine.paidAt ? (
              <Text style={ui.muted}>
                Lunas pada: {formatDateTime(fine.paidAt.toDate(), fine.sessionSnapshot.timeZone)}
              </Text>
            ) : null}
            {fine.latestOrderId ? (
              <Text style={ui.muted}>ID Transaksi Terakhir: {fine.latestOrderId}</Text>
            ) : null}
          </Card>

          <Card title="Pembayaran Midtrans Sandbox">
            <Text style={ui.muted}>
              Pembayaran denda bersifat final dari server dan tidak mengubah status keterlambatan
              pada catatan presensi.
            </Text>
            <AuthError message={actionError} />
            {statusMessage ? (
              <View style={local.infoBox}>
                <Text style={local.infoText}>{statusMessage}</Text>
              </View>
            ) : null}

            {fine.status === 'unpaid' || fine.status === 'failed' ? (
              <AuthButton
                title={fine.status === 'failed' ? 'Bayar Ulang' : 'Bayar Sekarang'}
                busy={busy}
                disabled={fineState.offline || syncing}
                onPress={() => void handlePay()}
              />
            ) : null}

            {fine.status === 'pending' ? (
              <>
                <AuthButton
                  title="Lanjutkan Pembayaran"
                  busy={busy}
                  disabled={fineState.offline || syncing}
                  onPress={() => void handlePay()}
                />
                {fine.latestOrderId ? (
                  <AuthButton
                    title="Periksa Status Pembayaran"
                    variant="outline"
                    busy={syncing}
                    disabled={fineState.offline || busy}
                    onPress={() => void handleSyncStatus()}
                  />
                ) : null}
              </>
            ) : null}

            <AuthButton
              title="Lihat Riwayat Pembayaran"
              variant="outline"
              onPress={() => router.push('/praktikan/riwayat-pembayaran')}
            />
          </Card>
        </>
      ) : null}
    </Page>
  );
}

const local = StyleSheet.create({
  amountBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    padding: 12,
    gap: 2,
  },
  amountValue: {
    fontSize: 24,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.5,
  },
  infoBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.soft,
    padding: 12,
  },
  infoText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
  },
});
