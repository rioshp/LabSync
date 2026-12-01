'use strict';

const { parseArgs } = require('node:util');
const { applicationDefault, initializeApp } = require('firebase-admin/app');
const { FieldValue, getFirestore } = require('firebase-admin/firestore');

const activeAslab = (profile) => profile?.role === 'aslab' && profile.accountStatus === 'active';

async function transferClass(db, { classId, from, to, apply }) {
  if (![classId, from, to].every((value) => value && !value.includes('/')) || from === to)
    throw new Error('Kelas dan kedua UID Aslab harus valid dan berbeda.');
  const classroom = db.doc(`classes/${classId}`);
  return db.runTransaction(async (tx) => {
    const [classDoc, owner, destination] = await tx.getAll(
      classroom,
      db.doc(`users/${from}`),
      db.doc(`users/${to}`),
    );
    const data = classDoc.data();
    if (!activeAslab(owner.data()) || !activeAslab(destination.data()))
      throw new Error('Kedua akun harus merupakan Aslab aktif.');
    if (data?.status !== 'active' || (data.aslabUid !== from && data.aslabUid !== to))
      throw new Error('Kelas aktif tidak berada dalam pengelolaan Aslab asal.');
    const [enrollments, sessions] = await Promise.all([
      tx.get(
        db
          .collection('enrollments')
          .where('classId', '==', classId)
          .where('status', '==', 'active'),
      ),
      tx.get(
        db
          .collection('sessions')
          .where('classId', '==', classId)
          .where('status', 'in', ['scheduled', 'open']),
      ),
    ]);
    if (
      data.activeStudentCount !== enrollments.size ||
      data.unfinishedSessionCount !== sessions.size
    )
      throw new Error(
        'Penghitung kelas berbeda dari data aktif. Periksa data sebelum alih kelola.',
      );
    if (1 + enrollments.size + 2 * sessions.size > 400)
      throw new Error('Kelas melampaui batas satu transaksi alih kelola.');
    const projections = sessions.empty
      ? []
      : await tx.getAll(...sessions.docs.map((session) => db.doc(`labSchedules/${session.id}`)));
    const expected = data.aslabUid;
    for (const record of [...enrollments.docs, ...sessions.docs, ...projections]) {
      const value = record.data();
      if (value?.classId !== classId || value.aslabUid !== expected)
        throw new Error('Rujukan aktif tidak konsisten dengan pengelola kelas.');
    }
    const summary = {
      classId,
      enrollments: enrollments.size,
      sessions: sessions.size,
      projections: projections.length,
    };
    if (!apply || expected === to) return { ...summary, applied: false };
    const updatedAt = FieldValue.serverTimestamp();
    for (const ref of [
      classroom,
      ...enrollments.docs.map((item) => item.ref),
      ...sessions.docs.map((item) => item.ref),
      ...projections.map((item) => item.ref),
    ]) {
      tx.update(ref, { aslabUid: to, updatedAt });
    }
    return { ...summary, applied: true };
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      class: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      apply: { type: 'boolean' },
      'confirm-project': { type: 'string' },
    },
  });
  const { project, from, to, apply } = values;
  if (!project || (apply && values['confirm-project'] !== project))
    throw new Error(
      'Gunakan --project ID --class ID --from UID --to UID. Untuk simpan, tambahkan --apply --confirm-project ID.',
    );
  if (process.env.FIRESTORE_EMULATOR_HOST)
    throw new Error('Aksi ini memakai proyek Firebase yang disebutkan secara eksplisit.');
  const app = initializeApp({ projectId: project, credential: applicationDefault() });
  console.log(await transferClass(getFirestore(app), { classId: values.class, from, to, apply }));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { transferClass };
