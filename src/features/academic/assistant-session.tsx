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
  useAssistantClasses,
  useAssistantSession,
  useClassRoster,
  useSessionAttendance,
  useSessionReviewSummary,
} from '@/features/academic/useAcademic';
import type { AcademicSession, AttendanceRecord, Enrollment } from '@/features/academic/types';

import { useLive, type Permit } from '@/features/participation/data';
import { SessionScheduleForm } from './session-schedule-form';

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
  const classroom = useAssistantClasses().value.find((item) => item.id === classId);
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
  const monitoredClass = !showReviews ? (session?.classId ?? null) : null;
  const roster = useClassRoster(user?.uid, monitoredClass);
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
  const [openingConfirmation, setOpeningConfirmation] = useState<string | null>(null);
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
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

  async function prepareOpening() {
    if (!session || !classId || transitionLock.current) return;
    transitionLock.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      const current = await mutate<{ openingConfirmation?: string; status?: string }>(
        'openSession',
        {
          classId,
          sessionId: session.id,
          previewOpening: true,
        },
      );
      if (current.status === 'open') return;
      setOpeningConfirmation(current.openingConfirmation ?? null);
      setConfirmation({ action: 'open', sessionId: session.id });
    } catch (error) {
      setActionError(mutationError(error));
    } finally {
      transitionLock.current = false;
      setSubmitting(false);
    }
  }

  async function confirmTransition() {
    if (!session || !classId || !confirmStatus || transitionLock.current) return;
    transitionLock.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      const result = await mutate<{ openingConfirmation?: string }>(
        confirmStatus === 'open' ? 'openSession' : 'closeSession',
        {
          classId,
          sessionId: session.id,
          openingConfirmation,
        },
      );
      if (result.openingConfirmation) {
        setOpeningConfirmation(result.openingConfirmation);
        return;
      }
      dismissConfirmation();
      setOpeningConfirmation(null);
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
                    onPress={() => void prepareOpening()}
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
                        : 'Praktikan yang hadir bisa mengirim ulasan setelah sesi ditutup.'}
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
              )}
            </>
          )}
        </View>
      </ScrollView>

      {classroom && session?.status === 'scheduled' && editingSessionId === session.id ? (
        <SessionScheduleForm
          classInfo={classroom}
          session={session}
          onClose={() => setEditingSessionId(null)}
          dialog={{ title: 'Edit Jadwal Sesi', subtitle: session.module }}
        />
      ) : null}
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
          {confirmStatus === 'open' && openingConfirmation
            ? 'Batas toleransi sesi sudah lewat. Praktikan yang presensi sekarang akan tercatat terlambat.'
            : confirmStatus === 'open'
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
            onPress={() => {
              dismissConfirmation();
              if (openingConfirmation && session) setEditingSessionId(session.id);
            }}
            style={styles.cancelButton}
          >
            <Text style={styles.cancelText}>
              {openingConfirmation ? 'Edit Jadwal Sesi' : 'Batal'}
            </Text>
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
                {confirmStatus === 'open'
                  ? openingConfirmation
                    ? 'Tetap Buka Sesi'
                    : 'Buka sesi'
                  : 'Tutup sesi'}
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
