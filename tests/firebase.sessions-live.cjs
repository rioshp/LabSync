'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { parseArgs } = require('node:util');
const { initializeApp, deleteApp } = require('firebase/app');
const { getAuth, signInWithEmailAndPassword } = require('firebase/auth');
const firestore = require('firebase/firestore');
const { loadTypeScript } = require('./load-typescript.cjs');
const {
  accounts,
  classA: classId,
  sessionId: scheduledId,
  demoPassword,
} = require('../functions/scripts/seed-demo.cjs');

const {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  terminate,
  updateDoc,
  where,
} = firestore;
const devices = [];
const denied = (error) => error.code === 'permission-denied';

const location = loadTypeScript('src/lib/location.ts');
const input = loadTypeScript('src/lib/firestore-input.ts');
const errors = loadTypeScript('src/lib/firebase-error.ts');
const access = loadTypeScript('src/lib/class-access.ts');

async function signIn(config, password, { name, email, uid }) {
  const app = initializeApp(config, name);
  const db = getFirestore(app);
  devices.push({ app, db });
  const { user } = await signInWithEmailAndPassword(getAuth(app), email, password);
  assert.equal(user.uid, uid);
  assert.ok(user.emailVerified);
  const deps = {
    '@react-native-firebase/firestore': firestore,
    './firestore-input': { ...input, firestoreSession: async () => ({ db, uid }) },
    './location': location,
    './firebase-error': errors,
    './class-access': access,
  };
  deps['./practicum-policy'] = loadTypeScript('src/lib/practicum-policy.ts', deps);
  const service = ['classes', 'courses', 'labs', 'staff', 'roster', 'sessions', 'participation'];
  return Object.assign(
    { uid, db },
    ...service.map((item) => loadTypeScript('src/lib/' + item + '.ts', deps)),
  );
}

async function checkAccess(owner, second, outsider, student, otherStudent, thirdStudent) {
  const assigned = await getDocsFromServer(
    query(
      collection(second.db, 'classes'),
      where('asprakUids', 'array-contains', second.uid),
      where('status', '==', 'active'),
    ),
  );
  assert.ok(assigned.docs.some((item) => item.id === classId));
  for (const { db } of [second, student]) {
    const session = await getDocFromServer(doc(db, 'sessions', scheduledId));
    assert.equal(session.data()?.classId, classId);
  }
  const seededSession = await getDocFromServer(doc(owner.db, 'sessions', scheduledId));
  assert.equal(seededSession.data()?.classId, classId);
  const summary = await getDocFromServer(doc(second.db, 'reviewSummaries', scheduledId));
  if (summary.exists()) assert.equal(summary.data().classId, classId);
  await getDocsFromServer(
    query(
      collection(second.db, 'permits'),
      where('classId', '==', classId),
      where('sessionId', '==', scheduledId),
    ),
  );
  await assert.rejects(getDocFromServer(doc(outsider.db, 'reviewSummaries', scheduledId)), denied);
  for (const { db } of [otherStudent, thirdStudent]) {
    await assert.rejects(getDocFromServer(doc(db, 'sessions', scheduledId)), denied);
  }
  await assert.rejects(
    getDocsFromServer(query(collection(outsider.db, 'permits'), where('classId', '==', classId))),
    denied,
  );
  console.log('Akses tiga peran dan penolakan akun di luar kelas lulus.');
  const requiresActiveFilter = await getDocsFromServer(
    query(collection(second.db, 'classes'), where('asprakUids', 'array-contains', second.uid)),
  ).then(
    () => false,
    (error) => {
      if (!denied(error)) throw error;
      return true;
    },
  );
  return { requiresActiveFilter, hasSeedRecap: !!seededSession.data()?.recap };
}

async function observeStatus(ref, status, change) {
  let stop;
  let timeout;
  const updated = new Promise((resolve, reject) => {
    timeout = setTimeout(
      () => reject(new Error('Listener tidak menerima status ' + status)),
      15_000,
    );
    stop = onSnapshot(
      ref,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (!snapshot.metadata.fromCache && snapshot.data()?.status === status) resolve(Date.now());
      },
      reject,
    );
  });
  try {
    const started = Date.now();
    const [result, observed] = await Promise.all([change(), updated]);
    console.log('Listener SDK menerima ' + status + ' dalam ' + (observed - started) + ' ms.');
    return result;
  } finally {
    clearTimeout(timeout);
    stop();
  }
}

