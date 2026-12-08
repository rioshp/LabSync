const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Timestamp } = require('firebase/firestore');
const { loadTypeScript } = require('./load-typescript.cjs');

const policyPath = 'settings/practicumPolicy';
const policy = { radiusMeters: 30, gracePeriodMinutes: 15, fineAmount: 10_000 };

function fixture({
  startsAt = Date.now() - 60 * 60_000,
  openedAt = Date.now() - 60 * 60_000,
  denyFirst = false,
  denyStaleCheckIn = false,
  denyStaleRecap = false,
} = {}) {
  const records = new Map(
    Object.entries({
      'classes/class-a': {
        aslabUid: 'manager',
        assistantUid: 'manager',
        asprakUids: ['first', 'second'],
        name: 'Kelas A',
        practicumName: 'PPK',
        timeZone: 'Asia/Jakarta',
        status: 'active',
        unfinishedSessionCount: 1,
        openSessionCount: 1,
        courseId: 'ppk',
        labId: 'lab-a',
      },
      'users/second': { role: 'asisten', accountStatus: 'active' },
      'users/other': { role: 'asisten', accountStatus: 'active' },
      'users/manager': { role: 'aslab', accountStatus: 'active' },
      'users/student': {
        role: 'praktikan',
        accountStatus: 'active',
        displayName: 'Peserta',
        nim: '260001',
      },
      'sessions/session-a': {
        classId: 'class-a',
        aslabUid: 'manager',
        assistantUid: 'manager',
        labId: 'lab-a',
        startsAt: Timestamp.fromMillis(startsAt),
        endsAt: Timestamp.fromMillis(startsAt + 3_600_000),
        openedAt: openedAt === null ? null : Timestamp.fromMillis(openedAt),
        status: 'open',
        moduleTitle: 'Modul',
        room: 'Ruang',
        pendingPermitCount: 0,
        recap: { present: 0, late: 0, excused: 0 },
      },
      'labs/lab-a': { latitude: -7, longitude: 110, status: 'active', radiusMeters: 100 },
      'enrollments/class-a~student': { status: 'active' },
      [policyPath]: policy,
    }),
  );
  let user = 'student';
  let attempts = 0;
  let revision = 0;
  const firestore = {
    Timestamp,
    doc: (_db, ...parts) => parts.join('/'),
    getDocFromServer: async (path) => ({ data: () => records.get(path) }),
    serverTimestamp: () => Timestamp.now(),
    runTransaction: async (_db, callback) => {
      for (let retry = 0; retry < 5; retry += 1) {
        const attempt = ++attempts;
        const readRevision = revision;
        const snapshot = new Map(records);
        const writes = new Map();
        const result = await callback({
          get: async (path) => {
            assert.equal(writes.size, 0, 'transaction must read before writing');
            return { data: () => snapshot.get(path) };
          },
          set: (path, data) => writes.set(path, data),
          update: (path, data) => writes.set(path, { ...snapshot.get(path), ...data }),
        });
        if (denyFirst && attempt === 1) {
          throw Object.assign(new Error('Timing rejected'), {
            code: 'firestore/permission-denied',
          });
        }
        if (revision !== readRevision) {
          if (
            denyStaleCheckIn &&
            [...writes.keys()].some((path) => path.startsWith('attendances/'))
          ) {
            throw Object.assign(new Error('Stale check-in denied'), {
              code: 'firestore/permission-denied',
            });
          }
          if (denyStaleRecap && writes.has('sessions/session-a')) {
            throw Object.assign(new Error('Stale recap denied'), {
              code: 'firestore/permission-denied',
            });
          }
          continue;
        }
        writes.forEach((data, path) => records.set(path, data));
        if (writes.size) revision += 1;
        return result;
      }
      throw new Error('Transaction did not settle');
    },
  };
  const input = {
    ...loadTypeScript('src/lib/firestore-input.ts'),
    firestoreSession: async () => ({ uid: user, db: {} }),
  };
  const dependencies = {
    '@react-native-firebase/firestore': firestore,
    './firestore-input': input,
    './firebase-error': loadTypeScript('src/lib/firebase-error.ts'),
    './location': loadTypeScript('src/lib/location.ts'),
    './class-access': loadTypeScript('src/lib/class-access.ts'),
  };
  dependencies['./practicum-policy'] = loadTypeScript('src/lib/practicum-policy.ts', dependencies);
  const { decidePermit, recordParticipation } = loadTypeScript(
    'src/lib/participation.ts',
    dependencies,
  );
  const { changeSession } = loadTypeScript('src/lib/sessions.ts', dependencies);
  return {
    records,
    changeSession,
    decidePermit,
    setUser: (uid) => {
      user = uid;
    },
    attempts: () => attempts,
    checkIn: (location = {}) =>
      recordParticipation('checkIn', {
        classId: 'class-a',
        sessionId: 'session-a',
        location: {
          latitude: -7,
          longitude: 110,
          accuracy: 4,
          capturedAt: Date.now(),
          ...location,
        },
      }),
  };
}

