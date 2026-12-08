import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenBackdrop } from '@/components/labsync-brand';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { classLocalDateTime } from '@/features/academic/time';
import { permitStatuses, useLive, type Permit } from '@/features/participation/data';
import { Card, Feedback, styles as ui } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import type { ManagedClass } from '@/lib/classes';
import { formatRupiah, type DashboardSession, type DashboardTimestamp } from './period';

function tzShortLabel(tz: string) {
  if (tz === 'Asia/Jakarta' || tz === 'Asia/Pontianak') return 'WIB';
  if (tz === 'Asia/Makassar') return 'WITA';
  if (tz === 'Asia/Jayapura') return 'WIT';
  return tz;
}

function formatSessionWindow(startsAtMs: number, endsAtMs: number, tz: string, statusLabel: string) {
  const startDate = new Date(startsAtMs);
  const startLocal = classLocalDateTime(startDate, tz);
  const endLocal = classLocalDateTime(new Date(endsAtMs), tz);
  const dayText = startDate.toLocaleDateString('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: tz,
  });
  return `${dayText} · ${startLocal.time} – ${endLocal.time} ${tzShortLabel(tz)} · ${statusLabel}`;
}

function formatCheckInTime(ms: number, tz: string) {
  const localTime = classLocalDateTime(new Date(ms), tz);
  return `${localTime.time} ${tzShortLabel(tz)}`;
}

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

type SessionReviewSummary = {
  totalSubmitted?: number;
  positiveCount?: number;
  neutralCount?: number;
  negativeCount?: number;
  failedCount?: number;
};

type SessionReviewItem = {
  id: string;
  studentNameSnapshot?: string;
  nimSnapshot?: string;
  text: string;
  sentiment?: 'positive' | 'neutral' | 'negative' | null;
  submittedAt?: DashboardTimestamp;
};

