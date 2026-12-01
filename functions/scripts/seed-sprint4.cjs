'use strict';

const { randomInt } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { parseArgs } = require('node:util');
const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');

const NS = 'labsync-s4-demo';
const accounts = [
  ['aslab-a', 'aslab', 'Aslab Demo A'],
  ['aslab-b', 'aslab', 'Aslab Demo B'],
  ['asprak-a', 'asisten', 'Asprak Demo A'],
  ['asprak-b', 'asisten', 'Asprak Demo B'],
  ['asprak-c', 'asisten', 'Asprak Demo C'],
  ['praktikan-a', 'praktikan', 'Praktikan Demo A', 'S4DEMO001'],
  ['praktikan-b', 'praktikan', 'Praktikan Demo B', 'S4DEMO002'],
].map(([key, role, displayName, nim = null]) => ({
  uid: `${NS}-${key}`, email: `${key.slice(0, -2)}${'abc'.indexOf(key.at(-1)) + 1}@labsync.test`,
  role, displayName, nim,
}));

const words = 'Awan Batu Ceri Danau Elang Fajar Gitar Hujan Ikan Jati Kapal Laut Mangga Nanas Ombak Padi Rusa Salju Taman Ubi Warna Zebra'.split(' ');
const demoPassword = () => `${Array.from({ length: 4 }, () => words[randomInt(words.length)]).join('-')}-${randomInt(100000, 1000000)}`;
const recognizedEmail = ({ uid, email }, previous) => previous === email || previous === `${uid}@example.invalid`;

