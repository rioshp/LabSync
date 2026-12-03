import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenBackdrop } from '@/components/labsync-brand';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { permitStatuses, useLive, type Permit } from '@/features/participation/data';
import { Card, Feedback, styles as ui } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import type { ManagedClass } from '@/lib/classes';
import { formatRupiah, type DashboardSession, type DashboardTimestamp } from './period';

type SessionAttendanceItem = {
  id: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
  checkedInAt: DashboardTimestamp;
  attendanceStatus?: 'on_time' | 'late';
  lateMinutes?: number;
  fineAmount?: number;
  fineId?: string | null;
};

export function AslabSessionDetail() {
  const { sessionId } = useLocalSearchParams<{ sessionId?: string }>();
  const { user, role } = useAuth();
  const uid = role === 'aslab' ? (user?.uid ?? '') : '';

  const sessionState = useLive<DashboardSession>(
    uid,
    uid && sessionId ? { kind: 'doc', path: `sessions/${sessionId}` } : null,
  );
  const session = sessionState.data;

  const classState = useLive<ManagedClass>(
    uid,
    uid && session?.classId ? { kind: 'doc', path: `classes/${session.classId}` } : null,
  );
  const attendancesState = useLive<SessionAttendanceItem[]>(
    uid,
    uid && sessionId
      ? {
          kind: 'list',
          path: 'attendances',
          filters: [
            { field: 'aslabUid', value: uid },
            { field: 'sessionId', value: sessionId },
          ],
        }
      : null,
  );
  const permitsState = useLive<Permit[]>(
    uid,
    uid && sessionId
      ? {
          kind: 'list',
          path: 'permits',
          filters: [
            { field: 'aslabUid', value: uid },
            { field: 'sessionId', value: sessionId },
          ],
        }
      : null,
  );

  const loading = sessionState.loading || attendancesState.loading || permitsState.loading;
  const error = sessionState.error ?? classState.error ?? attendancesState.error ?? permitsState.error;
  const offline = sessionState.offline || attendancesState.offline || permitsState.offline;

  const attendances = [...(attendancesState.data ?? [])].sort(
    (a, b) => (b.checkedInAt?.toMillis?.() ?? 0) - (a.checkedInAt?.toMillis?.() ?? 0),
  );
  const permits = [...(permitsState.data ?? [])].sort(
    (a, b) => (b.submittedAt?.toMillis?.() ?? 0) - (a.submittedAt?.toMillis?.() ?? 0),
  );
  const onTimeCount = attendances.filter((a) => a.attendanceStatus !== 'late').length;
  const lateCount = attendances.filter((a) => a.attendanceStatus === 'late').length;
  const approvedPermits = permits.filter((p) => p.status === 'approved').length;

  const cls = classState.data;
  const tz = cls?.timeZone ?? 'Asia/Jakarta';
  const insets = useSafeAreaInsets();
  const statusStyle = session ? SessionStatusStyles[session.status] : null;

  return (
    <View style={local.root}>
      <StatusBar style="light" />
      <ScreenBackdrop variant="topo" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 32) }}
      >
        <View style={[local.darkBand, { paddingTop: Math.max(insets.top + 12, 24) }]}>
          <View style={local.rowBetween}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              onPress={() => router.back()}
              style={({ pressed }) => [local.backBtn, pressed && ui.pressed]}
            >
              <SymbolView
                name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' } as never}
                tintColor={BrandColors.paper}
                size={18}
              />
            </Pressable>
            <View style={local.badgeRow}>
              <Text style={local.readOnlyPill}>Hanya Baca</Text>
              {statusStyle ? <Text style={local.bandStatusPill}>{statusStyle.label}</Text> : null}
            </View>
          </View>
          <Text style={local.bandEyebrow}>
            {cls ? `${cls.courseName.toUpperCase()} · ${cls.name.toUpperCase()}` : 'DETAIL SESI'}
            {session ? ` · ${session.room.toUpperCase()}` : ''}
          </Text>
          <Text style={local.bandTitle}>{session?.moduleTitle ?? 'Detail Sesi'}</Text>
          {session ? (
            <Text style={local.bandSubtitle}>
              {formatDateTime(new Date(session.startsAt.toMillis()), tz)} –{' '}
              {formatDateTime(new Date(session.endsAt.toMillis()), tz)}
            </Text>
          ) : (
            <Text style={local.bandSubtitle}>Ringkasan presensi dan izin (hanya baca)</Text>
          )}
        </View>

        <View style={local.body}>
          <Feedback loading={loading} error={error} offline={offline} retry={() => {}} />

          {!sessionState.loading && !session ? (
            <Card title="Sesi tidak ditemukan." />
          ) : session ? (
            <>
              <View style={local.summaryRow}>
                <View style={local.summaryBox}>
                  <Text style={local.summaryVal}>{onTimeCount}</Text>
                  <Text style={ui.muted}>Tepat Waktu</Text>
                </View>
                <View style={local.summaryBox}>
                  <Text style={local.summaryVal}>{lateCount}</Text>
                  <Text style={ui.muted}>Terlambat</Text>
                </View>
                <View style={local.summaryBox}>
                  <Text style={local.summaryVal}>{approvedPermits}</Text>
                  <Text style={ui.muted}>Izin Disetujui</Text>
                </View>
              </View>

              <Card title={`Daftar Presensi (${attendances.length})`}>
                {attendances.length === 0 ? (
                  <Text style={ui.muted}>Belum ada catatan presensi pada sesi ini.</Text>
                ) : (
                  attendances.map((item, idx) => {
                    const isLate = item.attendanceStatus === 'late';
                    const num = String(idx + 1).padStart(2, '0');
                    return (
                      <View key={item.id} style={local.rowCard}>
                        <View style={local.rowBetween}>
                          <Text style={local.nameText}>
                            {num} · {item.studentNameSnapshot} ({item.nimSnapshot})
                          </Text>
                          <Text style={isLate ? ui.badgeDanger : ui.badge}>
                            {isLate ? `Terlambat ${item.lateMinutes ?? 0}m` : 'Tepat Waktu'}
                          </Text>
                        </View>
                        <Text style={ui.muted}>
                          Check-in: {formatDateTime(new Date(item.checkedInAt.toMillis()), tz)}
                          {isLate && item.fineId && typeof item.fineAmount === 'number'
                            ? ` · Denda ${formatRupiah(item.fineAmount)}`
                            : ''}
                        </Text>
                      </View>
                    );
                  })
                )}
              </Card>

              <Card title={`Daftar Izin (${permits.length})`}>
                {permits.length === 0 ? (
                  <Text style={ui.muted}>Tidak ada pengajuan izin pada sesi ini.</Text>
                ) : (
                  permits.map((permit) => (
                    <View key={permit.id} style={local.rowCard}>
                      <View style={local.rowBetween}>
                        <Text style={local.nameText}>
                          {permit.studentNameSnapshot} ({permit.nimSnapshot})
                        </Text>
                        <Text
                          style={
                            permit.status === 'approved'
                              ? ui.badge
                              : permit.status === 'rejected'
                                ? ui.badgeDanger
                                : ui.badgeSoft
                          }
                        >
                          {permitStatuses[permit.status]}
                        </Text>
                      </View>
                      <Text style={ui.text}>{permit.reason}</Text>
                      {permit.decisionNote ? (
                        <Text style={ui.muted}>Catatan: {permit.decisionNote}</Text>
                      ) : null}
                    </View>
                  ))
                )}
              </Card>
            </>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const local = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: BrandColors.pageBackground,
  },
  darkBand: {
    backgroundColor: BrandColors.ink,
    paddingHorizontal: 18,
    paddingBottom: 32,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    gap: 8,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 999,
    backgroundColor: BrandColors.inkSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  readOnlyPill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.soft,
    backgroundColor: BrandColors.inkSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  bandStatusPill: {
    fontSize: 11,
    fontWeight: '800',
    color: BrandColors.ink,
    backgroundColor: BrandColors.paper,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    overflow: 'hidden',
  },
  bandEyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    color: BrandColors.neutralMid,
    marginTop: 4,
  },
  bandTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: BrandColors.paper,
    letterSpacing: -0.4,
  },
  bandSubtitle: {
    fontSize: 13,
    color: BrandColors.soft,
  },
  body: {
    paddingHorizontal: 16,
    marginTop: -18,
    gap: 12,
  },
  summaryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  summaryBox: {
    flex: 1,
    backgroundColor: BrandColors.paper,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BrandColors.line,
    padding: 12,
    alignItems: 'center',
    gap: 2,
  },
  summaryVal: {
    fontSize: 20,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  rowCard: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    padding: 12,
    gap: 4,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nameText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: BrandColors.ink,
  },
});
