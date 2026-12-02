import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth-screen';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { Card, Feedback, Page, styles as ui } from '@/features/participation/ui';
import { useAslabDashboardData } from './data';
import {
  computeDashboardMetrics,
  formatRupiah,
  getPeriodBounds,
  shiftAnchorDate,
  type ClassActivityStatus,
  type DashboardPeriod,
  type FinanceHistoryItem,
} from './period';

const PERIOD_OPTIONS: { id: DashboardPeriod; label: string }[] = [
  { id: 'day', label: 'Hari' },
  { id: 'week', label: 'Minggu' },
  { id: 'month', label: 'Bulan' },
];

const ACTIVITY_BADGE: Record<ClassActivityStatus, { label: string; style: 'dark' | 'soft' | 'muted' }> = {
  live: { label: 'Sedang Berlangsung', style: 'dark' },
  scheduled: { label: 'Terjadwal', style: 'soft' },
  idle: { label: 'Tidak Ada Kegiatan', style: 'muted' },
};

const FINANCE_STATUS: Record<
  FinanceHistoryItem['status'],
  { label: string; tone: 'dark' | 'soft' | 'danger' }
> = {
  paid: { label: 'Lunas', tone: 'dark' },
  success: { label: 'Berhasil', tone: 'dark' },
  pending: { label: 'Menunggu', tone: 'soft' },
  unpaid: { label: 'Belum Lunas', tone: 'danger' },
  failed: { label: 'Gagal', tone: 'danger' },
};

