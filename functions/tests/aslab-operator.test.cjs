'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const {
  accounts: demoAccounts,
  classA,
  demoPassword,
  fixtures,
  resetDemoCredentials,
  seedDemo,
  sessionId,
} = require('../scripts/seed-demo.cjs');
const { transferClass } = require('../scripts/transfer-aslab.cjs');
const { resetDemo } = require('../scripts/reset-demo.cjs');
const { Timestamp } = require('firebase-admin/firestore');

function memory() {
  const docs = new Map();
  const accounts = new Map();
  const passwords = new Map();
  const auth = {
    getUser: async (uid) => {
      if (!accounts.has(uid))
        throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
      return accounts.get(uid);
    },
    getUserByEmail: async (email) => {
      const account = [...accounts.values()].find((user) => user.email === email);
      if (!account) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
      return account;
    },
    deleteUser: async (uid) => {
      passwords.delete(uid);
      accounts.delete(uid);
    },
    createUser: async ({ password, ...account }) => {
      passwords.set(account.uid, password);
      accounts.set(account.uid, account);
    },
    updateUser: async (uid, { password, ...changes }) => {
      passwords.set(uid, password);
      accounts.set(uid, { ...accounts.get(uid), ...changes });
    },
  };
  const snapshot = (ref) => ({
    ref,
    id: ref.split('/').at(-1),
    exists: docs.has(ref),
    data: () => docs.get(ref),
  });
  const db = {
    doc: (name) => name,
    collection: (name) => {
      const filters = [];
      const query = {
        where: (field, op, value) => {
          filters.push([field, op, value]);
          return query;
        },
        evaluate: () => {
          const selected = [...docs.keys()]
            .filter(
              (key) =>
                key.startsWith(name + '/') &&
                filters.every(([field, op, value]) =>
                  op === 'in'
                    ? value.includes(docs.get(key)[field])
                    : docs.get(key)[field] === value,
                ),
            )
            .map(snapshot);
          return { docs: selected, size: selected.length, empty: selected.length === 0 };
        },
        get: async () => query.evaluate(),
      };
      return query;
    },
    runTransaction: async (run) => {
      const writes = [];
      const result = await run({
        getAll: async (...refs) => refs.map(snapshot),
        get: async (target) => (typeof target === 'string' ? snapshot(target) : target.evaluate()),
        delete: (ref) => writes.push(() => docs.delete(ref)),
        create: (ref, data) => writes.push(() => docs.set(ref, data)),
        update: (ref, data) => writes.push(() => docs.set(ref, { ...docs.get(ref), ...data })),
      });
      writes.forEach((apply) => apply());
      return result;
    },
  };
  return { docs, accounts, passwords, auth, db };
}

test('seed is additive, idempotent, and verifies explicit Asprak assignments', async () => {
  const data = memory();
  const now = Timestamp.fromMillis(1770000000000);
  const policy = { radiusMeters: 45, gracePeriodMinutes: 15, fineAmount: 10000 };
  data.docs.set('settings/practicumPolicy', policy);
  const preview = await seedDemo({ ...data, now });
  assert.equal(preview.missingAccounts, 7);
  assert.equal(data.accounts.size, 0);
  const applied = await seedDemo({ ...data, now, apply: true });
  assert.equal(applied.createdAccounts, 7);
  assert.equal(applied.createdDocuments, 19);
  assert.deepEqual(data.docs.get('settings/practicumPolicy'), policy);
  assert.equal((await seedDemo({ ...data, now, apply: true })).createdDocuments, 0);
  const roles = [...data.accounts].map(([uid]) => data.docs.get(`users/${uid}`).role);
  assert.deepEqual(roles.sort(), [
    'asisten',
    'asisten',
    'asisten',
    'aslab',
    'praktikan',
    'praktikan',
    'praktikan',
  ]);
  assert.deepEqual(
    [...data.accounts.values()].map(({ email }) => email),
    [
      'aslab@labsync.test',
      'asprak1@labsync.test',
      'asprak2@labsync.test',
      'asprak3@labsync.test',
      'mhs1@labsync.test',
      'mhs2@labsync.test',
      'mhs3@labsync.test',
    ],
  );
  assert.deepEqual([...new Set(data.passwords.values())], [demoPassword()]);
  assert.match(demoPassword(), /^[A-Za-z]+[^A-Za-z0-9\s]$/);
  const [firstClass, secondClass] = [...data.docs.entries()]
    .filter(([path]) => path.startsWith('classes/'))
    .map(([, row]) => row);
  assert.deepEqual(
    firstClass.asprakUids,
    demoAccounts.slice(1, 3).map(({ uid }) => uid),
  );
  assert.deepEqual(secondClass.asprakUids, [demoAccounts[3].uid]);
  assert.deepEqual([firstClass.activeStudentCount, secondClass.activeStudentCount], [1, 2]);
});