export function AslabSessionDetail() {
  const { sessionId } = useLocalSearchParams<{ sessionId?: string }>();
  const { user, role } = useAuth();
  const uid = role === 'aslab' ? (user?.uid ?? '') : '';
  const [attempt, setAttempt] = useState(0);

  const sessionState = useLive<DashboardSession>(
    uid,
    uid && sessionId ? { kind: 'doc', path: `sessions/${sessionId}` } : null,
    attempt,
  );
  const session = sessionState.data;

  const classState = useLive<ManagedClass>(
    uid,
    uid && session?.classId ? { kind: 'doc', path: `classes/${session.classId}` } : null,
    attempt,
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
    attempt,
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
    attempt,
  );
  const reviewSummaryState = useLive<SessionReviewSummary>(
    uid,
    uid && sessionId ? { kind: 'doc', path: `reviewSummaries/${sessionId}` } : null,
    attempt,
  );
  const reviewsState = useLive<SessionReviewItem[]>(
    uid,
    uid && sessionId && session?.classId
      ? {
          kind: 'list',
          path: 'reviews',
          filters: [
            { field: 'classId', value: session.classId },
            { field: 'sessionId', value: sessionId },
          ],
        }
      : null,
    attempt,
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
  const reviews = [...(reviewsState.data ?? [])].sort(
    (a, b) => (b.submittedAt?.toMillis?.() ?? 0) - (a.submittedAt?.toMillis?.() ?? 0),
  );
  const reviewSummary = reviewSummaryState.data;
  const posCount = reviewSummary?.positiveCount ?? 0;
  const neuCount = reviewSummary?.neutralCount ?? 0;
  const negCount = reviewSummary?.negativeCount ?? 0;
  const analyzedReviews = posCount + neuCount + negCount;
  const sentimentSummaryText =
    analyzedReviews > 0
      ? `Dari ${analyzedReviews} ulasan teranalisis: ${posCount} positif, ${neuCount} netral, ${negCount} negatif.`
      : 'Belum ada ulasan teranalisis untuk sesi ini.';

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
            <Text style={local.readOnlyPill}>Hanya Baca</Text>
          </View>
          <Text style={local.bandEyebrow}>
            {cls ? `${cls.courseName.toUpperCase()} · ${cls.name.toUpperCase()}` : 'DETAIL SESI'}
            {session ? ` · ${session.room.toUpperCase()}` : ''}
          </Text>
          <Text style={local.bandTitle}>{session?.moduleTitle ?? 'Detail Sesi'}</Text>
          {session && statusStyle ? (
            <Text style={local.bandSubtitle}>
              {formatSessionWindow(
                session.startsAt.toMillis(),
                session.endsAt.toMillis(),
                tz,
                statusStyle.label,
              )}
            </Text>
          ) : (
            <Text style={local.bandSubtitle}>Ringkasan presensi dan izin (hanya baca)</Text>
          )}
        </View>

        <View style={local.body}>
          <Feedback
            loading={loading}
            error={error}
            offline={offline}
            retry={() => setAttempt((n) => n + 1)}
          />

          {!sessionState.loading && !session ? (
            <Card title="Sesi tidak ditemukan." />
          ) : session ? (
            <>
              <View style={local.summaryRow}>
                <View style={local.summaryBox}>
                  <Text style={local.summaryVal}>{onTimeCount}</Text>
                  <Text style={local.summaryLabel}>Tepat Waktu</Text>
                </View>
                <View style={local.summaryBox}>
                  <Text style={local.summaryVal}>{lateCount}</Text>
                  <Text style={local.summaryLabel}>Terlambat</Text>
                </View>
                <View style={local.summaryBox}>
                  <Text style={local.summaryVal}>{approvedPermits}</Text>
                  <Text style={local.summaryLabel}>Izin</Text>
                </View>
              </View>

              <Card title={`Daftar Presensi (${attendances.length})`}>
                {attendances.length === 0 ? (
                  <Text style={ui.muted}>Belum ada catatan presensi pada sesi ini.</Text>
                ) : (
                  attendances.map((item, idx) => {
                    const isLate = item.attendanceStatus === 'late';
                    const num = String(idx + 1).padStart(2, '0');
                    const lateLabel =
                      isLate && item.fineId && typeof item.fineAmount === 'number'
                        ? `Terlambat · ${formatRupiah(item.fineAmount)}`
                        : isLate
                          ? `Terlambat ${item.lateMinutes ?? 0}m`
                          : 'Tepat Waktu';
                    return (
                      <View
                        key={item.id}
                        style={[local.itemRow, idx === 0 && local.itemRowFirst]}
                      >
                        <View style={local.itemLeft}>
                          <Text style={local.nameText}>
                            {num} · {item.studentNameSnapshot}
                          </Text>
                          <Text style={local.microText}>
                            {item.nimSnapshot} · {formatCheckInTime(item.checkedInAt.toMillis(), tz)}
                          </Text>
                        </View>
                        <Text style={isLate ? local.latePill : local.onTimePill}>{lateLabel}</Text>
                      </View>
                    );
                  })
                )}
              </Card>

              <Card title={`Daftar Izin (${permits.length})`}>
                {permits.length === 0 ? (
                  <Text style={ui.muted}>Tidak ada pengajuan izin pada sesi ini.</Text>
                ) : (
                  permits.map((permit, idx) => (
                    <View
                      key={permit.id}
                      style={[local.itemRow, idx === 0 && local.itemRowFirst]}
                    >
                      <View style={local.itemLeft}>
                        <Text style={local.nameText}>
                          {permit.studentNameSnapshot} ({permit.nimSnapshot})
                        </Text>
                        <Text style={local.microText}>{permit.reason}</Text>
                        {permit.decisionNote ? (
                          <Text style={local.microText}>Catatan: {permit.decisionNote}</Text>
                        ) : null}
                      </View>
                      <Text
                        style={
                          permit.status === 'approved'
                            ? local.onTimePill
                            : permit.status === 'rejected'
                              ? local.latePill
                              : local.softPill
                        }
                      >
                        {permitStatuses[permit.status]}
                      </Text>
                    </View>
                  ))
                )}
              </Card>
              <Card title={`Sentimen & Ulasan (${reviews.length})`}>
                <Text style={ui.muted}>{sentimentSummaryText}</Text>
                {reviews.length === 0 ? (
                  <Text style={ui.muted}>Belum ada ulasan praktikan pada sesi ini.</Text>
                ) : (
                  reviews.map((review, idx) => (
                    <View
                      key={review.id}
                      style={[local.itemRow, idx === 0 && local.itemRowFirst]}
                    >
                      <View style={local.itemLeft}>
                        <Text style={local.nameText}>
                          {review.studentNameSnapshot ?? 'Praktikan'}
                          {review.nimSnapshot ? ` (${review.nimSnapshot})` : ''}
                        </Text>
                        <Text style={local.microText}>{review.text}</Text>
                      </View>
                      <Text
                        style={
                          review.sentiment === 'positive'
                            ? local.onTimePill
                            : review.sentiment === 'negative'
                              ? local.latePill
                              : local.softPill
                        }
                      >
                        {review.sentiment === 'positive'
                          ? 'Positif'
                          : review.sentiment === 'negative'
                            ? 'Negatif'
                            : review.sentiment === 'neutral'
                              ? 'Netral'
                              : 'Belum'}
                      </Text>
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
  readOnlyPill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.soft,
    backgroundColor: BrandColors.inkSoft,
    paddingHorizontal: 11,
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
    gap: 8,
  },
  summaryBox: {
    flex: 1,
    backgroundColor: BrandColors.paper,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 1,
  },
  summaryVal: {
    fontSize: 20,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: BrandColors.muted,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: BrandColors.line,
  },
  itemRowFirst: {
    paddingTop: 2,
    borderTopWidth: 0,
  },
  itemLeft: {
    flex: 1,
    gap: 2,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  nameText: {
    fontSize: 14,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  microText: {
    fontSize: 12,
    color: BrandColors.muted,
  },
  onTimePill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.paper,
    backgroundColor: BrandColors.ink,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  latePill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.paper,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  softPill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
});
