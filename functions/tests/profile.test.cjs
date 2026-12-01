'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { provisionStaff } = require('../scripts/profile.cjs');

function mockFirestore(data = {}, hasHistory = false) {
  const documents = new Map(Object.entries(data));
  const collection = (name) => ({
    doc: (id) => name + '/' + id,
    where: () => ({ limit: () => ({ history: true }) }),
  });
  return {
    documents,
    collection,
    runTransaction: (run) =>
      run({
        get: async (ref) =>
          ref.history ? { empty: !hasHistory } : { data: () => documents.get(ref) },
        create: (ref, value) => documents.set(ref, value),
        update: (ref, value) => documents.set(ref, { ...documents.get(ref), ...value }),
        delete: (ref) => documents.delete(ref),
      }),
  };
}

const account = {
  uid: 'staff',
  email: 'StAff@example.test',
  emailVerified: true,
  displayName: 'Staff',
};

test('provisioning verifies staff email and preserves an idempotent profile', async () => {
  const db = mockFirestore();
  await assert.rejects(
    provisionStaff(db, { ...account, emailVerified: false }, 'aslab'),
    /terverifikasi/,
  );
  assert.equal(await provisionStaff(db, account, 'aslab'), true);
  assert.equal(await provisionStaff(db, account, 'aslab'), false);
  const profile = db.documents.get('users/staff');
  assert.equal(profile.role, 'aslab');
  assert.equal(profile.nim, null);
  assert.equal(profile.email, 'staff@example.test');
});

test('converting a student preserves history and removes only the account’s old NIM claim', async () => {
  const before = {
    'users/staff': { role: 'praktikan', accountStatus: 'active', nim: '1234' },
    'studentKeys/1234': { studentUid: account.uid },
  };
  const blocked = mockFirestore(before, true);
  await assert.rejects(provisionStaff(blocked, account, 'aslab'), /catatan akademik/);
  assert.equal(blocked.documents.get('users/staff').role, 'praktikan');
  assert.equal(blocked.documents.has('studentKeys/1234'), true);

  const db = mockFirestore(before);
  assert.equal(await provisionStaff(db, account, 'aslab'), true);
  assert.equal(db.documents.get('users/staff').role, 'aslab');
  assert.equal(db.documents.get('users/staff').email, 'staff@example.test');
  assert.equal(db.documents.has('studentKeys/1234'), false);
});

test('syncEmails backfills staff across pages and leaves existing addresses intact', async (context) => {
  const { syncEmails } = require('../scripts/profile.cjs');
  const rows = Object.fromEntries(
    Array.from({ length: 102 }, (_, index) => [
      `users/staff-${index}`,
      {
        role: index % 2 === 0 ? 'asisten' : 'aslab',
        ...(index === 0 ? { email: 'existing@example.test' } : {}),
      },
    ]),
  );
  rows['users/student'] = { role: 'praktikan' };
  const db = mockFirestore(rows);
  let reads = 0;
  db.collection = () => ({
    where: (_field, _operator, roles) => ({
      limit: (limit) => {
        let offset = 0;
        const query = {
          startAfter: (cursor) => {
            offset = cursor.index + 1;
            return query;
          },
          get: async () => {
            const docs = [...db.documents]
              .filter(([, profile]) => roles.includes(profile.role))
              .slice(offset, offset + limit)
              .map(([ref, data], index) => ({
                id: ref.split('/')[1],
                ref,
                index: offset + index,
                get: (field) => data[field],
              }));
            return { docs, size: docs.length };
          },
        };
        return query;
      },
    }),
  });
  context.mock.method(console, 'log', () => {});
  const auth = {
    getUser: async (uid) => {
      reads += 1;
      return { email: `${uid.toUpperCase()}@example.test`, emailVerified: true };
    },
  };

  await syncEmails(db, auth);
  await syncEmails(db, auth);
  assert.equal(reads, 101);
  assert.equal(db.documents.get('users/staff-0').email, 'existing@example.test');
  assert.equal(db.documents.get('users/staff-101').email, 'staff-101@example.test');
  assert.equal(db.documents.get('users/student').email, undefined);
});