test('an optional demo login file shares one password across all accounts', () => {
  const folder = mkdtempSync(join(tmpdir(), 'labsync-demo-'));
  const file = join(folder, 'login.json');
  try {
    assert.throws(() => demoPassword(file), { code: 'ENOENT' });
    assert.equal(demoPassword(file, { create: true }), demoPassword());
    const credentials = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(
      Object.keys(credentials),
      demoAccounts.map(({ email }) => email),
    );
    assert.deepEqual([...new Set(Object.values(credentials))], [demoPassword()]);
    credentials[demoAccounts[0].email] = 'BedaYa!';
    writeFileSync(file, JSON.stringify(credentials));
    assert.throws(() => demoPassword(file), /satu password yang sama/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('seed stops before writing when a demo email already belongs to a different UID', async () => {
  const data = memory();
  data.accounts.set('existing-account', { uid: 'existing-account', email: 'asprak1@labsync.test' });
  await assert.rejects(seedDemo({ ...data, apply: true }), /asprak1@labsync.test sudah dipakai/);
  assert.deepEqual([...data.accounts.keys()], ['existing-account']);
  assert.equal(data.docs.size, 0);
});

test('demo reset preserves shared data and reseeds with zero recap counters', async () => {
  const data = memory();
  await seedDemo({ ...data, apply: true });
  const [classPath, classroom] = [...data.docs].find(([path]) => path.startsWith('classes/'));
  const classId = classPath.split('/')[1];
  const policy = data.docs.get('settings/practicumPolicy');
  data.docs.set('users/real', { role: 'aslab' });
  data.docs.set('sessions/real', {
    classId: 'real-class',
    recap: { present: 2, late: 1, excused: 0 },
  });
  data.docs.set('sessions/extra-demo', { classId, status: 'closed' });
  data.docs.set('attendances/demo', { classId, studentUid: demoAccounts[4].uid });
  data.docs.set(`pushTokens/${demoAccounts[0].uid}`, { enabled: true });
  assert.deepEqual(await resetDemo(data), { accounts: 7, documents: 22, applied: false });
  assert.equal(data.accounts.size, 7);
  assert.ok(data.docs.has('sessions/extra-demo'));
  data.docs.set('classes/linked', { classId: 'linked', courseId: classroom.courseId });
  await assert.rejects(resetDemo({ ...data, apply: true }), /masih dipakai kelas lain/);
  data.docs.delete('classes/linked');
  data.docs.set('attendances/real', { classId, studentUid: 'real' });
  await assert.rejects(resetDemo({ ...data, apply: true }), /praktikan di luar seed/);
  data.docs.delete('attendances/real');
  assert.deepEqual(await resetDemo({ ...data, apply: true }), {
    accounts: 7,
    documents: 22,
    applied: true,
  });
  assert.equal(data.accounts.size, 0);
  assert.deepEqual([...data.docs.keys()].sort(), [
    'sessions/real',
    'settings/practicumPolicy',
    'users/real',
  ]);
  assert.equal(data.docs.get('settings/practicumPolicy'), policy);
  assert.deepEqual(await resetDemo({ ...data, apply: true }), {
    accounts: 0,
    documents: 0,
    applied: true,
  });
  assert.equal((await seedDemo({ ...data, apply: true })).createdAccounts, 7);
  const session = data.docs.get(`sessions/${sessionId}`);
  assert.deepEqual(session.recap, { present: 0, late: 0, excused: 0 });
});

test('demo login reset accepts old and new fixture emails while keeping class identities', async () => {
  const data = memory();
  await seedDemo({ ...data, apply: true });
  const accounts = [...data.accounts.values()];
  const password = 'Katalog!';
  const old = accounts[0];
  const oldPath = `users/${old.uid}`;
  const oldEmail = `${old.uid}@example.invalid`;
  data.accounts.set(old.uid, { ...old, email: oldEmail });
  data.docs.set(oldPath, { ...data.docs.get(oldPath), email: oldEmail });
  const classEntry = [...data.docs].find(([path]) => path.startsWith('classes/'));
  await assert.rejects(resetDemoCredentials({ ...data, password: 'singkat' }), /karakter khusus/);
  assert.equal(data.accounts.get(old.uid).email, oldEmail);
  assert.deepEqual(await resetDemoCredentials({ ...data, password }), { updatedAccounts: 7 });
  assert.equal(data.accounts.get(old.uid).email, 'aslab@labsync.test');
  assert.equal(data.docs.get(oldPath).email, 'aslab@labsync.test');
  assert.equal(data.docs.get(classEntry[0]), classEntry[1]);
  assert.deepEqual([...new Set(data.passwords.values())], [password]);
  assert.deepEqual(await resetDemoCredentials({ ...data, password }), { updatedAccounts: 7 });
});

test('class ownership transfer is atomic for active contracts and preserves historical records', async () => {
  const { docs, db } = memory();
  for (const [key, value] of fixtures(Timestamp.now())) docs.set(key, value);
  const classId = classA;
  const classPath = `classes/${classId}`;
  const from = demoAccounts[0].uid;
  const to = 'target-aslab';
  docs.set(`users/${to}`, { role: 'aslab', accountStatus: 'active' });
  docs.set('sessions/history', { classId, status: 'closed', aslabUid: from });
  docs.set('attendances/history~student', { classId, aslabUid: from });
  assert.equal((await transferClass(db, { classId, from, to })).applied, false);
  assert.equal(docs.get(classPath).aslabUid, from);
  docs.set(classPath, { ...docs.get(classPath), activeStudentCount: 2 });
  await assert.rejects(transferClass(db, { classId, from, to, apply: true }), /Penghitung/);
  assert.equal(docs.get(classPath).aslabUid, from);
  docs.set(classPath, { ...docs.get(classPath), activeStudentCount: 1 });
  const result = await transferClass(db, { classId, from, to, apply: true });
  assert.deepEqual(result, { classId, enrollments: 1, sessions: 1, projections: 1, applied: true });
  assert.equal(docs.get(classPath).aslabUid, to);
  assert.equal(docs.get(classPath).assistantUid, from);
  assert.equal(docs.get('sessions/history').aslabUid, from);
  assert.equal(docs.get('attendances/history~student').aslabUid, from);
  assert.equal((await transferClass(db, { classId, from, to, apply: true })).applied, false);
});
