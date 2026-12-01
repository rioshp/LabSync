const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Timestamp } = require('firebase/firestore');
const { loadTypeScript } = require('./load-typescript.cjs');

const policyPath = 'settings/practicumPolicy';
const policy = { radiusMeters: 30, gracePeriodMinutes: 15, fineAmount: 10_000 };

function fixture({ startsAt = Date.now() - 60 * 60_000, denyFirst = false } = {}) {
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
        status: 'open',
        moduleTitle: 'Modul',
        room: 'Ruang',
        pendingPermitCount: 0,
      },
      'labs/lab-a': { latitude: -7, longitude: 110, status: 'active', radiusMeters: 100 },
      'enrollments/class-a~student': { status: 'active' },
      [policyPath]: policy,
    }),
  );
  let user = 'student';
  let attempts = 0;
  const firestore = {
    Timestamp,
    doc: (_db, ...parts) => parts.join('/'),
    serverTimestamp: () => Timestamp.now(),
    runTransaction: async (_db, callback) => {
      attempts += 1;
      const writes = new Map();
      const result = await callback({
        get: async (path) => {
          assert.equal(writes.size, 0, 'transaction must read before writing');
          return { data: () => records.get(path) };
        },
        set: (path, data) => writes.set(path, data),
        update: (path, data) => writes.set(path, { ...records.get(path), ...data }),
      });
      if (denyFirst && attempts === 1) {
        throw Object.assign(new Error('Timing rejected'), { code: 'firestore/permission-denied' });
      }
      writes.forEach((data, path) => records.set(path, data));
      return result;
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
  const { recordParticipation } = loadTypeScript('src/lib/participation.ts', dependencies);
  const { changeSession } = loadTypeScript('src/lib/sessions.ts', dependencies);
  return {
    records,
    changeSession,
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
});

test('global radius rejects locations formerly covered by the old lab radius', async () => {
  const data = fixture();
  await assert.rejects(data.checkIn({ latitude: -7.0005 }), /luar area/);
  assert.equal(data.records.has('attendances/session-a~student'), false);
});

test('check-in retries once with alternate timing near the inclusive deadline', async () => {
  const data = fixture({ startsAt: Date.now() - 14 * 60_000, denyFirst: true });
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
