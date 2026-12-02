import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { SessionStatusStyles } from '@/constants/theme';
import { formatDateTime } from '@/features/academic/time';
import { parseAcademicSession } from '@/features/academic/listeners';
import { SessionScheduleForm } from '@/features/academic/session-schedule-form';
import { useLive, type Session } from '@/features/participation/data';
import { Card, Confirm, Feedback, Page, styles } from '@/features/participation/ui';
import type { ManagedClass } from '@/lib/classes';
import { mutate, mutationError } from '@/lib/mutations';
import {
  lookupStudent,
  lookupStudentByName,
  transferStudent,
  type StudentCandidate,
} from '@/lib/roster';
import { assignAsprak, lookupStaff, transferAsprak, type Staff } from '@/lib/staff';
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
  const { uid, classes, retry } = useManagement({ classes: true });
  const classroom = classes.data?.find((item) => item.id === id && item.aslabUid === uid);
  return (
    <Page detail title={classroom?.name ?? 'Detail kelas'} subtitle={classroom?.courseName}>
      <Feedback {...classes} retry={retry} />
      {!classes.loading && !classes.error ? (
        classroom ? (
          <Detail key={classroom.id} uid={uid} classroom={classroom} classes={classes.data ?? []} />
        ) : (
          <Card title="Kelas tidak dapat diakses." />
        )
      ) : null}
    </Page>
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
      <Card title="Kelas praktikum">
        <Text style={styles.text}>
          {classroom.labName} · {classroom.timeZone}
        </Text>
        <Text style={styles.muted}>{classroom.status === 'active' ? 'Aktif' : 'Diarsipkan'}</Text>
        {writable ? (
          <>
            <AuthButton
              title="Ubah kelas"
              variant="outline"
              onPress={() =>
                router.push({ pathname: '/aslab/class-form', params: { id: classroom.id } })
              }
            />
            <AuthButton
              title="Alih kelola Aslab"
              variant="outline"
              onPress={() => setOwnerPanel(true)}
            />
          </>
        ) : null}
      </Card>
      <Card>
        <View accessibilityRole="tablist" style={{ gap: 6 }}>
          {tabs.map((item) => (
            <AuthButton
              key={item}
              title={item}
              variant={tab === item ? 'primary' : 'outline'}
              onPress={() => setTab(item)}
            />
          ))}
        </View>
        {feedback ? (
          <Text accessibilityLiveRegion="polite" style={styles.text}>
            {feedback}
          </Text>
        ) : null}
      </Card>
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
        <Card title="Tambah praktikan">
          <AuthButton
            title={mode === 'nim' ? 'Cari dengan nama' : 'Cari dengan NIM'}
            variant="outline"
            onPress={() => {
              setMode(mode === 'nim' ? 'name' : 'nim');
              setValue('');
              setPeople(null);
            }}
            disabled={action.busy}
          />
          <AuthField
            label={mode === 'nim' ? 'NIM' : 'Nama lengkap'}
            value={value}
            onChangeText={(text) => {
              setValue(text);
              setPeople(null);
            }}
            editable={!action.busy}
          />
          <AuthButton
            title="Cari praktikan"
            busy={action.busy}
            disabled={!value.trim()}
            onPress={search}
          />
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
          .map((person) => (
            <View key={person.id} style={{ gap: 6 }}>
              <Text style={styles.text}>
                {person.studentNameSnapshot} · {person.nimSnapshot}
              </Text>
              {writable ? (
                <AuthButton
                  title={chosen.includes(person.studentUid) ? 'Batal pilih' : 'Pilih untuk pindah'}
                  variant={chosen.includes(person.studentUid) ? 'soft' : 'outline'}
                  onPress={() => toggle(person.studentUid)}
                />
              ) : null}
            </View>
          ))}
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
  owner,
  staffUid,
  onMove,
}: {
  owner: string;
  staffUid: string;
  onMove?: () => void;
}) {
  const profile = useLive<Pick<Staff, 'displayName' | 'email'>>(owner, {
    kind: 'doc',
    path: `users/${staffUid}`,
  });
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.text}>{profile.data?.displayName ?? staffUid}</Text>
      {profile.data?.email ? <Text style={styles.muted}>{profile.data.email}</Text> : null}
      {onMove ? <AuthButton title="Pindahkan Asprak" variant="outline" onPress={onMove} /> : null}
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
      <Card title={`Asprak · ${assigned.length}/2`}>
        {assigned.map((staffUid) => (
          <AssignedAsprak
            key={staffUid}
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
          />
        ))}
        {assigned.length === 0 ? (
          <Text style={styles.muted}>Belum ada Asprak yang ditugaskan.</Text>
        ) : null}
      </Card>
      {writable ? (
        <Card title="Tugaskan Asprak">
          {assigned.length >= 2 ? (
            <Text style={styles.muted}>Kuota dua Asprak sudah terisi.</Text>
          ) : null}
          <AuthField
            label="Email Asprak"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            editable={!action.busy}
          />
          <AuthButton
            title="Cari email"
            busy={action.busy}
            disabled={!email.trim()}
            onPress={() => search(email)}
          />
          <AuthButton
            title="Daftar Asprak aktif"
            variant="outline"
            disabled={action.busy}
            onPress={() => search()}
          />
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
  const [form, setForm] = useState<(Session & { id: string }) | 'new' | null>(null);
  const [cancel, setCancel] = useState<(Session & { id: string }) | null>(null);
  const action = useManagementAction();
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
  const writable = classroom.status === 'active' && !form && !sessions.offline && !sessions.error;
  return (
    <Card title="Sesi kelas">
      <Feedback {...sessions} retry={() => setAttempt((previous) => previous + 1)} />
      {writable ? <AuthButton title="Sesi baru" onPress={() => setForm('new')} /> : null}
      {sessions.data?.length === 0 ? <Text style={styles.muted}>Belum ada sesi.</Text> : null}
      {[...(sessions.data ?? [])]
        .sort((a, b) => a.startsAt.toMillis() - b.startsAt.toMillis())
        .map((session) => (
          <View key={session.id} style={{ gap: 3 }}>
            <Text style={styles.text}>{session.moduleTitle}</Text>
            <Text style={styles.muted}>
              {formatDateTime(session.startsAt.toDate(), classroom.timeZone)} ·{' '}
              {SessionStatusStyles[session.status].label}
            </Text>
            {session.status === 'closed' ? (
              <Text style={styles.muted}>
                {session.presentCount ?? '–'} hadir · {session.lateCount ?? '–'} terlambat ·{' '}
                {session.excusedCount ?? '–'} izin
              </Text>
            ) : null}
            {writable && session.status === 'scheduled' ? (
              <>
                <AuthButton
                  title="Ubah jadwal"
                  variant="outline"
                  onPress={() => setForm(session)}
                />
                <AuthButton
                  title="Batalkan sesi"
                  variant="danger"
                  onPress={() => setCancel(session)}
                />
              </>
            ) : null}
          </View>
        ))}
      {form ? (
        <Card title={form === 'new' ? 'Sesi baru' : 'Edit Jadwal Sesi'}>
          <SessionScheduleForm
            classInfo={classroom}
            session={form === 'new' ? undefined : parseAcademicSession(form.id, form, classroom)}
            onClose={() => setForm(null)}
          />
        </Card>
      ) : null}
      {cancel ? (
        <Confirm
          title="Batalkan sesi?"
          subtitle={cancel.moduleTitle}
          danger
          onCancel={() => {
            if (!action.busy) setCancel(null);
          }}
        >
          <AuthError message={action.error} />
          <AuthButton
            title="Batalkan sesi"
            variant="danger"
            busy={action.busy}
            onPress={async () => {
              const done = await action.run(() =>
                mutate('cancelSession', { classId: classroom.id, sessionId: cancel.id }),
              );
              if (done) setCancel(null);
            }}
          />
        </Confirm>
      ) : null}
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
    <Confirm title="Alih kelola kelas" onCancel={onClose}>
      <Text style={styles.text}>
        Operator memindahkan pengelolaan kelas dan rujukan aktif dalam satu transaksi.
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