function demoCredentials(file) {
  let saved;
  try {
    saved = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    saved = Object.fromEntries(accounts.map(({ email }) => [email, demoPassword()]));
    writeFileSync(file, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  }
  if (accounts.some(({ email }) => typeof saved?.[email] !== 'string' || saved[email].length < 12))
    throw new Error('File login harus memuat password demo yang valid untuk setiap email.');
  return saved;
}

function fixtures(now) {
  const [aslab, , asprakA, asprakB, , student] = accounts;
  const owner = aslab.uid;
  const courseId = `${owner}~ppk`;
  const labId = `${owner}~lab-a`;
  const classA = `${owner}~ppk-c1`;
  const classB = `${owner}~ppk-c2`;
  const sessionId = `${asprakA.uid}~demo-1`;
  const timeZone = 'Asia/Jakarta';
  const audit = { createdAt: now, updatedAt: now };
  const master = { ...audit, aslabUid: owner, archivedAt: null, status: 'active' };
  const classroom = {
    ...master, assistantUid: owner, courseId, courseName: 'PPK', practicumName: 'PPK',
    labId, labName: 'Lab Demo', timeZone, asprakUids: [], activeStudentCount: 0,
    unfinishedSessionCount: 0, openSessionCount: 0,
  };
  const session = {
    ...audit, classId: classA, courseId, labId, assistantUid: owner, aslabUid: owner,
    status: 'scheduled', moduleTitle: 'Sesi Demo', room: 'Lab Demo',
    startsAt: Timestamp.fromMillis(now.toMillis() + 3_600_000),
    endsAt: Timestamp.fromMillis(now.toMillis() + 7_200_000),
    pendingPermitCount: 0, openedAt: null, openedBy: null, closedAt: null, closedBy: null,
    recap: { present: 0, late: 0, excused: 0 },
    cancelledAt: null,
  };
  return new Map([
    ...accounts.flatMap(({ uid, email, role, displayName, nim }) => [
      [`users/${uid}`, { ...audit, role, displayName, email, nim, accountStatus: 'active' }],
      ...(nim ? [[`studentKeys/${nim}`, { studentUid: uid, createdAt: now }]] : []),
    ]),
    ['settings/practicumPolicy', { radiusMeters: 30, gracePeriodMinutes: 15, fineAmount: 10000, updatedBy: owner, updatedAt: now }],
    [`courses/${courseId}`, { ...master, name: 'PPK', code: 'PPK', activeClassCount: 2 }],
    [`labs/${labId}`, { ...master, name: 'Lab Demo', description: 'Ruangan pengujian Sprint 4',
      latitude: -7.9525, longitude: 112.613, assistantUid: owner, updatedBy: owner, activeClassCount: 2 }],
    [`classes/${classA}`, { ...classroom, name: 'PPK C1', asprakUids: [asprakA.uid, asprakB.uid],
      activeStudentCount: 1, unfinishedSessionCount: 1 }],
    [`classes/${classB}`, { ...classroom, name: 'PPK C2' }],
    [`enrollments/${classA}~${student.uid}`, {
      classId: classA, aslabUid: owner, assistantUid: owner, labId, studentUid: student.uid,
      studentNameSnapshot: student.displayName, nimSnapshot: student.nim, status: 'active',
      joinedAt: now, updatedAt: now, removedAt: null,
    }],
    [`sessions/${sessionId}`, session],
    [`labSchedules/${sessionId}`, {
      sessionId, classId: classA, labId, aslabUid: owner, assistantUid: owner, practicumName: 'PPK',
      className: 'PPK C1', timeZone, moduleTitle: session.moduleTitle, room: session.room,
      startsAt: session.startsAt, endsAt: session.endsAt, status: session.status, updatedAt: now,
    }],
  ]);
}

function identityMatches(path, actual, expected) {
  if (path === 'settings/practicumPolicy') return true;
  const keys = ['email', 'role', 'nim', 'studentUid', 'assistantUid', 'classId', 'sessionId'];
  return keys.every((key) => !(key in expected) || actual[key] === expected[key]);
}

async function seedSprint4({ auth, db, apply = false, passwordFor, now = Timestamp.now() }) {
  const missingAccounts = [];
  for (const account of accounts) {
    let existing;
    try {
      existing = await auth.getUser(account.uid);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
    }
    if (existing) {
      if (existing.email !== account.email || existing.disabled || !existing.emailVerified)
        throw new Error(`Identitas demo tidak cocok untuk ${account.uid}.`);
    } else missingAccounts.push(account);
  }

  const required = [...fixtures(now)];
  const refs = required.map(([path]) => db.doc(path));
  const documents = await db.runTransaction(async (tx) => {
    const snapshot = await tx.getAll(...refs);
    const missing = [];
    required.forEach(([path, expected], index) => {
      const doc = snapshot[index];
      if (!doc.exists) missing.push(index);
      else if (!identityMatches(path, doc.data(), expected))
        throw new Error(`Dokumen seed bentrok: ${path}.`);
    });
    if (apply && missingAccounts.length === 0) {
      for (const index of missing) tx.create(refs[index], required[index][1]);
    }
    return { required: required.length, missing: missing.length };
  });
  if (apply && missingAccounts.length) {
    for (const { uid, email, displayName } of missingAccounts) {
      await auth.createUser({
        uid, email, displayName, emailVerified: true,
        password: passwordFor?.(uid, email) ?? demoPassword(),
      });
    }
    const seeded = await seedSprint4({ auth, db, apply, now });
    return { ...seeded, createdAccounts: missingAccounts.length };
  }
  return {
    missingAccounts: apply ? 0 : missingAccounts.length,
    missingDocuments: apply ? 0 : documents.missing,
    createdAccounts: 0,
    createdDocuments: apply ? documents.missing : 0,
    documents: documents.required,
  };
}

async function resetDemoCredentials({ auth, db, passwords, now = Timestamp.now() }) {
  const refs = accounts.map(({ uid }) => db.doc(`users/${uid}`));
  const profilesMatch = (profiles) => {
    accounts.forEach((account, index) => {
      const profile = profiles[index].data();
      if (!profile || !recognizedEmail(account, profile.email) || profile.role !== account.role || profile.nim !== account.nim)
        throw new Error(`Profil demo tidak cocok untuk ${account.uid}.`);
    });
  };
  for (const account of accounts) {
    const identity = await auth.getUser(account.uid);
    const password = passwords[account.email];
    if (!recognizedEmail(account, identity.email) || identity.disabled || !identity.emailVerified ||
        identity.providerData?.some(({ providerId }) => providerId !== 'password') ||
        typeof password !== 'string' || password.length < 12)
      throw new Error(`Identitas atau password demo tidak cocok untuk ${account.uid}.`);
  }
  await db.runTransaction(async (tx) => profilesMatch(await tx.getAll(...refs)));
  for (const { uid, email } of accounts) {
    await auth.updateUser(uid, { email, emailVerified: true, password: passwords[email] });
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
  const { values } = parseArgs({ options: {
    project: { type: 'string' }, apply: { type: 'boolean' }, 'confirm-project': { type: 'string' },
    'credentials-file': { type: 'string' }, 'reset-demo-login': { type: 'boolean' },
  } });
  const { project, apply } = values;
  const file = values['credentials-file'];
  const reset = values['reset-demo-login'];
  if (!project || (apply && (values['confirm-project'] !== project || !file)) || (reset && !apply))
    throw new Error('Gunakan --project ID. Untuk menulis, tambahkan --apply --confirm-project ID --credentials-file FILE.');
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error('Seeder ini memakai proyek Firebase yang disebutkan secara eksplisit.');
  const app = initializeApp({ projectId: project, credential: applicationDefault() });
  const auth = getAuth(app);
  const db = getFirestore(app);
  const passwords = apply ? demoCredentials(file) : null;
  console.log(reset ? await resetDemoCredentials({ auth, db, passwords }) : await seedSprint4({
    auth, db, apply, passwordFor: (_uid, email) => passwords[email],
  }));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { accounts, demoCredentials, fixtures, recognizedEmail, resetDemoCredentials, seedSprint4 };
