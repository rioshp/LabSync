'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { parseArgs } = require('node:util');
const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const DEMO_PASSWORD = 'LabSync!';
const accounts = [
  ['aslab', 'aslab', 'Aslab Demo'],
  ['asprak1', 'asisten', 'Asprak Demo 1'],
  ['asprak2', 'asisten', 'Asprak Demo 2'],
  ['asprak3', 'asisten', 'Asprak Demo 3'],
  ['mhs1', 'praktikan', 'Praktikan Demo 1', 'DEMO001'],
  ['mhs2', 'praktikan', 'Praktikan Demo 2', 'DEMO002'],
  ['mhs3', 'praktikan', 'Praktikan Demo 3', 'DEMO003'],
].map(([name, role, displayName, nim = null]) => ({
  name,
  uid: `labsync-demo-${name}`,
  email: `${name}@labsync.test`,
  role,
  displayName,
  nim,
}));

const [aslab, asprak1, asprak2, asprak3, student1, student2, student3] = accounts;
const owner = aslab.uid;
const courseId = `${owner}~ppk`;
const labId = `${owner}~lab-a`;
const classA = `${owner}~ppk-c1`;
const classB = `${owner}~ppk-c2`;
const sessionId = `${asprak1.uid}~demo-1`;

const recognizedEmail = ({ uid, email }, previous) =>
  previous === email || previous === `${uid}@example.invalid`;
const validPassword = (password) =>
  typeof password === 'string' && /^(?=.{6,}$)[A-Za-z]+[^A-Za-z0-9\s]$/.test(password);

