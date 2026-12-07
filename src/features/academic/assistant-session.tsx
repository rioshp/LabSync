import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AuthButton } from '@/components/auth-screen';
import {
  BottomSheetModal,
  DarkContourOverlay,
  DarkGradientOverlay,
  DiagonalHatchOverlay,
  ScreenBackdrop,
} from '@/components/labsync-brand';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { useAuth } from '@/hooks/useAuth';
import { mutationError, mutate } from '@/lib/mutations';
import {
  useAssistantSession,
  useClassRoster,
  useSessionAttendance,
  useSessionReviews,
  useSessionReviewSummary,
} from '@/features/academic/useAcademic';
import type {
  AcademicSession,
  AttendanceRecord,
  Enrollment,
  SessionReview,
} from '@/features/academic/types';

import { useLive, type Permit } from '@/features/participation/data';

import { styles } from './assistant-session.styles';

const ARROW_BACK_LIGHT = require('../../../assets/images/arrow-back-light.svg');

function formatStartDate(session: AcademicSession) {
  try {
    return session.startsAt.toDate().toLocaleDateString('id-ID', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: session.timeZone,
    });
  } catch {
    return session.date;
  }
}

function formatReviewTime(review: SessionReview, timeZone: string) {
  try {
    return review.submittedAt.toDate().toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
    });
  } catch {
    return '';
  }
}

function reviewSentimentBadge(review: SessionReview) {
  if (review.sentiment === 'positive') return { label: 'Positif', style: styles.sentimentPositive };
  if (review.sentiment === 'neutral') return { label: 'Netral', style: styles.sentimentNeutral };
  if (review.sentiment === 'negative') return { label: 'Negatif', style: styles.sentimentNegative };
  if (review.analysisStatus === 'pending' || review.analysisStatus === 'processing') {
    return { label: 'Menunggu', style: styles.sentimentMuted };
  }
  return { label: 'Gagal', style: styles.sentimentMuted };
}