test('late attendance and fine use the global snapshot and retry without duplicates', async () => {
  const data = fixture();
  const result = await data.checkIn();
  const id = 'session-a~student';
  assert.equal(result.fineId, id);
  const attendance = 'attendances/' + id;
  assert.equal(data.records.get(attendance).radiusMeters, 30);
  assert.equal(data.records.get(attendance).attendanceStatus, 'late');
  assert.equal(data.records.get('fines/' + id).amount, 10_000);
  data.records.set(policyPath, { ...policy, fineAmount: 20_000 });
  await data.checkIn();
  assert.equal(data.records.get('fines/' + id).amount, 10_000);
  assert.deepEqual(data.records.get('sessions/session-a').recap, {
    present: 1,
    late: 1,
    excused: 0,
  });
});

test('concurrent late check-ins both return success when rules deny the stale write', async () => {
  const data = fixture({ denyStaleCheckIn: true });
  const results = await Promise.all([data.checkIn(), data.checkIn()]);
  assert.equal(results[0].id, results[1].id);
  assert.equal(results.filter(({ fineId }) => !!fineId).length, 1);
  assert.equal(results.filter(({ checkedInAt }) => typeof checkedInAt === 'number').length, 1);
  assert.deepEqual(data.records.get('sessions/session-a').recap, {
    present: 1,
    late: 1,
    excused: 0,
  });
});

test('check-in exactly at the grace deadline from openedAt is on time with no fine', async (context) => {
  const now = Date.UTC(2026, 11, 1, 1, 15);
  context.mock.method(Date, 'now', () => now);
  const data = fixture({
    startsAt: now - 60 * 60_000,
    openedAt: now - 15 * 60_000,
  });
  const { id, fineId } = await data.checkIn();
  const attendance = data.records.get('attendances/' + id);
  assert.deepEqual(
    [attendance.attendanceStatus, attendance.lateMinutes, fineId],
    ['on_time', 0, null],
  );
  assert.equal(attendance.graceDeadlineAt.toMillis(), now);
  assert.equal(data.records.has('fines/' + id), false);
});

test('check-in after scheduled start is still on time when session was just opened', async (context) => {
  const now = Date.UTC(2026, 11, 1, 1, 30);
  context.mock.method(Date, 'now', () => now);
  const data = fixture({
    startsAt: now - 45 * 60_000,
    openedAt: now - 5 * 60_000,
  });
  const { id, fineId } = await data.checkIn();
  const attendance = data.records.get('attendances/' + id);
  assert.deepEqual(
    [attendance.attendanceStatus, attendance.lateMinutes, fineId],
    ['on_time', 0, null],
  );
  assert.equal(attendance.graceDeadlineAt.toMillis(), now + 10 * 60_000);
  assert.equal(data.records.has('fines/' + id), false);
});

test('late check-in with zero fine still contributes to the late count', async () => {
  const data = fixture();
  data.records.set(policyPath, { ...policy, fineAmount: 0 });
  const { id, fineId } = await data.checkIn();
  assert.equal(data.records.get('attendances/' + id).attendanceStatus, 'late');
  assert.equal(data.records.get('sessions/session-a').recap.late, 1);
  assert.equal(fineId, null);
  assert.equal(data.records.has('fines/' + id), false);
});