async function checkClosingRace(first, second, student, otherStudent, classId, run, coords) {
  const { id: sessionId } = await second.changeSession('createSession', {
    classId,
    requestId: run + '-ontime',
    moduleTitle: 'QA tepat waktu',
    room: 'QA',
    startsAt: Date.now() + 60_000,
    endsAt: Date.now() + 3_600_000,
  });
  const fields = { classId, sessionId };
  const ref = doc(student.db, 'sessions', sessionId);
  await observeStatus(ref, 'open', () => second.changeSession('openSession', fields));
  const { id } = await student.recordParticipation('checkIn', {
    ...fields,
    location: { ...coords, accuracy: 5, capturedAt: Date.now() },
  });
  const attendance = (await getDocFromServer(doc(student.db, 'attendances', id))).data();
  assert.equal(attendance.attendanceStatus, 'on_time');
  assert.equal(attendance.lateMinutes, 0);
  assert.equal((await getDocFromServer(doc(student.db, 'fines', id))).exists(), false);
  const pending = await otherStudent.recordParticipation('submitPermit', {
    ...fields,
    reason: 'Izin untuk menguji keputusan bersamaan dengan penutupan.',
  });
  await Promise.all([
    first.decidePermit({ permitId: pending.id, decision: 'approved' }),
    observeStatus(ref, 'closed', () => second.changeSession('closeSession', fields)),
  ]);
  const session = (await getDocFromServer(ref)).data();
  assert.equal(session.closedBy, second.uid);
  assert.deepEqual(
    [session.presentCount, session.lateCount, session.pendingPermitCount],
    [1, 0, 0],
  );
  assert.equal(session.excusedCount, session.recap.excused);
  assert.ok([0, 1].includes(session.excusedCount));
  assert.equal(
    (await getDocFromServer(doc(otherStudent.db, 'permits', pending.id))).data().status,
    'approved',
  );
  console.log('Presensi tepat waktu dan persaingan putusan izin dengan penutupan lulus.');
}

