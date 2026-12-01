'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fixtures, resetDemoCredentials, seedSprint4 } = require('../scripts/seed-sprint4.cjs');
const { transferClass } = require('../scripts/transfer-aslab.cjs');
const { Timestamp } = require('firebase-admin/firestore');

function memory() {
  const docs = new Map();
  const accounts = new Map();
  const auth = {
    getUser: async (uid) => {
      if (!accounts.has(uid)) throw Object.assign(new Error('missing'), { code: 'auth/user-not-found' });
      return accounts.get(uid);
    },
    createUser: async ({ password: _secret, ...account }) => accounts.set(account.uid, account),
    updateUser: async (uid, { password: _secret, ...changes }) => accounts.set(uid, { ...accounts.get(uid), ...changes }),
  };
  const snapshot = (ref) => ({
    ref, id: ref.split('/').at(-1), exists: docs.has(ref), data: () => docs.get(ref),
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
          const selected = [...docs.keys()].filter((key) => key.startsWith(name + '/') &&
            filters.every(([field, op, value]) => op === 'in' ? value.includes(docs.get(key)[field]) : docs.get(key)[field] === value))
            .map(snapshot);
          return { docs: selected, size: selected.length, empty: selected.length === 0 };
        },
      };
      return query;
    },
    runTransaction: async (run) => {
      const writes = [];
      const result = await run({
        getAll: async (...refs) => refs.map(snapshot),
        get: async (query) => query.evaluate(),
        create: (ref, data) => writes.push(() => docs.set(ref, data)),
        update: (ref, data) => writes.push(() => docs.set(ref, { ...docs.get(ref), ...data })),
      });
      writes.forEach((apply) => apply());
      return result;
    },
  };
  return { docs, accounts, auth, db };
}

test('seed is additive, idempotent, and verifies explicit Asprak assignments', async () => {
  const data = memory();
  const now = Timestamp.fromMillis(1770000000000);
  const policy = { radiusMeters: 45, gracePeriodMinutes: 15, fineAmount: 10000 };
  data.docs.set('settings/practicumPolicy', policy);
  const preview = await seedSprint4({ ...data, now });
  assert.equal(preview.missingAccounts, 7);
  assert.equal(data.accounts.size, 0);
  const applied = await seedSprint4({ ...data, now, apply: true });
  assert.equal(applied.createdAccounts, 7);
  assert.equal(applied.createdDocuments, 16);
  assert.deepEqual(data.docs.get('settings/practicumPolicy'), policy);
  assert.equal((await seedSprint4({ ...data, now, apply: true })).createdDocuments, 0);
  const [firstClass] = [...data.docs.entries()].filter(([path]) => path.startsWith('classes/')).map(([, row]) => row);
  assert.equal(firstClass.asprakUids.length, 2);
  assert.equal(data.accounts.get('labsync-s4-demo-aslab-a').email, 'aslab1@labsync.test');
});

test('demo login reset accepts old and new fixture emails while keeping class identities', async () => {
  const data = memory();
  await seedSprint4({ ...data, apply: true });
  const accounts = [...data.accounts.values()];
  const passwords = Object.fromEntries(accounts.map(({ email }) => [email, 'Kata-Contoh-Tes-123456']));
  const old = accounts[0];
  const oldPath = `users/${old.uid}`;
  const oldEmail = `${old.uid}@example.invalid`;
  data.accounts.set(old.uid, { ...old, email: oldEmail });
  data.docs.set(oldPath, { ...data.docs.get(oldPath), email: oldEmail });
  const classEntry = [...data.docs].find(([path]) => path.startsWith('classes/'));
  await assert.rejects(resetDemoCredentials({ ...data, passwords: {} }), /tidak cocok/);
  assert.equal(data.accounts.get(old.uid).email, oldEmail);
  assert.deepEqual(await resetDemoCredentials({ ...data, passwords }), { updatedAccounts: 7 });
  assert.equal(data.accounts.get(old.uid).email, 'aslab1@labsync.test');
  assert.equal(data.docs.get(oldPath).email, 'aslab1@labsync.test');
  assert.equal(data.docs.get(classEntry[0]), classEntry[1]);
  assert.deepEqual(await resetDemoCredentials({ ...data, passwords }), { updatedAccounts: 7 });
});

test('class ownership transfer is atomic for active contracts and preserves historical records', async () => {
  const { docs, db } = memory();
  for (const [key, value] of fixtures(Timestamp.now())) docs.set(key, value);
  const classPath = [...docs.keys()].find((path) => path.startsWith('classes/') && path.endsWith('c1'));
  const classId = classPath.split('/')[1];
  const from = 'labsync-s4-demo-aslab-a';
  const to = 'labsync-s4-demo-aslab-b';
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
