import { doc, runTransaction, serverTimestamp } from '@react-native-firebase/firestore';

import { createId, firestoreSession, readId, readText } from './firestore-input';

export async function changeClass(
  action: 'createClass' | 'updateClass' | 'archiveClass',
  fields: Record<string, unknown>,
) {
  const { db, uid } = await firestoreSession();
  const creating = action === 'createClass';
  const archiving = action === 'archiveClass';
  const id = creating ? createId(uid, fields.requestId) : readId(fields.classId, 'Kelas');
  const ref = doc(db, 'classes', id);

  return runTransaction(db, async (tx) => {
    const existing = (await tx.get(ref)).data();
    if (existing && existing.aslabUid !== uid) throw new Error('Kelas tidak dapat dikelola.');
    if (!creating && !existing) throw new Error('Kelas tidak ditemukan.');
    if (archiving && existing?.status === 'archived') return { archived: true };
    if (existing && existing.status !== 'active') throw new Error('Kelas sudah diarsipkan.');
    const timestamp = serverTimestamp();
    if (archiving) {
      if (existing?.unfinishedSessionCount !== 0)
        throw new Error('Selesaikan atau batalkan semua sesi sebelum mengarsipkan kelas.');
      tx.update(ref, { status: 'archived', archivedAt: timestamp, updatedAt: timestamp });
      return { archived: true };
    }

    const name = readText(fields.name, 'Nama kelas', 1, 100);
    const timeZone = readText(fields.timeZone, 'Zona waktu', 1, 100);
    try {
      new Intl.DateTimeFormat('en', { timeZone }).format(0);
    } catch {
      throw new Error('Masukkan zona waktu IANA yang valid, misalnya Asia/Jakarta.');
    }
    const courseId = readId(fields.courseId ?? existing?.courseId, 'Mata kuliah');
    const labId = readId(fields.labId ?? existing?.labId, 'Laboratorium');
    const details = { name, timeZone, courseId, labId };
    if (creating && existing) {
      if (Object.entries(details).every(([key, value]) => existing[key] === value)) return { id };
      throw new Error('Permintaan ini sudah dipakai. Buka kembali formulir kelas.');
    }
    const course = (await tx.get(doc(db, 'courses', courseId))).data();
    const lab = (await tx.get(doc(db, 'labs', labId))).data();
    if (course?.status !== 'active' || course.aslabUid !== uid || lab?.status !== 'active')
      throw new Error('Pilih mata kuliah dan laboratorium aktif.');
    const changes = {
      ...details,
      courseName: course.name,
      practicumName: course.name,
      labName: lab.name,
      updatedAt: timestamp,
    };
    if (!creating) {
      tx.update(ref, changes);
      return { updated: true };
    }
    tx.set(ref, {
      ...changes,
      aslabUid: uid,
      assistantUid: uid,
      asprakUids: [],
      activeStudentCount: 0,
      unfinishedSessionCount: 0,
      status: 'active',
      createdAt: timestamp,
      archivedAt: null,
    });
    return { id };
  });
}