async function checkTransactions(owner, first, second, outsider, student, otherStudent) {
  const run = 'session-qa-' + randomUUID();
  console.log('Fixture pengujian ' + run);
  const coords = { latitude: -7.9525, longitude: 112.613 };
  const { id: courseId } = await owner.changeCourse('createCourse', { name: run, requestId: run });
  const { id: labId } = await owner.changeLab('createLab', {
    name: run,
    requestId: run,
    ...coords,
  });
  const { id: idClass } = await owner.changeClass('createClass', {
    name: run,
    requestId: run,
    courseId,
    labId,
  });
  await owner.assignAsprak(idClass, [first.uid, second.uid]);
  for (const { uid } of [student, otherStudent]) {
    await owner.changeEnrollment('addStudent', { classId: idClass, studentUid: uid });
  }
  const policy = (await getDocFromServer(doc(owner.db, 'settings/practicumPolicy'))).data();
  const sessionPayload = {
    classId: idClass,
    requestId: run,
    moduleTitle: run,
    room: run,
    startsAt: Date.now() - (policy.gracePeriodMinutes + 5) * 60_000,
    endsAt: Date.now() + 60_000,
  };
  await assert.rejects(owner.changeSession('createSession', sessionPayload), /Hanya Asprak/);
  const { id: sessionId } = await second.changeSession('createSession', sessionPayload);
  const fields = { classId: idClass, sessionId };
  const studentSession = doc(student.db, 'sessions', sessionId);
  await assert.rejects(owner.changeSession('openSession', fields), /Hanya Asprak/);
  await assert.rejects(outsider.changeSession('openSession', fields), denied);
  const permit = await otherStudent.recordParticipation('submitPermit', {
    ...fields,
    reason: 'Izin untuk pengujian integrasi sesi.',
  });
  await second.decidePermit({ permitId: permit.id, decision: 'approved' });
  const prompt = await second.changeSession('openSession', fields);
  assert.ok(prompt.openingConfirmation);
  assert.equal((await getDocFromServer(studentSession)).data().status, 'scheduled');
  await observeStatus(studentSession, 'open', () =>
    second.changeSession('openSession', {
      ...fields,
      openingConfirmation: prompt.openingConfirmation,
    }),
  );
  assert.equal((await getDocFromServer(studentSession)).data().openedBy, second.uid);
  const attendanceId = sessionId + '~' + student.uid;
  await assert.rejects(
    updateDoc(studentSession, {
      recap: { present: 1, late: 1, excused: 1 },
      lastAttendanceChangeId: attendanceId,
      updatedAt: serverTimestamp(),
    }),
    denied,
  );
  const checkIn = () =>
    student.recordParticipation('checkIn', {
      ...fields,
      location: { ...coords, accuracy: 5, capturedAt: Date.now() },
    });
  await Promise.all([checkIn(), checkIn()]);
  const attendance = await getDocFromServer(doc(student.db, 'attendances', attendanceId));
  assert.equal(attendance.data()?.attendanceStatus, 'late');
  const fine = await getDocFromServer(doc(student.db, 'fines', attendanceId));
  if (policy.fineAmount > 0) assert.equal(fine.data()?.amount, policy.fineAmount);
  else assert.equal(fine.exists(), false);
  for (const name of ['attendances', 'fines']) {
    assert.equal((await getDocFromServer(doc(otherStudent.db, name, permit.id))).exists(), false);
  }
  await observeStatus(studentSession, 'closed', () => first.changeSession('closeSession', fields));
  const closed = (await getDocFromServer(studentSession)).data();
  assert.deepEqual([closed.presentCount, closed.lateCount, closed.excusedCount], [1, 1, 1]);
  const projection = await getDocFromServer(doc(student.db, 'labSchedules', sessionId));
  assert.equal(projection.data()?.status, 'closed');
  await checkClosingRace(first, second, student, otherStudent, idClass, run, coords);
  for (const { uid } of [student, otherStudent]) {
    await owner.changeEnrollment('removeStudent', { classId: idClass, studentUid: uid });
  }
  await owner.changeClass('archiveClass', { classId: idClass });
  await owner.changeCourse('archiveCourse', { courseId });
  await owner.changeLab('archiveLab', { labId });
  console.log(
    'Buka/tutup lintas Asprak, izin bebas denda, presensi, rekap, dan proyeksi lulus. Fixture QA diarsipkan.',
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      'credentials-file': { type: 'string' },
      'firebase-config': { type: 'string' },
      apply: { type: 'boolean' },
      'confirm-project': { type: 'string' },
    },
  });
  const { project, apply } = values;
  const nativeConfig = values['firebase-config']
    ? JSON.parse(readFileSync(values['firebase-config'], 'utf8'))
    : require('../google-services.json');
  if (
    !project ||
    project !== nativeConfig.project_info.project_id ||
    (apply && project !== values['confirm-project']) ||
    process.env.FIRESTORE_EMULATOR_HOST ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST
  ) {
    throw new Error(
      'Gunakan --project ID yang sesuai konfigurasi. Uji transaksi memakai --apply --confirm-project ID.',
    );
  }
  const config = { projectId: project, apiKey: nativeConfig.client[0].api_key[0].current_key };
  const password = demoPassword(values['credentials-file']);
  const [owner, first, second, outsider, student, otherStudent, thirdStudent] = await Promise.all(
    accounts.map((account) => signIn(config, password, account)),
  );
  const readiness = await checkAccess(owner, second, outsider, student, otherStudent, thirdStudent);
  console.log(JSON.stringify(readiness));
  if (apply) {
    assert.ok(
      readiness.requiresActiveFilter,
      'Rules operasional sesi harus aktif sebelum uji transaksi.',
    );
    await checkTransactions(owner, first, second, outsider, student, otherStudent);
  }
}

main()
  .catch((error) => {
    console.error(error.code ?? '', error.message);
    process.exitCode = 1;
  })
  .finally(() =>
    Promise.all(
      devices.map(async ({ app, db }) => {
        await terminate(db);
        await deleteApp(app);
      }),
    ),
  );
