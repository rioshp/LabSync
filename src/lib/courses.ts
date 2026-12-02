import { doc, runTransaction, serverTimestamp } from '@react-native-firebase/firestore';

import { createId, firestoreSession, readId, readText } from './firestore-input';

export type Course = {
  id: string;
  name: string;
  code?: string;
  aslabUid: string;
  status: 'active' | 'archived';
};

export async function changeCourse(
  action: 'createCourse' | 'updateCourse' | 'archiveCourse',
  fields: Record<string, unknown>,
) {
  const { db, uid } = await firestoreSession();
  const creating = action === 'createCourse';
  const archiving = action === 'archiveCourse';
  const id = creating ? createId(uid, fields.requestId) : readId(fields.courseId, 'Mata kuliah');
  const ref = doc(db, 'courses', id);
  const details = archiving
    ? null
    : {
        name: readText(fields.name, 'Mata kuliah', 1, 100).replace(/\s+/g, ' '),
        code: readText(fields.code ?? '', 'Kode mata kuliah', 0, 30),
      };

  return runTransaction(db, async (tx) => {
    const existing = (await tx.get(ref)).data();
    if (existing && existing.aslabUid !== uid) throw new Error('Mata kuliah tidak dapat dikelola.');
    if (creating && existing) {
      if (details?.name === existing.name && details?.code === existing.code) return { id };
      throw new Error('Permintaan ini sudah dipakai. Buka kembali formulir.');
    }
    if (!creating && !existing) throw new Error('Mata kuliah tidak ditemukan.');
    if (existing?.status === 'archived') {
      if (archiving) return { id };
      throw new Error('Mata kuliah sudah diarsipkan.');
    }
    const timestamp = serverTimestamp();
    if (creating) {
      tx.set(ref, {
        ...details,
        aslabUid: uid,
        status: 'active',
        activeClassCount: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
        archivedAt: null,
      });
    } else if (archiving) {
      if (existing?.activeClassCount !== 0)
        throw new Error('Mata kuliah masih dipakai kelas aktif.');
      tx.update(ref, { status: 'archived', archivedAt: timestamp, updatedAt: timestamp });
    } else {
      tx.update(ref, { ...details, updatedAt: timestamp });
    }
    return { id };
  });
}
