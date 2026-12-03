import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandColors } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { formatRupiah } from '@/features/dashboard/period';
import { Card, Feedback, Page, styles as ui } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import { useStudentFines, type FineStatus } from './data';

type FilterTab = 'all' | 'unpaid' | 'pending' | 'paid';

const FILTERS: { id: FilterTab; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'unpaid', label: 'Belum Lunas' },
  { id: 'pending', label: 'Menunggu' },
  { id: 'paid', label: 'Lunas' },
];

export const FINE_STATUS_UI: Record<
  FineStatus,
  { label: string; tone: 'dark' | 'soft' | 'danger' }
> = {
  unpaid: { label: 'Belum Lunas', tone: 'danger' },
  failed: { label: 'Gagal', tone: 'danger' },
  pending: { label: 'Menunggu', tone: 'soft' },
  paid: { label: 'Lunas', tone: 'dark' },
};

export function StudentFinesScreen() {
  const { user, role } = useAuth();
  const uid = role === 'praktikan' ? (user?.uid ?? '') : '';
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<FilterTab>('all');

  const finesState = useStudentFines(uid, attempt);
  const fines = useMemo(() => finesState.data ?? [], [finesState.data]);

  const summary = useMemo(() => {
    let unpaidAmount = 0;
    let unpaidCount = 0;
    for (const fine of fines) {
      if (fine.status !== 'paid') {
        unpaidAmount += fine.amount;
        unpaidCount += 1;
      }
    }
    return { unpaidAmount, unpaidCount };
  }, [fines]);

  const filtered = useMemo(() => {
    if (filter === 'all') return fines;
    if (filter === 'unpaid') {
      return fines.filter((fine) => fine.status === 'unpaid' || fine.status === 'failed');
    }
    return fines.filter((fine) => fine.status === filter);
  }, [fines, filter]);

  return (
    <Page tabScreen backdrop="waves">
      <View style={local.heroCard}>
        <View style={local.heroTopRow}>
          <Text style={local.heroEyebrow}>RINGKASAN TAGIHAN DENDA</Text>
          <View style={local.heroPill}>
            <Text style={local.heroPillText}>
              {summary.unpaidCount > 0 ? `${summary.unpaidCount} Aktif` : 'Bebas Denda'}
            </Text>
          </View>
        </View>
        <Text style={local.heroAmount}>{formatRupiah(summary.unpaidAmount)}</Text>
        <Text style={local.heroSub}>
          {summary.unpaidCount > 0
            ? `${summary.unpaidCount} tagihan belum lunas`
            : 'Tidak ada tagihan aktif saat ini'}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/praktikan/riwayat-pembayaran')}
          style={({ pressed }) => [local.heroBtn, pressed && ui.pressed]}
        >
          <Text style={local.heroBtnText}>Riwayat Pembayaran</Text>
        </Pressable>
      </View>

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
        loading={finesState.loading}
        error={finesState.error}
        offline={finesState.offline}
        retry={() => setAttempt((n) => n + 1)}
      />

      {!finesState.loading && !finesState.error && filtered.length === 0 ? (
        <Card
          title={
            fines.length === 0
              ? 'Belum ada tagihan denda'
              : 'Tidak ada tagihan pada kategori ini'
          }
        >
          <Text style={ui.muted}>
            {fines.length === 0
              ? 'Kamu selalu hadir tepat waktu atau belum memiliki denda keterlambatan.'
              : 'Pilih kategori lain untuk melihat tagihan lainnya.'}
          </Text>
        </Card>
      ) : null}

      {filtered.map((fine) => {
        const badge = FINE_STATUS_UI[fine.status];
        const snap = fine.sessionSnapshot;
        return (
          <Pressable
            key={fine.id}
            accessibilityRole="button"
            onPress={() =>
              router.push({ pathname: '/praktikan/tagihan-detail', params: { fineId: fine.id } })
            }
            style={({ pressed }) => [ui.card, pressed && ui.pressed]}
          >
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
            <Text style={ui.muted}>
              Terlambat {fine.lateMinutes} menit ·{' '}
              {formatDateTime(fine.createdAt.toDate(), snap.timeZone)}
            </Text>
            <View style={local.rowBetween}>
              <Text style={local.amountText}>{formatRupiah(fine.amount)}</Text>
              <Text style={local.detailHint}>
                {fine.status === 'paid' ? 'Ketuk untuk detail' : 'Detail & Bayar'}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </Page>
  );
}

const local = StyleSheet.create({
  heroCard: {
    backgroundColor: BrandColors.ink,
    borderRadius: 22,
    padding: 18,
    gap: 6,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.1,
    color: 'rgba(255,255,255,0.6)',
  },
  heroPill: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  heroPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.paper,
  },
  heroAmount: {
    fontSize: 30,
    fontWeight: '800',
    color: BrandColors.paper,
    letterSpacing: -0.8,
    marginTop: 2,
  },
  heroSub: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.72)',
    marginBottom: 6,
  },
  heroBtn: {
    minHeight: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  heroBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.paper,
  },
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
    fontSize: 16,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  detailHint: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.muted,
  },
});
