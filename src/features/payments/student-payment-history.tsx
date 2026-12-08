import * as WebBrowser from 'expo-web-browser';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthError } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { formatRupiah } from '@/features/dashboard/period';
import { Card, Feedback, Page, styles as ui } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import { syncPaymentStatus } from '@/lib/payments';
import { useStudentPayments, type PaymentStatus } from './data';

type HistoryFilter = 'all' | PaymentStatus;

const FILTERS: { id: HistoryFilter; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'success', label: 'Berhasil' },
  { id: 'pending', label: 'Menunggu' },
  { id: 'failed', label: 'Gagal' },
];

const PAYMENT_STATUS_UI: Record<
  PaymentStatus,
  { label: string; tone: 'dark' | 'soft' | 'danger' }
> = {
  success: { label: 'Berhasil', tone: 'dark' },
  pending: { label: 'Menunggu', tone: 'soft' },
  failed: { label: 'Gagal', tone: 'danger' },
};

export function StudentPaymentHistoryScreen() {
  const { user, role } = useAuth();
  const uid = role === 'praktikan' ? (user?.uid ?? '') : '';
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const lock = useRef(false);

  const paymentsState = useStudentPayments(uid, attempt);
  const payments = useMemo(() => paymentsState.data ?? [], [paymentsState.data]);

  const filtered = useMemo(() => {
    if (filter === 'all') return payments;
    return payments.filter((item) => item.status === filter);
  }, [payments, filter]);

  async function checkStatus(orderId: string) {
    if (lock.current) return;
    lock.current = true;
    setBusyOrderId(orderId);
    setActionError(null);
    try {
      await syncPaymentStatus(orderId);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Gagal memeriksa status transaksi.');
    } finally {
      lock.current = false;
      setBusyOrderId(null);
    }
  }

  return (
    <Page
      detail
      title="Riwayat Pembayaran"
      subtitle="Daftar transaksi pembayaran denda praktikum"
    >
      <View accessibilityRole="tablist" style={local.filterRow}>
        {FILTERS.map((item) => {
          const active = item.id === filter;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(item.id)}
              style={({ pressed }) => [
                local.filterChip,
                active && local.filterChipActive,
                pressed && ui.pressed,
              ]}
            >
              <Text style={[local.filterText, active && local.filterTextActive]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Feedback
        loading={paymentsState.loading}
        error={paymentsState.error}
        offline={paymentsState.offline}
        retry={() => setAttempt((n) => n + 1)}
      />
      <AuthError message={actionError} />

      {!paymentsState.loading && !paymentsState.error && filtered.length === 0 ? (
        <Card
          title={
            payments.length === 0
              ? 'Belum ada riwayat pembayaran'
              : 'Tidak ada transaksi pada kategori ini'
          }
        >
          <Text style={ui.muted}>
            Transaksi pembayaran Midtrans Sandbox yang kamu buat akan tersimpan dan tetap tersedia
            di sini.
          </Text>
        </Card>
      ) : null}

      {filtered.map((payment) => {
        const badge = PAYMENT_STATUS_UI[payment.status];
        const snap = payment.sessionSnapshot;
        const txDate = (payment.paidAt ?? payment.createdAt).toDate();
        return (
          <Card key={payment.id}>
            <View style={local.rowBetween}>
              <View style={local.flexOne}>
                <Text style={local.titleText}>{snap.moduleTitle}</Text>
                <Text style={ui.muted}>
                  {snap.practicumName} · {snap.className}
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

            <Text style={local.amountText}>{formatRupiah(payment.amount)}</Text>

            <View style={local.metaBox}>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Order ID</Text>
                <Text style={local.receiptVal}>{payment.orderId}</Text>
              </View>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Tanggal Tagihan</Text>
                <Text style={local.receiptVal}>
                  {formatDateTime(payment.fineCreatedAt.toDate(), snap.timeZone)}
                </Text>
              </View>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Waktu Transaksi</Text>
                <Text style={local.receiptVal}>{formatDateTime(txDate, snap.timeZone)}</Text>
              </View>
              <View style={local.receiptRow}>
                <Text style={local.receiptKey}>Metode</Text>
                <Text style={local.receiptVal}>{payment.paymentType ?? 'Midtrans Sandbox'}</Text>
              </View>
            </View>

            {payment.status === 'pending' ? (
              <View style={local.actions}>
                {payment.redirectUrl ? (
                  <AuthButton
                    title="Lanjutkan Pembayaran"
                    disabled={paymentsState.offline || !!busyOrderId}
                    onPress={() => {
                      void (async () => {
                        await WebBrowser.openBrowserAsync(payment.redirectUrl);
                        await checkStatus(payment.orderId);
                      })();
                    }}
                  />
                ) : null}
                <AuthButton
                  title="Periksa Status"
                  variant="outline"
                  busy={busyOrderId === payment.orderId}
                  disabled={paymentsState.offline || !!busyOrderId}
                  onPress={() => void checkStatus(payment.orderId)}
                />
              </View>
            ) : null}
          </Card>
        );
      })}
    </Page>
  );
}

const local = StyleSheet.create({
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: BrandColors.ink,
    borderColor: BrandColors.ink,
  },
  filterText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  filterTextActive: {
    color: BrandColors.paper,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  flexOne: {
    flex: 1,
    gap: 2,
  },
  titleText: {
    fontSize: 15,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  amountText: {
    fontSize: 18,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  metaBox: {
    marginTop: 2,
  },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: BrandColors.line,
  },
  receiptKey: {
    fontSize: 12,
    color: BrandColors.muted,
  },
  receiptVal: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
    textAlign: 'right',
    flexShrink: 1,
  },
  actions: {
    gap: 8,
    marginTop: 4,
  },
});
