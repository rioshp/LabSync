import { useLocalSearchParams } from 'expo-router';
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
      let activeOrderId: string;
      if (
        fine.status === 'pending' &&
        latestPayment &&
        latestPayment.status === 'pending' &&
        latestPayment.expiresAt.toMillis() > now &&
        latestPayment.redirectUrl
      ) {
        activeOrderId = latestPayment.orderId;
        await WebBrowser.openBrowserAsync(latestPayment.redirectUrl);
      } else {
        const created = await createPaymentTransaction(fine.id);
        activeOrderId = created.orderId;
        await WebBrowser.openBrowserAsync(created.redirectUrl);
      }
      // Automatically sync with Midtrans after returning from Snap browser.
      try {
        const synced = await syncPaymentStatus(activeOrderId);
        if (synced.fineStatus === 'paid') {
          setStatusMessage('Pembayaran telah terverifikasi lunas.');
        } else if (synced.fineStatus === 'failed') {
          setStatusMessage('Transaksi gagal atau kedaluwarsa. Silakan bayar ulang.');
        } else {
          setStatusMessage('Pembayaran masih menunggu penyelesaian di Midtrans.');
        }
      } catch {
        setStatusMessage('Jika sudah membayar, tekan Periksa Status Pembayaran untuk sinkronisasi.');
      }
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
          <Card>
            <View style={local.headerRow}>
              <View style={local.flexOne}>
                <Text style={local.cardTitle}>{fine.sessionSnapshot.moduleTitle}</Text>
                <Text style={ui.muted}>
                  {fine.sessionSnapshot.practicumName} · {fine.sessionSnapshot.className}
                </Text>
              </View>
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
            </View>

            <View style={local.amountBox}>
              <Text style={local.amountLabel}>NOMINAL DENDA TETAP</Text>
              <Text style={local.amountValue}>{formatRupiah(fine.amount)}</Text>
            </View>

            <View style={local.receiptList}>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Keterlambatan</Text>
                <Text style={local.receiptVal}>{fine.lateMinutes} menit</Text>
              </View>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Batas toleransi</Text>
                <Text style={local.receiptVal}>{fine.gracePeriodMinutes} menit</Text>
              </View>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Dibuat</Text>
                <Text style={local.receiptVal}>
                  {formatDateTime(fine.createdAt.toDate(), fine.sessionSnapshot.timeZone)}
                </Text>
              </View>
              {fine.paidAt ? (
                <View style={local.receiptRow}>
                  <Text style={local.receiptKey}>Lunas pada</Text>
                  <Text style={[local.receiptVal, { color: BrandColors.success }]}>
                    {formatDateTime(fine.paidAt.toDate(), fine.sessionSnapshot.timeZone)}
                  </Text>
                </View>
              ) : null}
              {fine.latestOrderId ? (
                <View style={local.receiptRow}>
                  <Text style={local.receiptKey}>ID Transaksi</Text>
                  <Text style={local.receiptValMono}>{fine.latestOrderId}</Text>
                </View>
              ) : null}
            </View>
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
          </Card>
        </>
      ) : null}
    </Page>
  );
}

const local = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  amountBox: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    padding: 14,
    gap: 2,
  },
  amountLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: BrandColors.muted,
  },
  amountValue: {
    fontSize: 26,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.5,
  },
  receiptList: {
    marginTop: 2,
  },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 9,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: BrandColors.line,
  },
  receiptKey: {
    fontSize: 13,
    color: BrandColors.muted,
  },
  receiptVal: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
    textAlign: 'right',
    flexShrink: 1,
  },
  receiptValMono: {
    fontSize: 12,
    fontWeight: '600',
    color: BrandColors.ink,
    textAlign: 'right',
    flexShrink: 1,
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
