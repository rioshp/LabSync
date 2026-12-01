'use strict';

const { parseArgs } = require('node:util');
const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const { accounts, fixtures, recognizedEmail } = require('./seed-sprint4.cjs');

const classCollections = [
  'enrollments', 'sessions', 'labSchedules', 'attendances', 'permits', 'reviews', 'reviewSummaries', 'fines',
];

function assertFixture(path, actual, expected, account) {
  const keys = ['role', 'nim', 'studentUid', 'assistantUid', 'classId', 'sessionId'];
  const sameIdentity = keys.every((key) => !(key in expected) || actual[key] === expected[key]);
  if (!sameIdentity || (account && !recognizedEmail(account, actual.email)))
    throw new Error(`Identitas data demo tidak cocok: ${path}.`);
}

async function deleteSprint4Seed({ auth, db, apply = false }) {
  const seed = [...fixtures(Timestamp.now())].filter(([path]) => path !== 'settings/practicumPolicy');
  const accountsByPath = new Map(accounts.map((account) => [`users/${account.uid}`, account]));
  const demoUids = new Set(accounts.map(({ uid }) => uid));
  const classes = new Set(seed.filter(([path]) => path.startsWith('classes/')).map(([path]) => path.split('/')[1]));
  const authUids = [];
  for (const account of accounts) {
    const user = await auth.getUser(account.uid).catch((error) => {
      if (error.code !== 'auth/user-not-found') throw error;
      return null;
    });
    if (!user) continue;
    if (!recognizedEmail(account, user.email) || user.providerData?.some(({ providerId }) => providerId !== 'password'))
      throw new Error(`Identitas akun demo tidak cocok: ${account.uid}.`);
    authUids.push(account.uid);
  }

  const documents = await db.runTransaction(async (tx) => {
    const targets = new Map();
    const existing = await tx.getAll(...seed.map(([path]) => db.doc(path)));
    for (const [index, [path, expected]] of seed.entries()) {
      const snapshot = existing[index];
      if (!snapshot.exists) continue;
      const data = snapshot.data();
      assertFixture(path, data, expected, accountsByPath.get(path));
      if (path.startsWith('classes/') && (data.courseId !== expected.courseId || data.labId !== expected.labId))
        throw new Error(`Kelas demo masih menunjuk ke master lain: ${path}.`);
      targets.set(path, snapshot.ref);
    }
    for (const [path] of seed) {
      const [collection, id] = path.split('/');
      if (collection !== 'courses' && collection !== 'labs') continue;
      const field = collection === 'courses' ? 'courseId' : 'labId';
      const references = await tx.get(db.collection('classes').where(field, '==', id));
      if (references.docs.some((row) => !classes.has(row.id)))
        throw new Error(`Master demo masih dipakai kelas lain: ${path}.`);
    }
    for (const classId of classes) {
      const payments = await tx.get(db.collection('payments').where('classId', '==', classId));
      if (!payments.empty) throw new Error(`Kelas demo masih memiliki catatan pembayaran: ${classId}.`);
      for (const collection of classCollections) {
        const snapshot = await tx.get(db.collection(collection).where('classId', '==', classId));
        for (const row of snapshot.docs) {
          const data = row.data();
          if (data.studentUid && !demoUids.has(data.studentUid))
            throw new Error(`Kelas demo memiliki data praktikan di luar seed: ${collection}/${row.id}.`);
          targets.set(`${collection}/${row.id}`, row.ref);
        }
      }
    }
    const tokens = await tx.getAll(...accounts.map(({ uid }) => db.doc(`pushTokens/${uid}`)));
    for (const token of tokens) if (token.exists) targets.set(`pushTokens/${token.id}`, token.ref);
    if (targets.size > 500) throw new Error('Reset demo melebihi batas 500 dokumen dalam satu transaksi.');
    if (apply) for (const ref of targets.values()) tx.delete(ref);
    return targets.size;
  });
  if (apply) {
    for (const uid of authUids) {
      await auth.deleteUser(uid).catch((error) => {
        if (error.code !== 'auth/user-not-found') throw error;
      });
    }
  }
  return { accounts: authUids.length, documents, applied: apply };
}

async function main() {
  const { values } = parseArgs({ options: {
    project: { type: 'string' }, apply: { type: 'boolean' }, 'confirm-project': { type: 'string' },
  } });
  const { project, apply } = values;
  if (!project || (apply && values['confirm-project'] !== project))
    throw new Error('Gunakan --project ID. Untuk menghapus, tambahkan --apply --confirm-project ID.');
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST)
    throw new Error('Pilih proyek Firebase eksplisit.');
  const app = initializeApp({ projectId: project, credential: applicationDefault() });
  console.log(JSON.stringify(await deleteSprint4Seed({ auth: getAuth(app), db: getFirestore(app), apply })));
}

if (require.main === module) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}

module.exports = { deleteSprint4Seed };