function demoPassword(file, { create = false } = {}) {
  if (!file) return DEMO_PASSWORD;
  let credentials;
  try {
    credentials = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (!create || error.code !== 'ENOENT') throw error;
    credentials = Object.fromEntries(accounts.map(({ email }) => [email, DEMO_PASSWORD]));
    writeFileSync(file, JSON.stringify(credentials, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  }
  const password = credentials?.[aslab.email];
  if (!validPassword(password) || accounts.some(({ email }) => credentials[email] !== password))
    throw new Error(
      'File login harus memuat satu password yang sama untuk semua akun demo. Pakai file baru jika formatnya berbeda.',
    );
  return password;
}

async function findDemoUser(lookup) {
  try {
    return await lookup();
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    return null;
  }
}

function matchesFixture(actual, expected, account) {
  const keys = ['role', 'nim', 'studentUid', 'assistantUid', 'classId', 'sessionId'];
  const emailMatches = account
    ? recognizedEmail(account, actual.email)
    : !('email' in expected) || actual.email === expected.email;
  return emailMatches && keys.every((key) => !(key in expected) || actual[key] === expected[key]);
}

function fixtures(now) {
  const timeZone = 'Asia/Jakarta';
  const audit = { createdAt: now, updatedAt: now };
  const master = { ...audit, aslabUid: owner, archivedAt: null, status: 'active' };
  const classroom = {
    ...master,
    assistantUid: owner,
    courseId,
    courseName: 'PPK',
    practicumName: 'PPK',
    labId,
    labName: 'Lab Demo',
    timeZone,
    asprakUids: [],
    activeStudentCount: 0,
    unfinishedSessionCount: 0,
    openSessionCount: 0,
  };
  const session = {
    ...audit,
    classId: classA,
    courseId,
    labId,
    assistantUid: owner,
    aslabUid: owner,
    status: 'scheduled',
    moduleTitle: 'Sesi Demo',
    room: 'Lab Demo',
    startsAt: Timestamp.fromMillis(now.toMillis() + 3_600_000),
    endsAt: Timestamp.fromMillis(now.toMillis() + 7_200_000),
    pendingPermitCount: 0,
    openedAt: null,
    openedBy: null,
    closedAt: null,
    closedBy: null,
    recap: { present: 0, late: 0, excused: 0 },
    cancelledAt: null,
  };
  return new Map([
    ...accounts.flatMap(({ uid, email, role, displayName, nim }) => [
      [`users/${uid}`, { ...audit, role, displayName, email, nim, accountStatus: 'active' }],
      ...(nim ? [[`studentKeys/${nim}`, { studentUid: uid, createdAt: now }]] : []),
    ]),
    [
      'settings/practicumPolicy',
      {
        radiusMeters: 30,
        gracePeriodMinutes: 15,
        fineAmount: 10000,
        updatedBy: owner,
        updatedAt: now,
      },
    ],
    [`courses/${courseId}`, { ...master, name: 'PPK', code: 'PPK', activeClassCount: 2 }],
    [
      `labs/${labId}`,
      {
        ...master,
        name: 'Lab Demo',
        description: 'Ruangan pengujian praktikum',
        latitude: -7.9525,
        longitude: 112.613,
        assistantUid: owner,
        updatedBy: owner,
        activeClassCount: 2,
      },
    ],
    [
      `classes/${classA}`,
      {
        ...classroom,
        name: 'PPK C1',
        asprakUids: [asprak1.uid, asprak2.uid],
        activeStudentCount: 1,
        unfinishedSessionCount: 1,
      },
    ],
    [
      `classes/${classB}`,
      { ...classroom, name: 'PPK C2', asprakUids: [asprak3.uid], activeStudentCount: 2 },
    ],
    ...[
      [classA, student1],
      [classB, student2],
      [classB, student3],
    ].map(([classId, student]) => [
      `enrollments/${classId}~${student.uid}`,
      {
        classId,
        aslabUid: owner,
        assistantUid: owner,
        labId,
        studentUid: student.uid,
        studentNameSnapshot: student.displayName,
        nimSnapshot: student.nim,
        status: 'active',
        joinedAt: now,
        updatedAt: now,
        removedAt: null,
      },
    ]),
    [`sessions/${sessionId}`, session],
    [
      `labSchedules/${sessionId}`,
      {
        sessionId,
        classId: classA,
        labId,
        aslabUid: owner,
        assistantUid: owner,
        practicumName: 'PPK',
        className: 'PPK C1',
        timeZone,
        moduleTitle: session.moduleTitle,
        room: session.room,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        status: session.status,
        updatedAt: now,
      },
    ],
  ]);
}

async function seedDemo({
  auth,
  db,
  apply = false,
  password = DEMO_PASSWORD,
  now = Timestamp.now(),
}) {
  if (apply && !validPassword(password))
    throw new Error('Password demo harus satu kata dan satu karakter khusus.');
  const missingAccounts = [];
  for (const account of accounts) {
    const existing = await findDemoUser(() => auth.getUser(account.uid));
    if (existing) {
      if (existing.email !== account.email || existing.disabled || !existing.emailVerified)
        throw new Error(`Identitas demo tidak cocok untuk ${account.uid}.`);
      continue;
    }
    const claimed = await findDemoUser(() => auth.getUserByEmail(account.email));
    if (claimed)
      throw new Error(
        `Email demo ${account.email} sudah dipakai. Periksa dan reset fixture lama sebelum seed ulang.`,
      );
    missingAccounts.push(account);
  }

  const required = [...fixtures(now)];
  const refs = required.map(([path]) => db.doc(path));
  const inspectDocuments = (write) =>
    db.runTransaction(async (tx) => {
      const snapshot = await tx.getAll(...refs);
      const missing = [];
      required.forEach(([path, expected], index) => {
        const doc = snapshot[index];
        if (!doc.exists) missing.push(index);
        else if (path !== 'settings/practicumPolicy' && !matchesFixture(doc.data(), expected))
          throw new Error(`Dokumen seed bentrok: ${path}.`);
      });
      if (write) {
        for (const index of missing) tx.create(refs[index], required[index][1]);
      }
      return missing.length;
    });
  let missingDocuments = await inspectDocuments(apply && missingAccounts.length === 0);
  if (apply && missingAccounts.length) {
    for (const { uid, email, displayName } of missingAccounts) {
      await auth.createUser({ uid, email, displayName, emailVerified: true, password });
    }
    missingDocuments = await inspectDocuments(true);
  }
  return {
    missingAccounts: apply ? 0 : missingAccounts.length,
    missingDocuments: apply ? 0 : missingDocuments,
    createdAccounts: apply ? missingAccounts.length : 0,
    createdDocuments: apply ? missingDocuments : 0,
    documents: required.length,
  };
}

async function resetDemoCredentials({ auth, db, password = DEMO_PASSWORD, now = Timestamp.now() }) {
  if (!validPassword(password))
    throw new Error('Password demo harus satu kata dan satu karakter khusus.');
  const refs = accounts.map(({ uid }) => db.doc(`users/${uid}`));
  const profilesMatch = (profiles) => {
    accounts.forEach((account, index) => {
      const profile = profiles[index].data();
      if (!profile || !matchesFixture(profile, account, account))
        throw new Error(`Profil demo tidak cocok untuk ${account.uid}.`);
    });
  };
  for (const account of accounts) {
    const identity = await auth.getUser(account.uid);
    if (
      !recognizedEmail(account, identity.email) ||
      identity.disabled ||
      !identity.emailVerified ||
      identity.providerData?.some(({ providerId }) => providerId !== 'password')
    )
      throw new Error(`Identitas demo tidak cocok untuk ${account.uid}.`);
  }
  await db.runTransaction(async (tx) => profilesMatch(await tx.getAll(...refs)));
  for (const { uid, email } of accounts) {
    await auth.updateUser(uid, { email, emailVerified: true, password });
  }
  await db.runTransaction(async (tx) => {
    const profiles = await tx.getAll(...refs);
    profilesMatch(profiles);
    accounts.forEach(({ email }, index) => {
      if (profiles[index].data().email !== email) tx.update(refs[index], { email, updatedAt: now });
    });
  });
  return { updatedAccounts: accounts.length };
}

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      apply: { type: 'boolean' },
      'confirm-project': { type: 'string' },
      'credentials-file': { type: 'string' },
      'reset-demo-login': { type: 'boolean' },
    },
  });
  const { project, apply } = values;
  const file = values['credentials-file'];
  const reset = values['reset-demo-login'];
  if (!project || (apply && values['confirm-project'] !== project) || (reset && !apply))
    throw new Error('Gunakan --project ID. Untuk menulis, tambahkan --apply --confirm-project ID.');
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error('Seeder ini memakai proyek Firebase yang disebutkan secara eksplisit.');
  const app = initializeApp({ projectId: project, credential: applicationDefault() });
  const auth = getAuth(app);
  const db = getFirestore(app);
  const password = apply ? demoPassword(file, { create: true }) : undefined;
  console.log(
    reset
      ? await resetDemoCredentials({ auth, db, password })
      : await seedDemo({ auth, db, apply, password }),
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  accounts,
  classA,
  sessionId,
  demoPassword,
  findDemoUser,
  fixtures,
  matchesFixture,
  recognizedEmail,
  resetDemoCredentials,
  seedDemo,
};
