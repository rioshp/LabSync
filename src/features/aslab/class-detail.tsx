import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AuthButton, AuthError } from '@/components/auth-screen';
import { ScreenBackdrop } from '@/components/labsync-brand';
import { BrandColors, SessionStatusStyles } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { useLive, type Session } from '@/features/participation/data';
import { Card, Confirm, Feedback, styles } from '@/features/participation/ui';
import type { ManagedClass } from '@/lib/classes';
import { mutate, mutationError } from '@/lib/mutations';
import {
  lookupStudent,
  lookupStudentByName,
  transferStudent,
  type StudentCandidate,
} from '@/lib/roster';
import { assignAsprak, lookupStaff, removeAsprak, transferAsprak, type Staff } from '@/lib/staff';
import { sortByName, useManagement } from './management-data';
import { OptionPicker, useManagementAction } from './management-ui';

type RosterRecord = {
  id: string;
  studentUid: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
};
type Confirmation = { title: string; message: string; execute: () => Promise<unknown> };
type Tab = 'Praktikan' | 'Asprak' | 'Sesi';
const tabs: Tab[] = ['Praktikan', 'Asprak', 'Sesi'];

export default function AslabClassDetail() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const insets = useSafeAreaInsets();
  const { uid, classes, retry } = useManagement({ classes: true });
  const classroom = classes.data?.find((item) => item.id === id && item.aslabUid === uid);
  return (
    <View style={local.root}>
      <StatusBar style="light" />
      <ScreenBackdrop variant="blobs" />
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
              style={({ pressed }) => [local.backBtn, pressed && styles.pressed]}
            >
              <SymbolView
                name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' } as never}
                tintColor={BrandColors.paper}
                size={18}
              />
            </Pressable>
            {classroom ? (
              <Text style={local.statusPill}>
                {classroom.status === 'active' ? 'Aktif' : 'Diarsipkan'}
              </Text>
            ) : null}
          </View>
          <Text style={local.bandEyebrow}>
            {classroom
              ? `${classroom.courseName.toUpperCase()} · ${classroom.labName.toUpperCase()} · ${classroom.timeZone.toUpperCase()}`
              : 'KELAS PRAKTIKUM'}
          </Text>
          <Text style={local.bandTitle}>{classroom?.name ?? 'Detail kelas'}</Text>
          {classroom ? (
            <Text style={local.bandSub}>
              {classroom.activeStudentCount ?? 0} praktikan · {(classroom.asprakUids ?? []).length}
              /2 Asprak ditugaskan
            </Text>
          ) : null}
        </View>

        <View style={local.body}>
          <Feedback {...classes} retry={retry} />
          {!classes.loading && !classes.error ? (
            classroom ? (
              <Detail
                key={classroom.id}
                uid={uid}
                classroom={classroom}
                classes={classes.data ?? []}
              />
            ) : (
              <Card title="Kelas tidak dapat diakses." />
            )
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

function Detail({
  uid,
  classroom,
  classes,
}: {
  uid: string;
  classroom: ManagedClass;
  classes: ManagedClass[];
}) {
  const [tab, setTab] = useState<Tab>('Praktikan');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [feedback, setFeedback] = useState('');
  const [ownerPanel, setOwnerPanel] = useState(false);
  const action = useManagementAction();
  const writable = classroom.status === 'active';
  const targets = sortByName(
    classes.filter((item) => item.status === 'active' && item.id !== classroom.id),
  ).map(({ id, name, courseName }) => ({ id, label: `${courseName} — ${name}` }));

  async function confirm() {
    if (!confirmation) return;
    const done = await action.run(confirmation.execute);
    if (done) setConfirmation(null);
  }

  return (
    <>
      <View accessibilityRole="tablist" style={local.segTrack}>
        {tabs.map((item) => {
          const active = tab === item;
          const label =
            item === 'Asprak'
              ? `Asprak (${(classroom.asprakUids ?? []).length}/2)`
              : item === 'Praktikan'
                ? `Praktikan (${classroom.activeStudentCount ?? 0})`
                : 'Sesi';
          return (
            <Pressable
              key={item}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setTab(item)}
              style={({ pressed }) => [
                local.segItem,
                active && local.segItemActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[local.segText, active && local.segTextActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      {writable ? (
        <View style={local.inlineActionRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({ pathname: '/aslab/class-form', params: { id: classroom.id } })
            }
            style={({ pressed }) => [local.compactBtn, pressed && styles.pressed]}
          >
            <Text style={local.compactBtnText}>Ubah kelas</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setOwnerPanel(true)}
            style={({ pressed }) => [local.compactBtn, pressed && styles.pressed]}
          >
            <Text style={local.compactBtnText}>Alih kelola (CLI)</Text>
          </Pressable>
        </View>
      ) : null}

      {feedback ? (
        <Card>
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            {feedback}
          </Text>
        </Card>
      ) : null}
      {tab === 'Praktikan' ? (
        <Students
          uid={uid}
          classroom={classroom}
          targets={targets}
          ask={setConfirmation}
          notify={setFeedback}
        />
      ) : tab === 'Asprak' ? (
        <Assistants
          uid={uid}
          classroom={classroom}
          targets={targets}
          ask={setConfirmation}
          notify={setFeedback}
        />
      ) : (
        <Sessions uid={uid} classroom={classroom} />
      )}
      {ownerPanel ? (
        <ClassOwner uid={uid} classId={classroom.id} onClose={() => setOwnerPanel(false)} />
      ) : null}
      {confirmation ? (
        <Confirm
          title={confirmation.title}
          subtitle={confirmation.message}
          onCancel={() => {
            if (!action.busy) setConfirmation(null);
          }}
        >
          <AuthError message={action.error} />
          <AuthButton title="Konfirmasi" busy={action.busy} onPress={() => void confirm()} />
        </Confirm>
      ) : null}
    </>
  );
}

type Targets = { id: string; label: string }[];
type RosterProps = {
  classroom: ManagedClass;
  targets: Targets;
  ask: (confirmation: Confirmation) => void;
  notify: (message: string) => void;
};

function Students({ uid, classroom, targets, ask, notify }: RosterProps & { uid: string }) {
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'nim' | 'name'>('nim');
  const [value, setValue] = useState('');
  const [people, setPeople] = useState<StudentCandidate[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const action = useManagementAction();
  const roster = useLive<RosterRecord[]>(
    uid,
    {
      kind: 'list',
      path: 'enrollments',
      filters: [
        { field: 'aslabUid', value: uid },
        { field: 'classId', value: classroom.id },
        { field: 'status', value: 'active' },
      ],
    },
    attempt,
  );
  const writable = classroom.status === 'active' && !roster.offline;
  const selected = (roster.data ?? []).filter((person) => chosen.includes(person.studentUid));

  function toggle(id: string) {
    setChosen((previous) =>
      previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id],
    );
  }

  function search() {
    void action.run(async () => {
      setPeople(null);
      if (mode === 'name') {
        setPeople(await lookupStudentByName(value));
      } else {
        const candidate = await lookupStudent({ nim: value });
        setPeople(
          candidate.studentUid && typeof candidate.displayName === 'string' && candidate.nim
            ? [
                {
                  studentUid: candidate.studentUid,
                  displayName: candidate.displayName,
                  nim: candidate.nim,
                },
              ]
            : [],
        );
      }
    });
  }

  return (
    <>
      {writable ? (
        <Card>
          <View style={local.cardHeadRow}>
            <Text style={styles.heading}>Tambah praktikan</Text>
            <Pressable
              accessibilityRole="button"
              disabled={action.busy}
              onPress={() => {
                setMode(mode === 'nim' ? 'name' : 'nim');
                setValue('');
                setPeople(null);
              }}
              style={({ pressed }) => [local.modePill, pressed && styles.pressed]}
            >
              <Text style={local.modePillText}>
                {mode === 'nim' ? 'Mode: NIM' : 'Mode: Nama'}
              </Text>
            </Pressable>
          </View>
          <View style={local.searchRow}>
            <TextInput
              value={value}
              onChangeText={(text) => {
                setValue(text);
                setPeople(null);
              }}
              placeholder={mode === 'nim' ? 'Masukkan NIM...' : 'Masukkan nama lengkap...'}
              placeholderTextColor={BrandColors.muted}
              editable={!action.busy}
              style={local.searchInput}
            />
            <Pressable
              accessibilityRole="button"
              disabled={action.busy || !value.trim()}
              onPress={search}
              style={({ pressed }) => [
                local.searchBtn,
                (action.busy || !value.trim()) && local.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={local.searchBtnText}>{action.busy ? '...' : 'Cari'}</Text>
            </Pressable>
          </View>
          <AuthError message={action.error} />
          {people?.length === 0 ? (
            <Text style={styles.muted}>Praktikan aktif tidak ditemukan.</Text>
          ) : null}
          {people?.map((person) => {
            const enrolled = roster.data?.some((item) => item.studentUid === person.studentUid);
            return (
              <View key={person.studentUid} style={{ gap: 6 }}>
                <Text style={styles.text}>
                  {person.displayName} · {person.nim}
                </Text>
                <AuthButton
                  title={enrolled ? 'Sudah aktif' : 'Tambahkan'}
                  variant="outline"
                  disabled={enrolled}
                  onPress={() =>
                    ask({
                      title: 'Tambah praktikan?',
                      message: person.displayName,
                      execute: async () => {
                        await mutate('addStudent', {
                          classId: classroom.id,
                          studentUid: person.studentUid,
                        });
                        notify(`${person.displayName} terdaftar.`);
                        setPeople(null);
                      },
                    })
                  }
                />
              </View>
            );
          })}
        </Card>
      ) : null}
      <Card title="Praktikan aktif">
        <Feedback {...roster} retry={() => setAttempt((previous) => previous + 1)} />
        {roster.data?.length === 0 ? (
          <Text style={styles.muted}>Belum ada praktikan aktif.</Text>
        ) : null}
        {[...(roster.data ?? [])]
          .sort((a, b) => a.studentNameSnapshot.localeCompare(b.studentNameSnapshot))
          .map((person, idx) => {
            const isChosen = chosen.includes(person.studentUid);
            return (
              <View key={person.id} style={local.memberRow}>
                <Text style={local.memberIdx}>{String(idx + 1).padStart(2, '0')}</Text>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={local.memberName}>{person.studentNameSnapshot}</Text>
                  <Text style={styles.muted}>{person.nimSnapshot}</Text>
                </View>
                {writable ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => toggle(person.studentUid)}
                    style={({ pressed }) => [
                      local.movePill,
                      isChosen && local.movePillActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[local.movePillText, isChosen && local.movePillTextActive]}>
                      {isChosen ? 'Dipilih' : 'Pindah'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
      </Card>
      {writable && selected.length ? (
        <Card title={`Pindahkan ${selected.length} praktikan`}>
          <OptionPicker
            label="Pilih kelas tujuan"
            choices={targets}
            selected={target}
            onSelect={setTarget}
          />
          <AuthButton
            title="Pindahkan"
            disabled={!targets.some((item) => item.id === target)}
            onPress={() =>
              ask({
                title: 'Pindahkan praktikan?',
                message: `${selected.length} praktikan ke ${targets.find((item) => item.id === target)?.label}.`,
                execute: async () => {
                  const messages: string[] = [];
                  const failed: string[] = [];
                  for (const person of selected) {
                    try {
                      await transferStudent(classroom.id, target, person.studentUid);
                    } catch (error) {
                      failed.push(person.studentUid);
                      messages.push(`${person.studentNameSnapshot}: ${mutationError(error)}`);
                    }
                  }
                  setChosen(failed);
                  notify(
                    [
                      `${selected.length - failed.length} pindah · ${failed.length} gagal.`,
                      ...messages,
                    ].join('\n'),
                  );
                },
              })
            }
          />
        </Card>
      ) : null}
    </>
  );
}

function AssignedAsprak({
  index,
  owner,
  staffUid,
  onMove,
  onRemove,
}: {
  index: number;
  owner: string;
  staffUid: string;
  onMove?: () => void;
  onRemove?: (displayName: string) => void;
}) {
  const profile = useLive<Pick<Staff, 'displayName' | 'email'>>(owner, {
    kind: 'doc',
    path: `users/${staffUid}`,
  });
  const displayName = profile.data?.displayName ?? staffUid;
  return (
    <View style={local.memberRow}>
      <Text style={local.memberIdx}>{String(index + 1).padStart(2, '0')}</Text>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={local.memberName}>{displayName}</Text>
        {profile.data?.email ? <Text style={styles.muted}>{profile.data.email}</Text> : null}
      </View>
      {onMove || onRemove ? (
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {onMove ? (
            <Pressable
              accessibilityRole="button"
              onPress={onMove}
              style={({ pressed }) => [local.movePill, pressed && styles.pressed]}
            >
              <Text style={local.movePillText}>Pindah</Text>
            </Pressable>
          ) : null}
          {onRemove ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => onRemove(displayName)}
              style={({ pressed }) => [local.movePill, pressed && styles.pressed]}
            >
              <Text style={[local.movePillText, { color: BrandColors.danger }]}>Cabut</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Assistants({ uid, classroom, targets, ask, notify }: RosterProps & { uid: string }) {
  const [email, setEmail] = useState('');
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [moving, setMoving] = useState('');
  const [target, setTarget] = useState('');
  const action = useManagementAction();
  const assigned = classroom.asprakUids ?? [];
  const writable = classroom.status === 'active';

  function search(address?: string) {
    void action.run(async () => setStaff(await lookupStaff('asisten', address)));
  }

  return (
    <>
      <Card>
        <View style={local.cardHeadRow}>
          <Text style={styles.heading}>Asprak ditugaskan</Text>
          <Text style={local.quotaPill}>
            {assigned.length >= 2 ? 'Kuota 2/2 Penuh' : `${assigned.length}/2 Slot`}
          </Text>
        </View>
        {assigned.map((staffUid, idx) => (
          <AssignedAsprak
            key={staffUid}
            index={idx}
            owner={uid}
            staffUid={staffUid}
            onMove={
              writable
                ? () => {
                    setMoving(staffUid);
                    setTarget('');
                  }
                : undefined
            }
            onRemove={
              writable
                ? (displayName) =>
                    ask({
                      title: 'Cabut penugasan Asprak?',
                      message: `${displayName} tidak lagi dapat mengelola sesi atau izin pada kelas ini.`,
                      execute: async () => {
                        await removeAsprak(classroom.id, staffUid);
                        if (moving === staffUid) setMoving('');
                        notify(`${displayName} dicabut dari kelas.`);
                      },
                    })
                : undefined
            }
          />
        ))}
        {assigned.length === 0 ? (
          <Text style={styles.muted}>Belum ada Asprak yang ditugaskan.</Text>
        ) : null}
      </Card>
      {writable ? (
        <Card>
          <View style={local.cardHeadRow}>
            <Text style={styles.heading}>Tugaskan Asprak</Text>
            <Pressable
              accessibilityRole="button"
              disabled={action.busy}
              onPress={() => search()}
              style={({ pressed }) => [local.modePill, pressed && styles.pressed]}
            >
              <Text style={local.modePillText}>Lihat semua</Text>
            </Pressable>
          </View>
          {assigned.length >= 2 ? (
            <Text style={styles.muted}>Kuota dua Asprak sudah terisi.</Text>
          ) : null}
          <View style={local.searchRow}>
            <TextInput
              value={email}
              onChangeText={setEmail}
              placeholder="Email Asprak..."
              placeholderTextColor={BrandColors.muted}
              autoCapitalize="none"
              editable={!action.busy}
              style={local.searchInput}
            />
            <Pressable
              accessibilityRole="button"
              disabled={action.busy || !email.trim()}
              onPress={() => search(email)}
              style={({ pressed }) => [
                local.searchBtn,
                (action.busy || !email.trim()) && local.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Text style={local.searchBtnText}>{action.busy ? '...' : 'Cari'}</Text>
            </Pressable>
          </View>
          <AuthError message={action.error} />
          {staff?.length === 0 ? (
            <Text style={styles.muted}>Asprak aktif tidak ditemukan.</Text>
          ) : null}
          {staff?.map((person) => (
            <View key={person.uid} style={{ gap: 6 }}>
              <Text style={styles.text}>
                {person.displayName}
                {person.email ? ' · ' + person.email : ''}
              </Text>
              <AuthButton
                title={assigned.includes(person.uid) ? 'Sudah ditugaskan' : 'Tugaskan'}
                variant="outline"
                disabled={assigned.length >= 2 || assigned.includes(person.uid)}
                onPress={() =>
                  ask({
                    title: 'Tugaskan Asprak?',
                    message: person.displayName,
                    execute: async () => {
                      await assignAsprak(classroom.id, [person.uid]);
                      notify(`${person.displayName} ditugaskan.`);
                    },
                  })
                }
              />
            </View>
          ))}
        </Card>
      ) : null}
      {writable && moving ? (
        <Card title="Pindahkan Asprak">
          <OptionPicker
            label="Pilih kelas tujuan"
            choices={targets}
            selected={target}
            onSelect={setTarget}
          />
          <AuthButton
            title="Pindahkan"
            disabled={!targets.some((item) => item.id === target)}
            onPress={() =>
              ask({
                title: 'Pindahkan Asprak?',
                message: targets.find((item) => item.id === target)?.label ?? '',
                execute: async () => {
                  await transferAsprak(classroom.id, target, moving);
                  setMoving('');
                  notify('Asprak berhasil dipindahkan.');
                },
              })
            }
          />
        </Card>
      ) : null}
    </>
  );
}

function Sessions({ uid, classroom }: { uid: string; classroom: ManagedClass }) {
  const [attempt, setAttempt] = useState(0);
  const sessions = useLive<(Session & { id: string })[]>(
    uid,
    {
      kind: 'list',
      path: 'sessions',
      filters: [
        { field: 'aslabUid', value: uid },
        { field: 'classId', value: classroom.id },
      ],
    },
    attempt,
  );
  return (
    <Card>
      <View style={local.cardHeadRow}>
        <Text style={styles.heading}>Sesi kelas</Text>
        <Text style={local.quotaPill}>Hanya Baca</Text>
      </View>
      <Text style={styles.muted}>Pengelolaan jadwal dan pelaksanaan sesi dilakukan oleh Asprak.</Text>
      <Feedback {...sessions} retry={() => setAttempt((previous) => previous + 1)} />
      {sessions.data?.length === 0 ? <Text style={styles.muted}>Belum ada sesi.</Text> : null}
      {[...(sessions.data ?? [])]
        .sort((a, b) => a.startsAt.toMillis() - b.startsAt.toMillis())
        .map((session, idx) => {
          const st = SessionStatusStyles[session.status];
          return (
            <Pressable
              key={session.id}
              accessibilityRole="button"
              onPress={() =>
                router.push({ pathname: '/aslab/sesi-detail', params: { sessionId: session.id } })
              }
              style={({ pressed }) => [local.memberRow, pressed && styles.pressed]}
            >
              <Text style={local.memberIdx}>{String(idx + 1).padStart(2, '0')}</Text>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={local.memberName}>{session.moduleTitle}</Text>
                <Text style={styles.muted}>
                  {formatDateTime(session.startsAt.toDate(), classroom.timeZone)}
                </Text>
                {session.status === 'closed' ? (
                  <Text style={styles.muted}>
                    {session.presentCount ?? '–'} hadir · {session.lateCount ?? '–'} terlambat ·{' '}
                    {session.excusedCount ?? '–'} izin
                  </Text>
                ) : null}
              </View>
              <Text
                style={[
                  local.sessionStatusPill,
                  { backgroundColor: st.bg, borderColor: st.border, color: st.text },
                ]}
              >
                {st.label}
              </Text>
            </Pressable>
          );
        })}
    </Card>
  );
}

function ClassOwner({
  uid,
  classId,
  onClose,
}: {
  uid: string;
  classId: string;
  onClose: () => void;
}) {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [to, setTo] = useState('');
  const [copied, setCopied] = useState(false);
  const action = useManagementAction();
  async function copy() {
    await action.run(async () => {
      const quote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
      await Clipboard.setStringAsync(
        `node functions/scripts/transfer-aslab.cjs --project "$FIREBASE_DEV_PROJECT_ID" --class ${quote(classId)} --from ${quote(uid)} --to ${quote(to)}`,
      );
      setCopied(true);
    });
  }
  return (
    <Confirm title="Alih kelola kelas (CLI Operator)" onCancel={onClose}>
      <Text style={styles.text}>
        Alih kelola kelas dijalankan oleh operator melalui terminal. Pilih Aslab tujuan lalu salin
        perintah CLI di bawah ini.
      </Text>
      <AuthButton
        title="Muat Aslab aktif"
        variant="outline"
        busy={action.busy}
        onPress={() =>
          void action.run(async () =>
            setStaff((await lookupStaff('aslab')).filter((item) => item.uid !== uid)),
          )
        }
      />
      <OptionPicker
        label="Aslab tujuan"
        selected={to}
        onSelect={(value) => {
          setTo(value);
          setCopied(false);
        }}
        choices={staff.map((item) => ({ id: item.uid, label: item.displayName }))}
      />
      <AuthError message={action.error} />
      <AuthButton
        title={copied ? 'Perintah tersalin' : 'Salin perintah pengecekan'}
        disabled={!to || action.busy}
        onPress={() => void copy()}
      />
    </Confirm>
  );
}

const local = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: BrandColors.pageBackground,
  },
  darkBand: {
    backgroundColor: BrandColors.ink,
    paddingHorizontal: 20,
    paddingBottom: 28,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusPill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.paper,
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  bandEyebrow: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: 'rgba(255,255,255,0.55)',
  },
  bandTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: BrandColors.paper,
    letterSpacing: -0.3,
  },
  bandSub: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.72)',
  },
  body: {
    paddingHorizontal: 18,
    marginTop: -14,
    gap: 14,
  },
  segTrack: {
    flexDirection: 'row',
    backgroundColor: BrandColors.paper,
    borderRadius: 999,
    padding: 4,
    borderWidth: 1,
    borderColor: BrandColors.line,
    gap: 4,
  },
  segItem: {
    flex: 1,
    minHeight: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  segItemActive: {
    backgroundColor: BrandColors.ink,
  },
  segText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.muted,
  },
  segTextActive: {
    color: BrandColors.paper,
  },
  inlineActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  compactBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  compactBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: BrandColors.line,
  },
  memberIdx: {
    fontSize: 12,
    fontWeight: '800',
    color: BrandColors.muted,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    overflow: 'hidden',
  },
  memberName: {
    fontSize: 14,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  movePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.paper,
  },
  movePillActive: {
    backgroundColor: BrandColors.ink,
    borderColor: BrandColors.ink,
  },
  movePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  movePillTextActive: {
    color: BrandColors.paper,
  },
  sessionStatusPill: {
    fontSize: 11,
    fontWeight: '700',
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  cardHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  modePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: BrandColors.soft,
  },
  modePillText: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
  },
  quotaPill: {
    fontSize: 11,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.inputBorder,
    backgroundColor: BrandColors.paper,
    paddingHorizontal: 12,
    fontSize: 14,
    color: BrandColors.ink,
  },
  searchBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 14,
    backgroundColor: BrandColors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: BrandColors.paper,
  },
  disabled: {
    opacity: 0.45,
  },
});
