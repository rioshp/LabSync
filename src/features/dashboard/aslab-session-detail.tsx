import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { permitStatuses, useLive, type Permit } from '@/features/participation/data';
import { Card, Feedback, Page, styles as ui } from '@/features/participation/ui';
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

  return (
    <Page detail title="Detail Sesi" subtitle="Ringkasan presensi dan izin (hanya baca)" backdrop="topo">
      <Feedback loading={loading} error={error} offline={offline} retry={() => {}} />

      {!sessionState.loading && !session ? (
        <Card title="Sesi tidak ditemukan." />
      ) : session ? (
        <>
          <Card title={session.moduleTitle}>
            <Text style={ui.muted}>
              {cls ? `${cls.courseName} · ${cls.name}` : 'Kelas'} · {session.room}
            </Text>
            <Text style={ui.text}>
              {formatDateTime(new Date(session.startsAt.toMillis()), tz)} –{' '}
              {formatDateTime(new Date(session.endsAt.toMillis()), tz)}
            </Text>
            <Text
              style={[
                local.statusPill,
                {
                  backgroundColor: SessionStatusStyles[session.status].bg,
                  borderColor: SessionStatusStyles[session.status].border,
                  color: SessionStatusStyles[session.status].text,
                },
              ]}
            >
              {SessionStatusStyles[session.status].label}
            </Text>
          </Card>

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
              attendances.map((item) => {
                const isLate = item.attendanceStatus === 'late';
                return (
                  <View key={item.id} style={local.rowCard}>
                    <View style={local.rowBetween}>
                      <Text style={local.nameText}>
                        {item.studentNameSnapshot} ({item.nimSnapshot})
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
    </Page>
  );
}

const local = StyleSheet.create({
  statusPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    fontSize: 12,
    fontWeight: '800',
    overflow: 'hidden',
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