export default function AssistantSessionRoute() {
  const params = useLocalSearchParams<{
    classId?: string;
    sessionId?: string;
    section?: 'ulasan';
  }>();
  const classId = params.classId ?? null;
  const sessionId = params.sessionId ?? null;
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [section, setSection] = useState<'Presensi' | 'Ulasan & AI'>(
    params.section === 'ulasan' ? 'Ulasan & AI' : 'Presensi',
  );
  const sessionState = useAssistantSession(classId, sessionId);
  const session = sessionState.value;
  const statusBadge = session ? SessionStatusStyles[session.status] : null;
  const showReviews = section === 'Ulasan & AI';
  const attendanceState = useSessionAttendance(
    user?.uid,
    session?.classId ?? null,
    showReviews ? null : (session?.id ?? null),
  );
  const summaryState = useSessionReviewSummary(
    user?.uid,
    showReviews ? (session?.classId ?? null) : null,
    showReviews ? (session?.id ?? null) : null,
  );
  const reviewsState = useSessionReviews(
    user?.uid,
    showReviews ? (session?.classId ?? null) : null,
    showReviews ? (session?.id ?? null) : null,
  );
  const monitoredClass = !showReviews ? (session?.classId ?? null) : null;
  const roster = useClassRoster(user?.uid, session?.classId ?? null);
  const [selectedReview, setSelectedReview] = useState<SessionReview | null>(null);
  const [permitAttempt, setPermitAttempt] = useState(0);
  const permits = useLive<Permit[]>(
    user?.uid ?? '',
    monitoredClass && session
      ? {
          kind: 'list',
          path: 'permits',
          filters: [
            { field: 'classId', value: monitoredClass },
            { field: 'sessionId', value: session.id },
          ],
        }
      : null,
    permitAttempt,
  );
  const [confirmation, setConfirmation] = useState<{
    action: 'open' | 'close';
    sessionId: string;
  } | null>(null);
  const confirmStatus =
    confirmation && confirmation.sessionId === session?.id ? confirmation.action : null;
  const dismissConfirmation = () => setConfirmation(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const transitionLock = useRef(false);

  async function confirmTransition() {
    if (!session || !classId || !confirmStatus || transitionLock.current) return;
    transitionLock.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      await mutate(confirmStatus === 'open' ? 'openSession' : 'closeSession', {
        classId,
        sessionId: session.id,
      });
      dismissConfirmation();
    } catch (error) {
      setActionError(mutationError(error));
    } finally {
      transitionLock.current = false;
      setSubmitting(false);
    }
  }

  function goBack() {
    if (router.canGoBack()) router.back();
    else if (classId) router.replace({ pathname: '/asisten/kelas', params: { classId } });
    else router.replace('/asisten/praktikum');
  }

  const totalReviews = summaryState.value.totalSubmitted;
  const positivePct =
    totalReviews > 0 ? Math.round((summaryState.value.positiveCount / totalReviews) * 100) : 0;
  const pillHeight = (count: number) =>
    totalReviews > 0 ? Math.max(42, Math.round((count / totalReviews) * 100)) : 42;
  const rosterByStudent = new Map(roster.value.map((person) => [person.studentUid, person]));
  const reviewAuthor = (review: SessionReview) => {
    const enrolled = rosterByStudent.get(review.studentUid);
    return {
      name: review.studentNameSnapshot ?? enrolled?.studentNameSnapshot ?? 'Praktikan',
      nim: review.nimSnapshot ?? enrolled?.nimSnapshot ?? null,
    };
  };
  const selectedAuthor = selectedReview ? reviewAuthor(selectedReview) : null;
  const selectedBadge = selectedReview ? reviewSentimentBadge(selectedReview) : null;

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <ScreenBackdrop variant="geometric" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
      >
        <View style={[styles.darkBand, { paddingTop: insets.top + 12 }]}>
          <DarkGradientOverlay />
          <DarkContourOverlay />
          <View style={styles.darkBandTop}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              onPress={goBack}
              style={({ pressed }) => [styles.backCircle, pressed && styles.pressed]}
            >
              <Image
                source={ARROW_BACK_LIGHT}
                contentFit="contain"
                accessible={false}
                style={styles.backIcon}
              />
            </Pressable>
            {statusBadge ? (
              <View
                style={[
                  styles.statusBadge,
                  session?.status === 'open'
                    ? styles.statusBadgeOpen
                    : { backgroundColor: statusBadge.bg, borderColor: statusBadge.border },
                ]}
              >
                <Text
                  style={[
                    styles.statusText,
                    { color: session?.status === 'open' ? BrandColors.ink : statusBadge.text },
                  ]}
                >
                  {session?.status === 'open' ? `● ${statusBadge.label}` : statusBadge.label}
                </Text>
              </View>
            ) : null}
          </View>

          {session ? (
            <>
              <View style={styles.headerInfo}>
                <Text style={styles.eyebrow}>
                  {session.className.toUpperCase()} · RUANG {session.room.toUpperCase()}
                </Text>
                <Text accessibilityRole="header" style={styles.sessionTitle}>
                  {session.module}
                </Text>
                <Text style={styles.darkSub}>
                  {formatStartDate(session)} · {session.startTime} – {session.endTime}
                </Text>
              </View>
              {actionError ? (
                <Text accessibilityRole="alert" style={styles.errorText}>
                  {actionError}
                </Text>
              ) : null}
              {session.status === 'scheduled' ? (
                <View style={styles.actionRow}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={submitting}
                    onPress={() => {
                      setActionError(null);
                      if (session) setConfirmation({ action: 'open', sessionId: session.id });
                    }}
                    style={({ pressed }) => [styles.openButton, pressed && styles.pressed]}
                  >
                    <Text style={styles.openButtonText}>Buka sesi sekarang</Text>
                  </Pressable>
                </View>
              ) : null}
              {session.status === 'open' ? (
                <View style={styles.actionRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setActionError(null);
                      if (session) setConfirmation({ action: 'close', sessionId: session.id });
                    }}
                    style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
                  >
                    <SymbolView
                      name={{
                        ios: 'exclamationmark.triangle',
                        android: 'warning_amber',
                        web: 'warning_amber',
                      }}
                      size={15}
                      tintColor={BrandColors.danger}
                    />
                    <Text style={styles.closeButtonText}>Tutup sesi sekarang</Text>
                  </Pressable>
                </View>
              ) : null}
              {session.status === 'cancelled' ? (
                <Text style={styles.completedNote}>
                  Sesi ini dibatalkan dan tidak dapat dibuka kembali.
                </Text>
              ) : null}
            </>
          ) : (
            <Text accessibilityRole="header" style={styles.sessionTitle}>
              Detail sesi
            </Text>
          )}
        </View>

        <View style={styles.body}>
          {sessionState.loading ? (
            <Loading label="Memuat detail sesi..." />
          ) : sessionState.error ? (
            <LoadError message={sessionState.error} retry={sessionState.retry} />
          ) : !session ? (
            <View style={styles.emptyCard}>
              <Text style={styles.cardTitle}>Sesi tidak ditemukan</Text>
              <Text style={styles.description}>Kembali dan pilih sesi yang masih tersedia.</Text>
            </View>
          ) : (
            <>
              <View accessibilityRole="tablist" style={styles.detailTabs}>
                {(['Presensi', 'Ulasan & AI'] as const).map((tab) => (
                  <Pressable
                    key={tab}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: section === tab }}
                    onPress={() => setSection(tab)}
                    style={[styles.detailTab, section === tab && styles.selectedTab]}
                  >
                    <Text style={[styles.tabText, section === tab && styles.selectedTabText]}>
                      {tab}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {!showReviews ? (
                <View style={styles.summaryCard}>
                  <View style={styles.sectionHeader}>
                    <Text accessibilityRole="header" style={styles.sectionTitle}>
                      Rekap presensi
                    </Text>
                  </View>
                  {attendanceState.loading || roster.loading || permits.loading ? (
                    <Loading label="Memuat rekap presensi..." />
                  ) : attendanceState.error || roster.error || permits.error ? (
                    <LoadError
                      message={attendanceState.error ?? roster.error ?? permits.error ?? ''}
                      retry={() => {
                        attendanceState.retry();
                        roster.retry();
                        setPermitAttempt((attempt) => attempt + 1);
                      }}
                    />
                  ) : (
                    <SessionRecap
                      session={session}
                      roster={roster.value}
                      attendance={attendanceState.value}
                      permits={permits.data ?? []}
                    />
                  )}
                </View>
              ) : (
                <>
                  <View style={styles.summaryCard}>
                    <View style={styles.sectionHeader}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>
                        Sentimen ulasan mahasiswa
                      </Text>
                      {!summaryState.loading && !summaryState.error && totalReviews > 0 ? (
                        <Text style={styles.countBadge}>{totalReviews} ulasan</Text>
                      ) : null}
                    </View>
                    {summaryState.loading ? (
                      <Loading label="Memuat ringkasan…" />
                    ) : summaryState.error ? (
                      <LoadError message={summaryState.error} retry={summaryState.retry} />
                    ) : totalReviews === 0 ? (
                      <Text style={styles.emptyHint}>
                        {session.status === 'closed'
                          ? 'Belum ada ulasan yang dikirim untuk sesi ini.'
                          : 'Praktikan yang hadir bisa mengirim ulasan setelah sesi dibuka atau selesai.'}
                      </Text>
                    ) : (
                      <>
                        <View style={styles.pillChartRow}>
                          <View style={styles.pillTrack}>
                            <View
                              style={[
                                styles.pillFill,
                                styles.pillFillPos,
                                { height: `${pillHeight(summaryState.value.positiveCount)}%` },
                              ]}
                            >
                              <Text style={styles.pillCountLight}>
                                {summaryState.value.positiveCount}
                              </Text>
                              <Text style={styles.pillLabelLight}>Positif · {positivePct}%</Text>
                            </View>
                          </View>
                          <View style={styles.pillTrack}>
                            <View
                              style={[
                                styles.pillFill,
                                styles.pillFillNeu,
                                { height: `${pillHeight(summaryState.value.neutralCount)}%` },
                              ]}
                            >
                              <Text style={styles.pillCountLight}>
                                {summaryState.value.neutralCount}
                              </Text>
                              <Text style={styles.pillLabelLight}>Netral</Text>
                            </View>
                          </View>
                          <View style={styles.pillTrack}>
                            <View
                              style={[
                                styles.pillFill,
                                styles.pillFillNeg,
                                { height: `${pillHeight(summaryState.value.negativeCount)}%` },
                              ]}
                            >
                              <DiagonalHatchOverlay tone="danger" size={140} />
                              <Text style={styles.pillCountNeg}>
                                {summaryState.value.negativeCount}
                              </Text>
                              <Text style={styles.pillLabelNeg}>Negatif</Text>
                            </View>
                          </View>
                        </View>
                        <View style={styles.summaryFooter}>
                          <Text style={styles.summaryFootText}>
                            {(() => {
                              const { positiveCount: pos, neutralCount: neu, negativeCount: neg } =
                                summaryState.value;
                              const analyzed = pos + neu + neg;
                              if (analyzed === 0) return 'Belum ada ulasan yang berhasil dianalisis.';
                              const dominant =
                                pos >= neg && pos >= neu
                                  ? 'Mayoritas praktikan memberikan respons positif.'
                                  : neg > pos && neg >= neu
                                    ? 'Mayoritas praktikan menyampaikan kendala atau respons negatif.'
                                    : 'Respons praktikan cenderung berimbang/netral.';
                              return `Dari ${analyzed} ulasan teranalisis: ${pos} positif, ${neu} netral, ${neg} negatif. ${dominant}`;
                            })()}
                          </Text>
                        </View>
                        {summaryState.value.pendingCount > 0 || summaryState.value.failedCount > 0 ? (
                          <View style={styles.summaryFooter}>
                            {summaryState.value.pendingCount > 0 ? (
                              <Text style={styles.summaryFootText}>
                                {summaryState.value.pendingCount} menunggu analisis
                              </Text>
                            ) : null}
                            {summaryState.value.failedCount > 0 ? (
                              <Text style={styles.summaryFootText}>
                                {summaryState.value.failedCount} gagal dianalisis
                              </Text>
                            ) : null}
                          </View>
                        ) : null}
                      </>
                    )}
                  </View>

                  <View style={styles.summaryCard}>
                    <View style={styles.sectionHeader}>
                      <Text accessibilityRole="header" style={styles.sectionTitle}>
                        Ulasan praktikan
                      </Text>
                      {!reviewsState.loading && !reviewsState.error && reviewsState.value.length > 0 ? (
                        <Text style={styles.countBadge}>{reviewsState.value.length} ulasan</Text>
                      ) : null}
                    </View>
                    {reviewsState.loading ? (
                      <Loading label="Memuat daftar ulasan…" />
                    ) : reviewsState.error ? (
                      <LoadError message={reviewsState.error} retry={reviewsState.retry} />
                    ) : reviewsState.value.length === 0 ? (
                      <Text style={styles.emptyHint}>
                        Belum ada ulasan praktikan yang masuk untuk sesi ini.
                      </Text>
                    ) : (
                      <View style={styles.reviewList}>
                        {reviewsState.value.map((review) => {
                          const author = reviewAuthor(review);
                          const badge = reviewSentimentBadge(review);
                          const isLong = review.text.length > 110 || review.text.includes('\n');
                          const timeLabel = formatReviewTime(review, session.timeZone);
                          return (
                            <Pressable
                              key={review.id}
                              accessibilityRole="button"
                              accessibilityLabel={`Lihat ulasan dari ${author.name}`}
                              onPress={() => setSelectedReview(review)}
                              style={({ pressed }) => [styles.reviewCard, pressed && styles.pressed]}
                            >
                              <View style={styles.reviewCardHeader}>
                                <View style={styles.reviewAuthor}>
                                  <Text style={styles.studentName} numberOfLines={1}>
                                    {author.name}
                                  </Text>
                                  {author.nim ? (
                                    <Text style={styles.reviewMeta}>NIM {author.nim}</Text>
                                  ) : null}
                                </View>
                                <Text style={[styles.sentimentBadge, badge.style]}>
                                  {badge.label}
                                </Text>
                              </View>
                              <Text
                                style={styles.reviewPreviewText}
                                numberOfLines={3}
                                ellipsizeMode="tail"
                              >
                                {review.text}
                              </Text>
                              <View style={styles.reviewCardFooter}>
                                <Text style={styles.reviewTime}>{timeLabel}</Text>
                                <Text style={styles.reviewReadMore}>
                                  {isLong ? 'Baca selengkapnya →' : 'Lihat detail →'}
                                </Text>
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                </>
              )}
            </>
          )}
        </View>
      </ScrollView>

      <BottomSheetModal
        visible={!!selectedReview && !!selectedAuthor && !!session}
        title={selectedAuthor?.name ?? 'Ulasan praktikan'}
        subtitle={selectedAuthor?.nim ? `NIM ${selectedAuthor.nim}` : session?.module}
        onClose={() => setSelectedReview(null)}
      >
        {selectedReview && selectedBadge && session ? (
          <>
            <View style={styles.reviewModalMeta}>
              <Text style={[styles.sentimentBadge, selectedBadge.style]}>
                {selectedBadge.label}
              </Text>
              <Text style={styles.reviewTime}>
                {formatReviewTime(selectedReview, session.timeZone)}
              </Text>
            </View>
            <ScrollView style={styles.reviewModalBody} showsVerticalScrollIndicator>
              <Text style={styles.reviewModalText}>{selectedReview.text}</Text>
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                onPress={() => setSelectedReview(null)}
                style={styles.primaryButton}
              >
                <Text style={styles.primaryButtonText}>Tutup</Text>
              </Pressable>
            </View>
          </>
        ) : null}
      </BottomSheetModal>

      <BottomSheetModal
        visible={!!confirmStatus && !!session}
        title={confirmStatus === 'open' ? 'Buka sesi sekarang?' : 'Tutup sesi sekarang?'}
        subtitle={session?.module}
        danger={confirmStatus === 'close'}
        onClose={() => {
          if (!submitting) dismissConfirmation();
        }}
      >
        <Text style={styles.description}>
          {confirmStatus === 'open'
            ? 'Praktikan aktif di kelas dapat melakukan presensi setelah sesi dibuka.'
            : 'Sesi yang sudah selesai tidak dapat dibuka kembali. Rekap presensi dan ulasan tetap tersedia.'}
        </Text>
        {actionError ? (
          <Text accessibilityRole="alert" style={styles.errorText}>
            {actionError}
          </Text>
        ) : null}
        <View style={styles.modalActions}>
          <Pressable
            accessibilityRole="button"
            disabled={submitting}
            onPress={dismissConfirmation}
            style={styles.cancelButton}
          >
            <Text style={styles.cancelText}>Batal</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={submitting}
            onPress={() => void confirmTransition()}
            style={[
              confirmStatus === 'close' ? styles.dangerButton : styles.primaryButton,
              submitting && styles.disabledButton,
            ]}
          >
            {submitting ? (
              <ActivityIndicator
                color={confirmStatus === 'close' ? BrandColors.ink : BrandColors.paper}
              />
            ) : (
              <Text
                style={
                  confirmStatus === 'close' ? styles.dangerButtonText : styles.primaryButtonText
                }
              >
                {confirmStatus === 'open' ? 'Buka sesi' : 'Tutup sesi'}
              </Text>
            )}
          </Pressable>
        </View>
      </BottomSheetModal>
    </View>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={BrandColors.ink} />
      <Text style={styles.description}>{label}</Text>
    </View>
  );
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <View style={styles.innerEmpty}>
      <Text accessibilityRole="alert" style={styles.cardTitle}>
        Data belum dapat ditampilkan
      </Text>
      <Text style={styles.description}>{message}</Text>
      <AuthButton title="Coba lagi" onPress={retry} />
    </View>
  );
}

function SessionRecap({
  session,
  roster,
  attendance,
  permits,
}: {
  session: AcademicSession;
  roster: Enrollment[];
  attendance: AttendanceRecord[];
  permits: Permit[];
}) {
  const livePermits = permits.filter(({ status }) => status !== 'rejected');
  const people = new Map(
    [...roster, ...livePermits, ...attendance].map((person) => [person.studentUid, person]),
  );
  const attendanceByStudent = new Map(attendance.map((record) => [record.studentUid, record]));
  const permitByStudent = new Map(livePermits.map((record) => [record.studentUid, record]));
  const number = new Intl.NumberFormat('id-ID');
  const rows = [...people.values()].sort((a, b) =>
    a.studentNameSnapshot.localeCompare(b.studentNameSnapshot, 'id'),
  );
  if (!rows.length)
    return <Text style={styles.emptyHint}>Belum ada data praktikan untuk sesi ini.</Text>;
  return (
    <>
      {session.presentCount !== undefined &&
      session.lateCount !== undefined &&
      session.excusedCount !== undefined ? (
        <Text style={styles.description}>
          Saat ditutup · {session.presentCount - session.lateCount} tepat waktu ·{' '}
          {session.lateCount} terlambat · {session.excusedCount} izin
        </Text>
      ) : null}
      {rows.map((person) => {
        const record = attendanceByStudent.get(person.studentUid);
        const permit = permitByStudent.get(person.studentUid);
        const status = record
          ? record.attendanceStatus === 'late'
            ? 'Terlambat' +
              (record.fineAmount !== undefined ? ' · Rp' + number.format(record.fineAmount) : '')
            : record.attendanceStatus === 'on_time'
              ? 'Tepat Waktu'
              : 'Hadir'
          : permit?.status === 'approved'
            ? 'Izin Disetujui'
            : permit?.status === 'pending'
              ? 'Izin Menunggu'
              : 'Belum Hadir';
        return (
          <View key={person.studentUid} style={[styles.attendanceRow, styles.rowDivider]}>
            <View style={styles.studentInfo}>
              <Text style={styles.studentName}>{person.studentNameSnapshot}</Text>
              <Text style={styles.description}>NIM {person.nimSnapshot}</Text>
            </View>
            <Text style={styles.attendanceTime}>{status}</Text>
          </View>
        );
      })}
      {livePermits.some(({ status }) => status === 'pending') ? (
        <AuthButton
          title="Buka tab Izin"
          variant="outline"
          onPress={() => router.push('/asisten/izin')}
        />
      ) : null}
    </>
  );
}
