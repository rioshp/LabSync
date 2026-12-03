import { router } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthButton } from '@/components/auth-screen';
import { CornerDotAccent } from '@/components/labsync-brand';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { Card, Feedback, Page, styles as ui } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import { useAslabDashboardData } from './data';
import {
  computeDashboardMetrics,
  formatRupiah,
  getPeriodBounds,
  shiftAnchorDate,
  type DashboardPeriod,
  type DashboardSession,
  type FinanceHistoryItem,
} from './period';

const WEEKDAYS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];
const MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

function buildMonthDays(year: number, month: number): (number | null)[] {
  const firstDay = new Date(year, month, 1).getDay();
  const mondayIndex = (firstDay + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = Array(mondayIndex).fill(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

const PERIOD_OPTIONS: { id: DashboardPeriod; label: string }[] = [
  { id: 'day', label: 'Hari' },
  { id: 'week', label: 'Minggu' },
  { id: 'month', label: 'Bulan' },
];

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
  const { profile } = useAuth();
  const data = useAslabDashboardData();
  const [period, setPeriod] = useState<DashboardPeriod>('day');
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(() => ({
    year: new Date().getFullYear(),
    month: new Date().getMonth(),
  }));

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
  const sessionsByClass = useMemo(() => {
    const map = new Map<string, DashboardSession[]>();
    const seen = new Set<string>();
    for (const session of [...metrics.liveAndUpcomingSessions, ...metrics.pastSessions]) {
      if (seen.has(session.id)) continue;
      seen.add(session.id);
      const list = map.get(session.classId) ?? [];
      list.push(session);
      map.set(session.classId, list);
    }
    return map;
  }, [metrics.liveAndUpcomingSessions, metrics.pastSessions]);

  const orphanClassIds = useMemo(() => {
    const activeIds = new Set(metrics.classActivities.map((item) => item.classId));
    return [...sessionsByClass.keys()].filter((classId) => !activeIds.has(classId));
  }, [metrics.classActivities, sessionsByClass]);

  const openCalendar = () => {
    setPickerMonth({ year: anchorDate.getFullYear(), month: anchorDate.getMonth() });
    setPickerOpen(true);
  };
  const monthCells = useMemo(
    () => buildMonthDays(pickerMonth.year, pickerMonth.month),
    [pickerMonth.year, pickerMonth.month],
  );

  return (
    <Page tabScreen backdrop="topo">
      <View style={local.heroCard}>
        <View style={local.rowBetween}>
          <Text style={local.heroEyebrow}>ASISTEN LABORATORIUM</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih tanggal pemantauan"
            onPress={openCalendar}
            style={({ pressed }) => [local.datePill, pressed && ui.pressed]}
          >
            <Text style={local.datePillText}>{bounds.label}</Text>
          </Pressable>
        </View>
        <Text style={local.heroName}>{profile?.displayName ?? 'Aslab'}</Text>
        <View accessibilityRole="tablist" style={local.heroSegTrack}>
          {PERIOD_OPTIONS.map((option) => {
            const active = option.id === period;
            return (
              <Pressable
                key={option.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setPeriod(option.id)}
                style={({ pressed }) => [
                  local.heroSegItem,
                  active && local.heroSegItemActive,
                  pressed && ui.pressed,
                ]}
              >
                <Text style={[local.heroSegText, active && local.heroSegTextActive]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={local.heroNavRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Periode sebelumnya"
            onPress={() => setAnchorDate((current) => shiftAnchorDate(period, current, -1))}
            style={({ pressed }) => [local.heroNavBtn, pressed && ui.pressed]}
          >
            <Text style={local.heroNavText}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Pilih tanggal dari kalender"
            onPress={openCalendar}
            style={({ pressed }) => [local.heroDateBtn, pressed && ui.pressed]}
          >
            <Text style={local.heroDateBtnText}>Pilih tanggal</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Kembali ke hari ini"
            onPress={() => setAnchorDate(new Date())}
            style={({ pressed }) => [local.heroTodayBtn, pressed && ui.pressed]}
          >
            <Text style={local.heroTodayText}>Hari ini</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Periode berikutnya"
            onPress={() => setAnchorDate((current) => shiftAnchorDate(period, current, 1))}
            style={({ pressed }) => [local.heroNavBtn, pressed && ui.pressed]}
          >
            <Text style={local.heroNavText}>›</Text>
          </Pressable>
        </View>
      </View>

      <Modal
        visible={pickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerOpen(false)}
      >
        <Pressable style={local.sheetBackdrop} onPress={() => setPickerOpen(false)}>
          <Pressable style={local.sheetCard} onPress={() => {}}>
            <View style={local.sheetHead}>
              <Text style={local.sheetTitle}>Pilih tanggal pemantauan</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tutup pemilih tanggal"
                onPress={() => setPickerOpen(false)}
                style={local.sheetCloseBtn}
              >
                <Text style={local.sheetCloseText}>Tutup</Text>
              </Pressable>
            </View>
            <View style={local.calHeader}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bulan sebelumnya"
                onPress={() =>
                  setPickerMonth((m) =>
                    m.month === 0
                      ? { year: m.year - 1, month: 11 }
                      : { year: m.year, month: m.month - 1 },
                  )
                }
                style={local.navBtn}
              >
                <Text style={local.navBtnText}>‹</Text>
              </Pressable>
              <Text style={local.periodLabel}>
                {MONTHS_ID[pickerMonth.month]} {pickerMonth.year}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Bulan berikutnya"
                onPress={() =>
                  setPickerMonth((m) =>
                    m.month === 11
                      ? { year: m.year + 1, month: 0 }
                      : { year: m.year, month: m.month + 1 },
                  )
                }
                style={local.navBtn}
              >
                <Text style={local.navBtnText}>›</Text>
              </Pressable>
            </View>
            <View style={local.calWeekRow}>
              {WEEKDAYS.map((d) => (
                <Text key={d} style={local.calWeekCell}>
                  {d}
                </Text>
              ))}
            </View>
            <View style={local.calGrid}>
              {monthCells.map((day, idx) => {
                if (!day) return <View key={`empty-${idx}`} style={local.calDayCell} />;
                const selected =
                  anchorDate.getFullYear() === pickerMonth.year &&
                  anchorDate.getMonth() === pickerMonth.month &&
                  anchorDate.getDate() === day;
                return (
                  <Pressable
                    key={`day-${day}`}
                    accessibilityRole="button"
                    onPress={() => {
                      setAnchorDate(new Date(pickerMonth.year, pickerMonth.month, day, 12, 0, 0));
                      setPickerOpen(false);
                    }}
                    style={local.calDayCell}
                  >
                    <View style={[local.calDayCircle, selected && local.calDayCircleActive]}>
                      <Text style={[local.calDayText, selected && local.calDayTextActive]}>
                        {day}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <AuthButton
              title="Kembali ke hari ini"
              variant="outline"
              onPress={() => {
                setAnchorDate(new Date());
                setPickerOpen(false);
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>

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
              <Text style={[local.kpiValueSmall, local.kpiSuccess]}>
                {formatRupiah(metrics.paidRevenue)}
              </Text>
              <Text style={local.kpiLabel}>Denda Terbayar</Text>
              <Text style={local.kpiSub}>Terverifikasi periode ini</Text>
            </View>
            <View style={local.kpiTile}>
              <Text style={local.kpiValueSmall}>{formatRupiah(metrics.outstandingFines)}</Text>
              <Text style={local.kpiLabel}>Denda Belum Lunas</Text>
              <Text style={local.kpiSub}>Tagihan dibuat periode ini</Text>
            </View>
          </View>

          <Text style={local.sectionEyebrow}>
            STATUS KEGIATAN LAB & KELAS ({metrics.classActivities.length})
          </Text>

          {metrics.classActivities.length === 0 && orphanClassIds.length === 0 ? (
            <Card title="Belum ada kelas aktif">
              <Text style={ui.muted}>
                Tambahkan kelas praktikum di tab Lab & Kelas untuk mulai memantau kegiatan.
              </Text>
            </Card>
          ) : (
            <>
              {metrics.classActivities.map((item, idx) => {
                const indexLabel = String(idx + 1).padStart(2, '0');
                const classSessions = sessionsByClass.get(item.classId) ?? [];
                const hasLive = item.activityStatus === 'live';
                const hasScheduled = item.activityStatus === 'scheduled';
                const hasAnySession = classSessions.length > 0;
                const badgeLabel = hasLive
                  ? '● Terbuka'
                  : hasScheduled
                    ? 'Terjadwal'
                    : hasAnySession
                      ? `${classSessions.length} Sesi`
                      : 'Tidak Ada Kegiatan';

                return (
                  <View
                    key={item.classId}
                    style={[local.activityCard, hasLive && local.activityCardLive]}
                  >
                    {hasLive ? <CornerDotAccent /> : null}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Buka detail kelas ${item.className}`}
                      onPress={() =>
                        router.push({ pathname: '/aslab/class-detail', params: { id: item.classId } })
                      }
                      style={({ pressed }) => [local.activityHeader, pressed && ui.pressed]}
                    >
                      <View style={local.rowBetween}>
                        <View style={local.titleInlineRow}>
                          <View style={local.indexBadge}>
                            <Text style={local.indexBadgeText}>{indexLabel}</Text>
                          </View>
                          <Text numberOfLines={1} style={local.activityTitle}>
                            {item.courseName} · {item.className}
                          </Text>
                        </View>
                        <Text
                          style={
                            hasLive
                              ? local.compactBadgeDark
                              : hasScheduled || hasAnySession
                                ? local.compactBadgeSoft
                                : local.badgeNeutral
                          }
                        >
                          {badgeLabel}
                        </Text>
                      </View>
                      <View style={local.metaRow}>
                        <SymbolView
                          name={{ ios: 'mappin.and.ellipse', android: 'place', web: 'place' } as never}
                          size={12}
                          tintColor={BrandColors.muted}
                        />
                        <Text numberOfLines={1} style={local.metaText}>
                          {item.labName} · {item.studentCount} praktikan aktif
                        </Text>
                      </View>
                    </Pressable>

                    {classSessions.length > 0 ? (
                      <View style={local.sessionList}>
                        {classSessions.map((session) => {
                          const statusStyle = SessionStatusStyles[session.status];
                          const isOpen = session.status === 'open';
                          const hasCounts =
                            typeof session.presentCount === 'number' ||
                            typeof session.lateCount === 'number' ||
                            typeof session.excusedCount === 'number';
                          return (
                            <Pressable
                              key={session.id}
                              accessibilityRole="button"
                              accessibilityLabel={`Buka detail sesi ${session.moduleTitle}`}
                              onPress={() =>
                                router.push({
                                  pathname: '/aslab/sesi-detail',
                                  params: { sessionId: session.id },
                                })
                              }
                              style={({ pressed }) => [
                                local.sessionTile,
                                isOpen && local.sessionTileOpen,
                                pressed && ui.pressed,
                              ]}
                            >
                              <View style={local.rowBetween}>
                                <Text numberOfLines={1} style={local.sessionTitle}>
                                  {session.moduleTitle}
                                </Text>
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
                                  {isOpen ? `● ${statusStyle.label}` : statusStyle.label}
                                </Text>
                              </View>
                              <View style={local.metaRow}>
                                <SymbolView
                                  name={{ ios: 'clock', android: 'schedule', web: 'schedule' } as never}
                                  size={12}
                                  tintColor={BrandColors.muted}
                                />
                                <Text numberOfLines={1} style={local.metaText}>
                                  {formatDateTime(
                                    new Date(session.startsAt.toMillis()),
                                    item.timeZone,
                                  )}
                                  {(session.status === 'closed' || isOpen) && hasCounts
                                    ? ` · ${session.presentCount ?? 0} tepat · ${session.lateCount ?? 0} telat · ${session.excusedCount ?? 0} izin`
                                    : ''}
                                </Text>
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })}

              {orphanClassIds.map((classId) => {
                const cls = metrics.classById.get(classId);
                const tz = cls?.timeZone ?? 'Asia/Jakarta';
                const classSessions = sessionsByClass.get(classId) ?? [];
                return (
                  <View key={`archived-${classId}`} style={local.activityCard}>
                    <View style={local.rowBetween}>
                      <Text style={local.activityTitle}>
                        {cls ? `${cls.courseName} · ${cls.name}` : 'Kelas Terarsip'}
                      </Text>
                      <Text style={local.badgeNeutral}>Arsip</Text>
                    </View>
                    <View style={local.sessionList}>
                      {classSessions.map((session) => {
                        const statusStyle = SessionStatusStyles[session.status];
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
                            style={({ pressed }) => [local.sessionTile, pressed && ui.pressed]}
                          >
                            <View style={local.rowBetween}>
                              <Text numberOfLines={1} style={local.sessionTitle}>
                                {session.moduleTitle}
                              </Text>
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
                            <Text style={local.metaText}>
                              {formatDateTime(new Date(session.startsAt.toMillis()), tz)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })}
            </>
          )}

          <Text style={local.sectionEyebrow}>
            RIWAYAT KEUANGAN DENDA ({metrics.financeItems.length})
          </Text>

          {metrics.financeItems.length === 0 ? (
            <Card>
              <Text style={ui.muted}>Belum ada transaksi atau tagihan denda pada periode ini.</Text>
            </Card>
          ) : (
            metrics.financeItems.map((item) => {
              const badge = FINANCE_STATUS[item.status];
              return (
                <View key={item.id} style={local.financeCard}>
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
        </>
      ) : null}
    </Page>
  );
}

const local = StyleSheet.create({
  heroCard: {
    backgroundColor: BrandColors.ink,
    borderRadius: 24,
    padding: 18,
    gap: 10,
  },
  heroEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    color: BrandColors.neutralMid,
  },
  heroName: {
    fontSize: 22,
    fontWeight: '800',
    color: BrandColors.paper,
    letterSpacing: -0.4,
  },
  datePill: {
    backgroundColor: BrandColors.inkSoft,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
  },
  datePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.paper,
  },
  heroSegTrack: {
    flexDirection: 'row',
    backgroundColor: BrandColors.inkSoft,
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  heroSegItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroSegItemActive: {
    backgroundColor: BrandColors.paper,
  },
  heroSegText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.soft,
  },
  heroSegTextActive: {
    color: BrandColors.ink,
  },
  heroNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  heroNavBtn: {
    width: 38,
    height: 38,
    borderRadius: 999,
    backgroundColor: BrandColors.inkSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroNavText: {
    fontSize: 20,
    fontWeight: '700',
    color: BrandColors.paper,
    lineHeight: 22,
  },
  heroDateBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: BrandColors.inkSoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  heroDateBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.paper,
  },
  heroTodayBtn: {
    minHeight: 38,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BrandColors.inkSoft,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTodayText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.soft,
  },
  calHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  calWeekRow: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  calWeekCell: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.muted,
  },
  calGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: 12,
  },
  calDayCell: {
    width: '14.285%',
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calDayCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calDayCircleActive: {
    backgroundColor: BrandColors.ink,
  },
  calDayText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
  calDayTextActive: {
    color: BrandColors.paper,
  },
  kpiSuccess: {
    color: BrandColors.success,
  },
  sectionEyebrow: {
    color: BrandColors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginTop: 4,
  },
  activityCard: {
    backgroundColor: BrandColors.paper,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 10,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 1,
  },
  activityCardLive: {
    borderWidth: 1.5,
    borderColor: BrandColors.ink,
  },
  activityHeader: {
    gap: 6,
  },
  titleInlineRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  indexBadge: {
    backgroundColor: BrandColors.pageBackground,
    borderWidth: 1,
    borderColor: BrandColors.line,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
  },
  indexBadgeText: {
    color: BrandColors.ink,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  activityTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.2,
  },
  compactBadgeDark: {
    color: BrandColors.paper,
    backgroundColor: BrandColors.ink,
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
  },
  compactBadgeSoft: {
    color: BrandColors.ink,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 10,
    paddingVertical: 3.5,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    fontSize: 12,
    color: BrandColors.muted,
    flexShrink: 1,
  },
  sessionList: {
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: BrandColors.line,
  },
  sessionTile: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 5,
  },
  sessionTileOpen: {
    borderColor: BrandColors.ink,
    borderWidth: 1.5,
  },
  sessionTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  financeCard: {
    backgroundColor: BrandColors.paper,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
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
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 13,
    paddingVertical: 12,
    gap: 3,
  },
  kpiValue: {
    fontSize: 22,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.5,
  },
  kpiValueSmall: {
    fontSize: 17,
    fontWeight: '800',
    color: BrandColors.ink,
    letterSpacing: -0.3,
  },
  kpiLabel: {
    fontSize: 12,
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
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
  },
  badgeNeutral: {
    color: BrandColors.muted,
    backgroundColor: BrandColors.paper,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '700',
    overflow: 'hidden',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(20, 20, 20, 0.45)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  sheetCard: {
    backgroundColor: BrandColors.paper,
    borderRadius: 24,
    padding: 18,
    gap: 12,
    borderWidth: 1,
    borderColor: BrandColors.line,
  },
  sheetHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  sheetCloseBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: BrandColors.soft,
  },
  sheetCloseText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
  },
});
