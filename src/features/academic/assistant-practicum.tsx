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
  CornerDotAccent,
  DarkContourOverlay,
  DarkGradientOverlay,
  ScreenBackdrop,
} from '@/components/labsync-brand';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { useAuth } from '@/hooks/useAuth';
import { mutationError, mutate } from '@/lib/mutations';
import { formatSessionRange } from '@/features/academic/time';
import type { AcademicClass, AcademicSession } from '@/features/academic/types';
import {
  useAssistantClasses,
  useClassRoster,
  useClassSessions,
} from '@/features/academic/useAcademic';

import { SessionScheduleForm } from './session-schedule-form';
import { styles } from './assistant-practicum.styles';

const ARROW_BACK_LIGHT = require('../../../assets/images/arrow-back-light.svg');

type Dialog =
  | { kind: 'session'; classInfo: AcademicClass; item?: AcademicSession }
  | {
      kind: 'confirm';
      classId: string;
      title: string;
      message: string;
      label: string;
      destructive: boolean;
      onConfirm: () => Promise<void>;
    };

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

export default function AssistantPracticumRoute() {
  return <AssistantPracticumScreen classDetail={false} />;
}

export function AssistantClassRoute() {
  return <AssistantPracticumScreen classDetail />;
}

function AssistantPracticumScreen({ classDetail }: { classDetail: boolean }) {
  const insets = useSafeAreaInsets();
  const { user, role } = useAuth();
  const uid = user?.uid;
  const { classId } = useLocalSearchParams<{ classId?: string }>();
  const [classTab, setClassTab] = useState<'Peserta' | 'Sesi'>('Peserta');
  const classesState = useAssistantClasses();
  const classes = classesState.value;
  const selectedClass = classDetail ? (classes.find((item) => item.id === classId) ?? null) : null;
  const rosterState = useClassRoster(uid, selectedClass?.id ?? null);
  const sessionsState = useClassSessions(selectedClass);
  const [pendingDialog, setDialog] = useState<Dialog | null>(null);
  const dialogClassId =
    pendingDialog?.kind === 'session' ? pendingDialog.classInfo.id : pendingDialog?.classId;
  const dialog = selectedClass && selectedClass.id === dialogClassId ? pendingDialog : null;
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirmLock = useRef(false);

  function openClass(targetClassId: string) {
    router.push({ pathname: '/asisten/kelas', params: { classId: targetClassId } });
  }

  function openSession({ classId: targetClassId, id }: AcademicSession, section?: 'ulasan') {
    router.push({
      pathname: '/asisten/sesi',
      params: { classId: targetClassId, sessionId: id, section },
    });
  }

  function openSessionForm(classInfo: AcademicClass, item?: AcademicSession) {
    setDialog({ kind: 'session', classInfo, item });
  }

  function askForConfirmation(
    targetClassId: string,
    title: string,
    message: string,
    label: string,
    onConfirm: () => Promise<void>,
    destructive = true,
  ) {
    setDialogError(null);
    setDialog({
      kind: 'confirm',
      classId: targetClassId,
      title,
      message,
      label,
      onConfirm,
      destructive,
    });
  }

  function requestCancelSession(item: AcademicSession) {
    askForConfirmation(
      item.classId,
      'Batalkan sesi?',
      `${item.module} pada ${formatSessionRange(item)} akan ditandai dibatalkan.`,
      'Batalkan sesi',
      async () => {
        await mutate('cancelSession', { classId: item.classId, sessionId: item.id });
      },
    );
  }

  async function confirmDialog() {
    if (!dialog || dialog.kind !== 'confirm' || confirmLock.current) return;
    confirmLock.current = true;
    setBusy(true);
    setDialogError(null);
    try {
      await dialog.onConfirm();
      setDialog(null);
    } catch (error) {
      setDialogError(mutationError(error));
    } finally {
      confirmLock.current = false;
      setBusy(false);
    }
  }

  if (role !== 'asisten') {
    return (
      <View style={styles.center}>
        <Text style={styles.cardTitle}>Halaman ini khusus Asprak.</Text>
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      {classDetail ? <StatusBar style="light" /> : null}
      <ScreenBackdrop variant="topo" />
      <ScrollView
        key={classDetail ? classTab : 'classes'}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={
          classDetail
            ? [styles.detailScrollContent, { paddingBottom: insets.bottom + 32 }]
            : [styles.content, { paddingTop: 8, paddingBottom: insets.bottom + 106 }]
        }
        keyboardShouldPersistTaps="handled"
      >
        {classDetail ? (
          <View style={[styles.darkBand, { paddingTop: insets.top + 12 }]}>
            <DarkGradientOverlay />
            <DarkContourOverlay />
            <View style={styles.darkBandTop}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kembali ke daftar kelas"
                style={({ pressed }) => [styles.backCircle, pressed && styles.pressed]}
                onPress={() => {
                  if (router.canGoBack()) router.back();
                  else router.replace('/asisten/praktikum');
                }}
              >
                <Image
                  source={ARROW_BACK_LIGHT}
                  contentFit="contain"
                  accessible={false}
                  style={styles.backIcon}
                />
              </Pressable>
            </View>
            {selectedClass ? (
              <View style={styles.darkHeaderRow}>
                <View style={styles.darkInfo}>
                  <Text accessibilityRole="header" style={styles.darkTitle}>
                    {selectedClass.name}
                  </Text>
                  <Text style={styles.darkSub}>
                    {selectedClass.unfinishedSessionCount} sesi belum selesai
                  </Text>
                </View>
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={classDetail ? styles.detailBody : styles.section}>
          {!classDetail ? (
            <View style={styles.section}>
              {classesState.loading ? (
                <Loading label="Memuat kelas..." />
              ) : classesState.error ? (
                <LoadError message={classesState.error} retry={classesState.retry} />
              ) : classes.length === 0 ? (
                <EmptyCard
                  title="Belum ada kelas praktikum"
                  body="Kelas akan muncul setelah Aslab menugaskanmu."
                />
              ) : (
                classes.map((item, idx) => {
                  const isActive = item.status === 'active';
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={'Buka kelas ' + item.name}
                      onPress={() => openClass(item.id)}
                      style={({ pressed }) => [
                        styles.resourceCard,
                        isActive && styles.resourceCardActive,
                        pressed && styles.pressed,
                      ]}
                    >
                      {isActive && idx === 0 ? <CornerDotAccent /> : null}
                      <View style={styles.resourceTop}>
                        <View style={styles.indexBadge}>
                          <Text style={styles.indexEyebrow}>
                            {String(idx + 1).padStart(2, '0')}
                          </Text>
                        </View>
                        <StatusPill
                          label={isActive ? 'Aktif' : 'Diarsipkan'}
                          archived={!isActive}
                        />
                      </View>
                      <Text style={styles.cardTitle}>{item.name}</Text>
                      <Text style={styles.description}>
                        {item.unfinishedSessionCount} sesi belum selesai
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          ) : null}

          {classDetail &&
            !selectedClass &&
            (classesState.loading ? (
              <Loading label="Memuat kelas..." />
            ) : classesState.error ? (
              <LoadError message={classesState.error} retry={classesState.retry} />
            ) : (
              <EmptyCard title="Kelas tidak ditemukan" />
            ))}

          {selectedClass ? (
            <>
              <View accessibilityRole="tablist" style={styles.classTabs}>
                {(['Peserta', 'Sesi'] as const).map((tab) => {
                  const count =
                    tab === 'Peserta'
                      ? !rosterState.loading
                        ? rosterState.value.length
                        : null
                      : !sessionsState.loading
                        ? sessionsState.value.length
                        : null;
                  return (
                    <Pressable
                      key={tab}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: classTab === tab }}
                      onPress={() => setClassTab(tab)}
                      style={[styles.classTab, classTab === tab && styles.classTabSelected]}
                    >
                      <Text
                        style={[
                          styles.classTabText,
                          classTab === tab && styles.classTabTextSelected,
                        ]}
                      >
                        {count !== null ? `${tab} (${count})` : tab}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {classTab === 'Peserta' ? (
                <View style={styles.section}>
                  {rosterState.loading ? (
                    <Loading label="Memuat peserta..." />
                  ) : rosterState.error ? (
                    <LoadError message={rosterState.error} retry={rosterState.retry} />
                  ) : rosterState.value.length === 0 ? (
                    <EmptyCard title="Belum ada peserta" />
                  ) : (
                    <View style={styles.rosterCard}>
                      {rosterState.value.map((student, idx) => (
                        <View
                          key={student.id}
                          style={[styles.rosterRow, idx > 0 && styles.rosterDivider]}
                        >
                          <View style={styles.rosterLeft}>
                            <Text style={styles.rowNumber}>{String(idx + 1).padStart(2, '0')}</Text>
                            <View style={styles.rosterIdentity}>
                              <Text style={styles.studentName}>{student.studentNameSnapshot}</Text>
                              <Text style={styles.description}>NIM {student.nimSnapshot}</Text>
                            </View>
                          </View>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              ) : (
                <View style={styles.section}>
                  {selectedClass.status === 'active' ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => openSessionForm(selectedClass)}
                      style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
                    >
                      <Text style={styles.primaryButtonText}>+ Sesi baru</Text>
                    </Pressable>
                  ) : null}
                  {sessionsState.loading ? (
                    <Loading label="Memuat sesi..." />
                  ) : sessionsState.error ? (
                    <LoadError message={sessionsState.error} retry={sessionsState.retry} />
                  ) : sessionsState.value.length === 0 ? (
                    <EmptyCard title="Belum ada sesi" />
                  ) : (
                    sessionsState.value.map((session) => {
                      const badge = SessionStatusStyles[session.status];
                      const isOpen = session.status === 'open';
                      const dateLabel = formatStartDate(session);
                      const timeLabel = `${session.startTime} – ${session.endTime}`;
                      return (
                        <View key={session.id} style={styles.sessionCard}>
                          <View style={styles.resourceTop}>
                            <Text style={styles.cardTitle}>{session.module}</Text>
                            <View
                              style={[
                                styles.statusPill,
                                { backgroundColor: badge.bg, borderColor: badge.border },
                              ]}
                            >
                              <Text style={[styles.statusPillText, { color: badge.text }]}>
                                {isOpen ? `● ${badge.label}` : badge.label}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.metaList}>
                            <View style={styles.metaIconRow}>
                              <SymbolView
                                name={{
                                  ios: 'calendar',
                                  android: 'calendar_today',
                                  web: 'calendar_today',
                                }}
                                size={13}
                                tintColor={BrandColors.muted}
                              />
                              <Text style={styles.description}>{dateLabel}</Text>
                            </View>
                            <View style={styles.metaIconRow}>
                              <SymbolView
                                name={{ ios: 'clock', android: 'schedule', web: 'schedule' }}
                                size={13}
                                tintColor={BrandColors.muted}
                              />
                              <Text style={styles.description}>{timeLabel}</Text>
                            </View>
                            <View style={styles.metaIconRow}>
                              <SymbolView
                                name={{ ios: 'mappin.and.ellipse', android: 'place', web: 'place' }}
                                size={13}
                                tintColor={BrandColors.muted}
                              />
                              <Text style={styles.description}>Ruang {session.room}</Text>
                            </View>
                          </View>
                          <View style={styles.resourceActions}>
                            <SmallButton
                              label="Rekap & detail"
                              onPress={() => openSession(session)}
                            />
                            {session.status === 'scheduled' ? (
                              <>
                                <SmallButton
                                  label="Ubah jadwal"
                                  onPress={() => openSessionForm(selectedClass, session)}
                                />
                                <SmallButton
                                  label="Batalkan"
                                  danger
                                  icon="alert"
                                  onPress={() => requestCancelSession(session)}
                                />
                              </>
                            ) : null}
                          </View>
                        </View>
                      );
                    })
                  )}
                </View>
              )}
            </>
          ) : null}
        </View>
      </ScrollView>

      {dialog?.kind === 'session' ? (
        <SessionScheduleForm
          classInfo={dialog.classInfo}
          session={dialog.item}
          onClose={() => setDialog(null)}
          dialog={{
            title: dialog.item ? 'Ubah sesi' : 'Buat sesi baru',
            subtitle: dialog.classInfo.name,
          }}
        />
      ) : null}
      <BottomSheetModal
        visible={dialog?.kind === 'confirm'}
        title={dialog?.kind === 'confirm' ? dialog.title : ''}
        danger={dialog?.kind === 'confirm' && dialog.destructive}
        onClose={() => {
          if (!busy) setDialog(null);
        }}
      >
        {dialog?.kind === 'confirm' ? (
          <>
            <Text style={styles.description}>{dialog.message}</Text>
            {dialogError ? (
              <Text accessibilityRole="alert" style={styles.errorText}>
                {dialogError}
              </Text>
            ) : null}
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => setDialog(null)}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelButtonText}>Batal</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => void confirmDialog()}
                style={[
                  dialog.destructive ? styles.dangerButton : styles.modalConfirmPrimary,
                  busy && styles.buttonDisabled,
                ]}
              >
                {busy ? (
                  <ActivityIndicator
                    color={dialog.destructive ? BrandColors.ink : BrandColors.paper}
                  />
                ) : (
                  <Text
                    style={dialog.destructive ? styles.dangerButtonText : styles.primaryButtonText}
                  >
                    {dialog.label}
                  </Text>
                )}
              </Pressable>
            </View>
          </>
        ) : null}
      </BottomSheetModal>
    </View>
  );
}

function StatusPill({ label, archived }: { label: string; archived: boolean }) {
  return (
    <View
      style={[
        styles.statusPill,
        {
          backgroundColor: archived ? BrandColors.soft : BrandColors.ink,
          borderColor: archived ? BrandColors.line : BrandColors.ink,
        },
      ]}
    >
      <Text
        style={[styles.statusPillText, { color: archived ? BrandColors.muted : BrandColors.paper }]}
      >
        {label}
      </Text>
    </View>
  );
}

function SmallButton({
  label,
  onPress,
  danger = false,
  icon,
  flex = false,
}: {
  label: string;
  onPress: () => void;
  danger?: boolean;
  icon?: 'trash' | 'alert';
  flex?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.smallButton,
        flex && styles.smallButtonFlex,
        danger && styles.smallButtonDanger,
        pressed && styles.pressed,
      ]}
    >
      {icon === 'trash' ? (
        <SymbolView
          name={{ ios: 'trash', android: 'delete_outline', web: 'delete_outline' }}
          size={13}
          tintColor={BrandColors.danger}
        />
      ) : icon === 'alert' ? (
        <SymbolView
          name={{
            ios: 'exclamationmark.triangle',
            android: 'warning_amber',
            web: 'warning_amber',
          }}
          size={13}
          tintColor={BrandColors.danger}
        />
      ) : null}
      <Text style={styles.smallButtonText}>{label}</Text>
    </Pressable>
  );
}

function EmptyCard({ title, body }: { title: string; body?: string }) {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.cardTitle}>{title}</Text>
      {body ? <Text style={styles.description}>{body}</Text> : null}
    </View>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <View style={styles.loadingRow}>
      <ActivityIndicator color={BrandColors.ink} />
      <Text style={styles.description}>{label}</Text>
    </View>
  );
}

function LoadError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <View style={styles.emptyCard}>
      <Text accessibilityRole="alert" style={styles.cardTitle}>
        Data belum dapat ditampilkan
      </Text>
      <Text style={styles.description}>{message}</Text>
      <AuthButton title="Coba lagi" onPress={retry} />
    </View>
  );
}