test('check-in and close racing on the same session leave the snapshot consistent', async () => {
  const data = fixture();
  const checkIn = data.checkIn();
  data.setUser('second');
  await Promise.allSettled([
    checkIn,
    data.changeSession('closeSession', { classId: 'class-a', sessionId: 'session-a' }),
  ]);
  const attendance = data.records.get('attendances/session-a~student');
  const session = data.records.get('sessions/session-a');
  assert.equal(session.status, 'closed');
  assert.equal(session.presentCount, Number(!!attendance));
  assert.equal(session.lateCount, Number(attendance?.attendanceStatus === 'late'));
  assert.equal(data.records.has('fines/session-a~student'), !!attendance);
  assert.ok(data.attempts() > 2);
});

test('opening a session past its scheduled start succeeds directly and retries without changes', async () => {
  const data = fixture({ openedAt: null });
  const sessionPath = 'sessions/session-a';
  const fields = { classId: 'class-a', sessionId: 'session-a' };
  data.records.get(sessionPath).status = 'scheduled';
  data.records.get('classes/class-a').openSessionCount = 0;
  data.setUser('second');
  assert.equal((await data.changeSession('openSession', fields)).changed, true);
  assert.equal((await data.changeSession('openSession', fields)).changed, false);
  assert.equal(data.records.get(sessionPath).status, 'open');
  assert.equal(data.records.get(sessionPath).openedBy, 'second');
  assert.ok(data.records.get(sessionPath).openedAt instanceof Timestamp);
  assert.equal(data.records.get('classes/class-a').openSessionCount, 1);
});

test('a scheduled session from an older seed requires recreation before opening', async () => {
  const data = fixture({ openedAt: null });
  const session = data.records.get('sessions/session-a');
  session.status = 'scheduled';
  delete session.recap;
  data.setUser('second');
  await assert.rejects(
    data.changeSession('openSession', { classId: 'class-a', sessionId: 'session-a' }),
    /penghitung rekap/,
  );
  assert.equal(session.status, 'scheduled');
});

test('approval before close updates the recap while late decisions leave the snapshot intact', async () => {
  const data = fixture();
  const path = 'sessions/session-a';
  for (const id of ['a', 'b']) {
    data.records.set('permits/' + id, {
      classId: 'class-a',
      sessionId: 'session-a',
      status: 'pending',
    });
  }
  data.records.get(path).pendingPermitCount = 2;
  await data.checkIn();
  data.setUser('second');
  assert.equal((await data.decidePermit({ permitId: 'a', decision: 'approved' })).changed, true);
  assert.equal((await data.decidePermit({ permitId: 'a', decision: 'approved' })).changed, false);
  await data.changeSession('closeSession', { classId: 'class-a', sessionId: 'session-a' });
  await data.decidePermit({ permitId: 'b', decision: 'approved' });
  const session = data.records.get(path);
  assert.deepEqual(
    [session.presentCount, session.lateCount, session.excusedCount, session.pendingPermitCount],
    [1, 1, 1, 0],
  );
  assert.equal(data.records.has('fines/b'), false);
  assert.equal(data.records.has('attendances/b'), false);
  assert.equal(data.records.get('labSchedules/session-a').status, 'closed');
});

test('closing and approving an outstanding permit retry a stale recap without rewriting history', async () => {
  const data = fixture({ denyStaleRecap: true });
  const sessionPath = 'sessions/session-a';
  data.records.set('permits/permit-a', {
    classId: 'class-a',
    sessionId: 'session-a',
    status: 'pending',
  });
  data.records.get(sessionPath).pendingPermitCount = 1;
  data.setUser('second');
  await Promise.all([
    data.decidePermit({ permitId: 'permit-a', decision: 'approved' }),
    data.changeSession('closeSession', { classId: 'class-a', sessionId: 'session-a' }),
  ]);
  const session = data.records.get(sessionPath);
  assert.equal(session.status, 'closed');
  assert.equal(data.records.get('permits/permit-a').status, 'approved');
  assert.equal(session.pendingPermitCount, 0);
  assert.equal(session.excusedCount, session.recap.excused);
  assert.ok(data.attempts() > 2);
});

test('global radius rejects locations formerly covered by the old lab radius', async () => {
  const data = fixture();
  await assert.rejects(data.checkIn({ latitude: -7.0005 }), /luar area/);
  assert.equal(data.records.has('attendances/session-a~student'), false);
});

