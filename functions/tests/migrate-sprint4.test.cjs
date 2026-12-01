'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Timestamp } = require('firebase-admin/firestore');
const { plan, verify, verifyFormat, writeChanges } = require('../scripts/migrate-sprint4.cjs');

const date = new Timestamp(1780000000, 123000);
const project = 'labsync-fixture';
const legacyPath = 'classes/class-a/sessions/session-a';

function fixture(overrides = {}) {
  const store = new Map(
    Object.entries({
      'users/manager': { role: 'aslab', accountStatus: 'active' },
      'users/assistant': { role: 'asisten', accountStatus: 'active' },
      'labs/lab-a': {
        name: 'Lab A',
        latitude: -7,
        longitude: 110,
        radiusMeters: 50,
        status: 'active',
      },
      'practicums/ppk': { name: 'PPK', createdAt: date },
      'classes/class-a': {
        name: 'Kelas A',
        practicumId: 'ppk',
        practicumName: 'PPK',
        assistantUid: 'assistant',
        timeZone: 'Asia/Jakarta',
        unfinishedSessionCount: 12,
        status: 'active',
      },
      [legacyPath]: {
        labId: 'lab-a',
        assistantUid: 'assistant',
        startsAt: date,
        endsAt: new Timestamp(date.seconds + 3600, date.nanoseconds),
        radiusMeters: 100,
        updatedAt: date,
        moduleTitle: 'Sesi A',
        room: 'Ruang A',
        status: 'open',
      },
      'enrollments/class-a~student': { classId: 'class-a', status: 'active' },
      'attendances/session-a~student': {
        classId: 'class-a',
        sessionId: 'session-a',
        radiusMeters: 50,
      },
      'permits/session-a~student-b': {
        classId: 'class-a',
        sessionId: 'session-a',
        status: 'pending',
      },
      'reviews/session-a~student': {
        classId: 'class-a',
        sessionId: 'session-a',
        text: 'Tetap tersimpan',
      },
      'reviewSummaries/session-a': { classId: 'class-a', totalSubmitted: 1 },
      'studentLookups/assistant': { count: 1 },
      ...overrides,
    }),
  );
  function snapshot(path) {
    return { ref: { path }, exists: store.has(path), data: () => store.get(path) };
  }
  function list(match) {
    return { get: async () => ({ docs: [...store.keys()].filter(match).map(snapshot) }) };
  }
  return {
    store,
    doc: (path) => ({ path, get: async () => snapshot(path) }),
    collection: (name) =>
      list((path) => path.split('/').length === 2 && path.startsWith(name + '/')),
    collectionGroup: (name) => list((path) => path.split('/').at(-2) === name),
    runTransaction: async (run) => {
      const changes = [];
      await run({
        getAll: async (...refs) => refs.map(({ path }) => snapshot(path)),
        set: ({ path }, data) => changes.push(() => store.set(path, data)),
        delete: ({ path }) => changes.push(() => store.delete(path)),
      });
      changes.forEach((apply) => apply());
    },
  };
}

test('migration plans without writing, preserves linked IDs and history, and safely retries', async () => {
  const db = fixture();
  const manifest = await plan(db, project, {}, date);
  assert.equal(db.store.has('sessions/session-a'), false);
  assert.deepEqual(manifest.issues, []);
  verifyFormat(manifest, project);
  await writeChanges(db, manifest, 'apply');
  await writeChanges(db, manifest, 'apply');
  await verify(db, manifest);

  const session = db.store.get('sessions/session-a');
  assert.equal(session.classId, 'class-a');
  assert.equal(session.pendingPermitCount, 1);
  assert.equal(session.radiusMeters, undefined);
  assert.ok(session.startsAt.isEqual(date));
  assert.equal(db.store.get('classes/class-a').unfinishedSessionCount, 1);
  assert.equal(db.store.get('classes/class-a').activeStudentCount, 1);
  assert.deepEqual(db.store.get('classes/class-a').asprakUids, []);
  assert.equal(db.store.get('classes/class-a').practicumId, undefined);
  assert.equal(db.store.get('labs/lab-a').radiusMeters, undefined);
  assert.equal(db.store.get('attendances/session-a~student').radiusMeters, 50);
  assert.equal(db.store.get('settings/practicumPolicy').radiusMeters, 30);
  assert.equal(db.store.get('labSchedules/session-a').aslabUid, 'manager');

  await writeChanges(db, manifest, 'cleanup');
  await writeChanges(db, manifest, 'cleanup');
  assert.equal(db.store.has(legacyPath), false);
  assert.equal(db.store.has('studentLookups/assistant'), false);
  assert.equal(db.store.has('practicums/ppk'), false);
  assert.equal(db.store.get('reviews/session-a~student').text, 'Tetap tersimpan');
  assert.equal(db.store.get('reviewSummaries/session-a').totalSubmitted, 1);
  await verify(db, manifest, { cleanupAllowed: true });
  await writeChanges(db, manifest, 'restore');
  assert.equal(db.store.has('sessions/session-a'), false);
  assert.equal(db.store.has(legacyPath), true);
  assert.equal(db.store.get('labs/lab-a').radiusMeters, 50);
});

test('migration reports root collisions, refuses stale sources, and fences cleanup paths', async () => {
  const collision = await plan(
    fixture({ 'sessions/session-a': { classId: 'other' } }),
    project,
    {},
    date,
  );
  assert.ok(collision.issues.some(({ path }) => path === 'sessions/session-a'));
  assert.throws(() => verifyFormat(collision, project), /Selesaikan konflik/);

  const db = fixture();
  const manifest = await plan(db, project, {}, date);
  assert.throws(() => verifyFormat(manifest, 'wrong-project'), /project/);
  assert.throws(
    () => verifyFormat({ ...manifest, cleanup: [{ path: 'users/assistant' }] }, project),
    /di luar koleksi/,
  );
  db.store.set(legacyPath, { ...db.store.get(legacyPath), moduleTitle: 'Ubah setelah plan' });
  await assert.rejects(writeChanges(db, manifest, 'apply'), /Data sumber berubah/);
  assert.equal(db.store.has('sessions/session-a'), false);
});

test('migration stops when a legacy session is created after planning', async () => {
  const db = fixture();
  const manifest = await plan(db, project, {}, date);
  db.store.set('classes/class-a/sessions/new-session', db.store.get(legacyPath));
  await assert.rejects(writeChanges(db, manifest, 'apply'), /Data sumber baru/);
  assert.equal(db.store.has('sessions/session-a'), false);
});