export function AslabDashboard() {
  const data = useAslabDashboardData();
  const [period, setPeriod] = useState<DashboardPeriod>('day');
  const [anchorDate, setAnchorDate] = useState(() => new Date());

  const bounds = useMemo(() => getPeriodBounds(period, anchorDate), [period, anchorDate]);

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
        labs: data.labs,
        classes: data.classes,
        sessions: data.sessions,
        enrollments: data.enrollments,
        fines: data.fines,
        payments: data.payments,
        bounds,
      }),
    [data.labs, data.classes, data.sessions, data.enrollments, data.fines, data.payments, bounds],
  );

  const hasAnyLabOrClass = data.labs.length > 0 || data.classes.length > 0;

  return (
    <Page tabScreen backdrop="waves">
      <Card title="Periode Pemantauan">
        <View accessibilityRole="tablist" style={local.periodRow}>
          {PERIOD_OPTIONS.map((option) => {
            const active = option.id === period;
            return (
              <Pressable
                key={option.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setPeriod(option.id)}
                style={({ pressed }) => [
                  local.periodTab,
                  active && local.periodTabActive,
                  pressed && ui.pressed,
                ]}
              >
                <Text style={[local.periodTabText, active && local.periodTabTextActive]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={local.navRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Periode sebelumnya"
            onPress={() => setAnchorDate((current) => shiftAnchorDate(period, current, -1))}
            style={({ pressed }) => [local.navBtn, pressed && ui.pressed]}
          >
            <Text style={local.navBtnText}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke periode sekarang"
            onPress={() => setAnchorDate(new Date())}
            style={local.periodLabelWrap}
          >
            <Text style={local.periodLabel}>{bounds.label}</Text>
            <Text style={local.periodHint}>Ketuk untuk ke hari ini</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Periode berikutnya"
            onPress={() => setAnchorDate((current) => shiftAnchorDate(period, current, 1))}
            style={({ pressed }) => [local.navBtn, pressed && ui.pressed]}
          >
            <Text style={local.navBtnText}>›</Text>
          </Pressable>
        </View>
      </Card>

      <Feedback
        loading={data.loading}
        error={data.error}
        offline={data.offline}
        retry={data.retry}
      />

      {!data.loading && !data.error && !hasAnyLabOrClass ? (
        <Card title="Belum ada laboratorium atau kelas">
          <Text style={ui.text}>
            Tambahkan ruangan lab fisik, mata kuliah, dan kelas praktikum untuk mulai memantau
            keberlangsungan praktikum dan keuangan denda.
          </Text>
          <AuthButton title="Tambah Lab Fisik" onPress={() => router.push('/aslab/lab-form')} />
          <AuthButton
            title="Bulk Insert Kelas"
            variant="outline"
            onPress={() => router.push('/aslab/bulk-kelas')}
          />
          <AuthButton
            title="Kebijakan Presensi & Denda"
            variant="outline"
            onPress={() => router.push('/aslab/policy')}
          />
        </Card>
      ) : null}

      {!data.loading && !data.error && hasAnyLabOrClass ? (
        <>
          <View style={local.kpiGrid}>
            <View style={local.kpiTile}>
              <Text style={local.kpiValue}>{metrics.activeLabCount}</Text>
              <Text style={local.kpiLabel}>Lab Aktif</Text>
              <Text style={local.kpiSub}>{metrics.activeClassCount} Kelas Aktif</Text>
            </View>
            <View style={local.kpiTile}>
              <Text style={local.kpiValue}>{metrics.totalActiveStudents}</Text>
              <Text style={local.kpiLabel}>Praktikan Aktif</Text>
              <Text style={local.kpiSub}>{metrics.periodSessionCount} Sesi Periode Ini</Text>
            </View>
            <View style={local.kpiTile}>
              <Text style={local.kpiValueSmall}>{formatRupiah(metrics.paidRevenue)}</Text>
              <Text style={local.kpiLabel}>Denda Terbayar</Text>
              <Text style={local.kpiSub}>Terverifikasi periode ini</Text>
            </View>
            <View style={local.kpiTile}>
              <Text style={local.kpiValueSmall}>{formatRupiah(metrics.outstandingFines)}</Text>
              <Text style={local.kpiLabel}>Denda Belum Lunas</Text>
              <Text style={local.kpiSub}>Tagihan dibuat periode ini</Text>
            </View>
          </View>

          <Card title="Status Kegiatan Lab & Kelas">
            {metrics.classActivities.length === 0 ? (
              <Text style={ui.muted}>Belum ada kelas aktif.</Text>
            ) : (
              metrics.classActivities.map((item) => {
                const badge = ACTIVITY_BADGE[item.activityStatus];
                return (
                  <Pressable
                    key={item.classId}
                    accessibilityRole="button"
                    onPress={() =>
                      router.push({ pathname: '/aslab/class-detail', params: { id: item.classId } })
                    }
                    style={({ pressed }) => [local.subCard, pressed && ui.pressed]}
                  >
                    <View style={local.rowBetween}>
                      <View style={local.flexOne}>
                        <Text style={local.itemTitle}>
                          {item.courseName} · {item.className}
                        </Text>
                        <Text style={ui.muted}>
                          {item.labName}
                          {item.labDescription ? ` (${item.labDescription})` : ''}
                        </Text>
                      </View>
                      <Text
                        style={
                          badge.style === 'dark'
                            ? ui.badge
                            : badge.style === 'soft'
                              ? ui.badgeSoft
                              : local.badgeNeutral
                        }
                      >
                        {badge.label}
                      </Text>
                    </View>
                    <Text style={ui.muted}>
                      {item.studentCount} praktikan aktif
                      {item.activeSession
                        ? ` · ${item.activeSession.moduleTitle} (${formatDateTime(
                            new Date(item.activeSession.startsAt.toMillis()),
                            item.timeZone,
                          )})`
                        : ''}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </Card>

          <Card title="Jadwal Berlangsung & Akan Datang">
            {metrics.liveAndUpcomingSessions.length === 0 ? (
              <Text style={ui.muted}>Tidak ada sesi berlangsung atau terjadwal pada periode ini.</Text>
            ) : (
              metrics.liveAndUpcomingSessions.map((session) => {
                const cls = metrics.classById.get(session.classId);
                const lab = session.labId ? metrics.labById.get(session.labId) : undefined;
                const statusStyle = SessionStatusStyles[session.status];
                const tz = cls?.timeZone ?? 'Asia/Jakarta';
                return (
                  <Pressable
                    key={session.id}
                    accessibilityRole="button"
                    onPress={() =>
                      router.push({
                        pathname: '/aslab/sesi-detail',
                        params: { sessionId: session.id },
                      })
                    }
                    style={({ pressed }) => [local.subCard, pressed && ui.pressed]}
                  >
                    <View style={local.rowBetween}>
                      <View style={local.flexOne}>
                        <Text style={local.itemTitle}>{session.moduleTitle}</Text>
                        <Text style={ui.muted}>
                          {cls ? `${cls.courseName} · ${cls.name}` : 'Kelas'}
                        </Text>
                      </View>
                      <Text
                        style={[
                          local.statusPill,
                          {
                            backgroundColor: statusStyle.bg,
                            borderColor: statusStyle.border,
                            color: statusStyle.text,
                          },
                        ]}
                      >
                        {session.status === 'open' ? 'Live' : statusStyle.label}
                      </Text>
                    </View>
                    <Text style={ui.text}>
                      {lab?.name ?? session.room} ·{' '}
                      {formatDateTime(new Date(session.startsAt.toMillis()), tz)} –{' '}
                      {formatDateTime(new Date(session.endsAt.toMillis()), tz)}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </Card>

          <Card title="Riwayat Kegiatan Laboratorium">
            {metrics.pastSessions.length === 0 ? (
              <Text style={ui.muted}>Belum ada riwayat sesi selesai atau dibatalkan pada periode ini.</Text>
            ) : (
              metrics.pastSessions.map((session) => {
                const cls = metrics.classById.get(session.classId);
                const statusStyle = SessionStatusStyles[session.status];
                const tz = cls?.timeZone ?? 'Asia/Jakarta';
                const hasCounts =
                  typeof session.presentCount === 'number' ||
                  typeof session.lateCount === 'number' ||
                  typeof session.excusedCount === 'number';
                return (
                  <Pressable
                    key={session.id}
                    accessibilityRole="button"
                    onPress={() =>
                      router.push({
                        pathname: '/aslab/sesi-detail',
                        params: { sessionId: session.id },
                      })
                    }
                    style={({ pressed }) => [local.subCard, pressed && ui.pressed]}
                  >
                    <View style={local.rowBetween}>
                      <View style={local.flexOne}>
                        <Text style={local.itemTitle}>{session.moduleTitle}</Text>
                        <Text style={ui.muted}>
                          {cls ? `${cls.courseName} · ${cls.name}` : 'Kelas'} · {session.room}
                        </Text>
                      </View>
                      <Text
                        style={[
                          local.statusPill,
                          {
                            backgroundColor: statusStyle.bg,
                            borderColor: statusStyle.border,
                            color: statusStyle.text,
                          },
                        ]}
                      >
                        {statusStyle.label}
                      </Text>
                    </View>
                    <Text style={ui.muted}>
                      {formatDateTime(new Date(session.startsAt.toMillis()), tz)}
                    </Text>
                    <Text style={ui.text}>
                      {hasCounts
                        ? `Tepat Waktu: ${session.presentCount ?? 0} · Terlambat: ${session.lateCount ?? 0} · Izin: ${session.excusedCount ?? 0}`
                        : 'Ringkasan kehadiran: - (ketuk untuk detail)'}
                    </Text>
                  </Pressable>
                );
              })
            )}
          </Card>

          <Card title="Riwayat Keuangan Denda">
            {metrics.financeItems.length === 0 ? (
              <Text style={ui.muted}>Belum ada transaksi atau tagihan denda pada periode ini.</Text>
            ) : (
              metrics.financeItems.map((item) => {
                const badge = FINANCE_STATUS[item.status];
                return (
                  <View key={item.id} style={local.subCard}>
                    <View style={local.rowBetween}>
                      <View style={local.flexOne}>
                        <Text style={local.itemTitle}>
                          {item.studentName} ({item.nim})
                        </Text>
                        <Text style={ui.muted}>{item.sessionLabel}</Text>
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
                    <View style={local.rowBetween}>
                      <Text style={local.amountText}>{formatRupiah(item.amount)}</Text>
                      <Text style={ui.muted}>{formatDateTime(new Date(item.timestampMs))}</Text>
                    </View>
                  </View>
                );
              })
            )}
          </Card>
        </>
      ) : null}
    </Page>
  );
}

const local = StyleSheet.create({
  periodRow: {
    flexDirection: 'row',
    gap: 8,
  },
  periodTab: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodTabActive: {
    backgroundColor: BrandColors.ink,
    borderColor: BrandColors.ink,
  },
  periodTabText: {
    fontSize: 14,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  periodTabTextActive: {
    color: BrandColors.paper,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  navBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBtnText: {
    fontSize: 22,
    fontWeight: '700',
    color: BrandColors.ink,
    lineHeight: 24,
  },
  periodLabelWrap: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  periodHint: {
    fontSize: 11,
    color: BrandColors.muted,
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  kpiTile: {
    flexBasis: '48%',
    flexGrow: 1,
    backgroundColor: BrandColors.paper,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BrandColors.line,
    padding: 14,
    gap: 3,
  },
  kpiValue: {
    fontSize: 24,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.5,
  },
  kpiValueSmall: {
    fontSize: 18,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.3,
  },
  kpiLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.inkSoft,
  },
  kpiSub: {
    fontSize: 11,
    color: BrandColors.muted,
  },
  subCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    padding: 12,
    gap: 6,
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
  itemTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  amountText: {
    fontSize: 14,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  statusPill: {
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: '800',
    overflow: 'hidden',
  },
  badgeNeutral: {
    color: BrandColors.muted,
    backgroundColor: BrandColors.paper,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: '700',
    overflow: 'hidden',
  },
});