test('check-in retries once with alternate timing near the inclusive deadline', async () => {
  const data = fixture({ openedAt: Date.now() - 14 * 60_000, denyFirst: true });
  await data.checkIn();
  assert.equal(data.attempts(), 2);
  assert.equal(data.records.get('attendances/session-a~student').attendanceStatus, 'late');
});

test('only assigned Asprak close the root session and publish the map update', async () => {
  const data = fixture();
  const ids = { classId: 'class-a', sessionId: 'session-a' };
  data.setUser('other');
  await assert.rejects(data.changeSession('closeSession', ids), /tidak dapat diakses/);
  data.setUser('manager');
  await assert.rejects(data.changeSession('closeSession', ids), /Hanya Asprak/);
  data.setUser('second');
  await data.changeSession('closeSession', ids);
  assert.equal(data.records.get('sessions/session-a').closedBy, 'second');
  assert.equal(data.records.get('classes/class-a').unfinishedSessionCount, 0);
  assert.equal(data.records.get('classes/class-a').openSessionCount, 0);
  assert.equal(data.records.get('labSchedules/session-a').assistantUid, 'manager');
  assert.equal(data.records.get('labSchedules/session-a').status, 'closed');
});

test('assigned Asprak can choose another active lab when creating or updating a session', async () => {
  const data = fixture();
  data.records.set('labs/lab-b', {
    name: 'Lab Jaringan',
    status: 'active',
    latitude: -7.01,
    longitude: 110.41,
  });
  data.setUser('second');
  const start = Date.now() + 3600_000;
  const created = await data.changeSession('createSession', {
    classId: 'class-a',
    labId: 'lab-b',
    moduleTitle: 'Modul Pindah Lab',
    room: 'Lab Jaringan',
    startsAt: start,
    endsAt: start + 3600_000,
    requestId: 'req-lab-b',
  });
  assert.equal(data.records.get(`sessions/${created.id}`).labId, 'lab-b');
  assert.equal(data.records.get(`labSchedules/${created.id}`).labId, 'lab-b');
  assert.equal(data.records.get(`labSchedules/${created.id}`).room, 'Lab Jaringan');
  await data.changeSession('updateSession', {
    classId: 'class-a',
    sessionId: created.id,
    labId: 'lab-a',
    moduleTitle: 'Modul Pindah Lab',
    room: 'Lab A',
    startsAt: start,
    endsAt: start + 3600_000,
  });
  assert.equal(data.records.get(`sessions/${created.id}`).labId, 'lab-a');
  assert.equal(data.records.get(`labSchedules/${created.id}`).labId, 'lab-a');
});

test('assistantUid grants no Asprak access without explicit assignment', () => {
  const { canOperateClass } = loadTypeScript('src/lib/class-access.ts');
  const legacy = { aslabUid: null, assistantUid: 'previous' };
  const current = { aslabUid: 'manager', assistantUid: 'previous', asprakUids: ['assigned'] };
  assert.equal(canOperateClass(legacy, 'previous', 'asisten'), false);
  assert.equal(canOperateClass(current, 'previous', 'asisten'), false);
  assert.equal(canOperateClass(current, 'assigned', 'asisten'), true);
});

test('Aslab can look up 35 NIM directly without writing lookup records', async () => {
  const paths = [];
  const { lookupStudent } = loadTypeScript('src/lib/roster.ts', {
    '@react-native-firebase/firestore': {
      doc: (_db, ...parts) => parts,
      getDocFromServer: async ([collection, id]) => {
        paths.push(collection);
        return {
          data: () =>
            collection === 'studentKeys'
              ? { studentUid: id }
              : { role: 'praktikan', accountStatus: 'active', nim: id, displayName: 'Praktikan' },
        };
      },
    },
    './firestore-input': {
      ...loadTypeScript('src/lib/firestore-input.ts'),
      firestoreSession: async () => ({ db: {} }),
    },
    './firebase-error': loadTypeScript('src/lib/firebase-error.ts'),
  });
  const results = await Promise.all(
    Array.from({ length: 35 }, (_, index) => lookupStudent({ nim: String(260001 + index) })),
  );
  assert.equal(new Set(results.map(({ studentUid }) => studentUid)).size, 35);
  assert.equal(paths.filter((collection) => collection === 'studentKeys').length, 35);
  assert.deepEqual(new Set(paths), new Set(['studentKeys', 'users']));
});
