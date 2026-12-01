import { doc, runTransaction, serverTimestamp } from '@react-native-firebase/firestore';

import { createId, firestoreSession, readId, readText } from './firestore-input';

export type ManagedClass = {
  id: string;
  name: string;
  courseId: string;
  courseName: string;
  labId: string;
  labName: string;
  timeZone: string;
  status: 'active' | 'archived';
  aslabUid: string;
  asprakUids: string[];
  activeStudentCount: number;
  unfinishedSessionCount: number;
};

export function readTimeZone(value: unknown) {
  const timeZone = readText(value ?? 'Asia/Jakarta', 'Zona waktu', 1, 100);
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(0);
  } catch {
    throw new Error('Masukkan zona waktu IANA yang valid, misalnya Asia/Jakarta.');
  }
  return timeZone;
}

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
    if (archiving && existing?.status === 'archived') return { id };
    if (existing && existing.status !== 'active') throw new Error('Kelas sudah diarsipkan.');
    if (archiving && existing?.unfinishedSessionCount !== 0)
      throw new Error('Selesaikan atau batalkan semua sesi sebelum mengarsipkan kelas.');

    const name = archiving ? existing?.name : readText(fields.name, 'Nama kelas', 1, 100);
    const timeZone = archiving ? existing?.timeZone : readTimeZone(fields.timeZone);
    const courseId = readId(fields.courseId ?? existing?.courseId, 'Mata kuliah');
    const labId = readId(fields.labId ?? existing?.labId, 'Laboratorium');
    if (!archiving && existing && existing.labId !== labId && existing.unfinishedSessionCount !== 0)
      throw new Error('Selesaikan sesi aktif sebelum mengubah ruangan kelas.');
    const details = { name, timeZone, courseId, labId };
    if (creating && existing) {
      if (Object.entries(details).every(([key, value]) => existing[key] === value)) return { id };
      throw new Error('Permintaan ini sudah dipakai. Buka kembali formulir kelas.');
    }

    // Update each affected master in the same transaction as the class.
    const masters = await Promise.all(
      (
        [
          ['courses', existing?.courseId, courseId],
          ['labs', existing?.labId, labId],
        ] as const
      ).map(async ([collection, previous, next]) => {
        const nextRef = doc(db, collection, next);
        const nextDoc = (await tx.get(nextRef)).data();
        if (!nextDoc || (!archiving && nextDoc.status !== 'active'))
          throw new Error('Pilih mata kuliah dan laboratorium aktif.');
        if (collection === 'courses' && previous !== next && nextDoc.aslabUid !== uid)
          throw new Error('Pilih mata kuliah yang kamu kelola.');
        const changes = [];
        if (archiving) {
          changes.push({ ref: nextRef, data: nextDoc, step: -1 });
        } else if (previous !== next) {
          changes.push({ ref: nextRef, data: nextDoc, step: 1 });
          if (previous) {
            const oldRef = doc(db, collection, previous);
            const old = (await tx.get(oldRef)).data();
            if (!old) throw new Error('Referensi kelas sebelumnya tidak ditemukan.');
            changes.push({ ref: oldRef, data: old, step: -1 });
          }
        }
        return { next: nextDoc, changes };
      }),
    );
    const timestamp = serverTimestamp();
    for (const master of masters.flatMap(({ changes }) => changes)) {
      const count = master.data.activeClassCount;
      if (!Number.isSafeInteger(count) || count + master.step < 0)
        throw new Error('Penghitung kelas aktif belum sesuai. Hubungi pengelola data.');
      tx.update(master.ref, {
        activeClassCount: count + master.step,
        lastClassChangeId: id,
        updatedAt: timestamp,
      });
    }
    if (archiving) {
      tx.update(ref, { status: 'archived', archivedAt: timestamp, updatedAt: timestamp });
      return { id };
    }
    const changes = {
      ...details,
      courseName: masters[0].next.name,
      practicumName: masters[0].next.name,
      labName: masters[1].next.name,
      updatedAt: timestamp,
    };
    if (creating) {
      tx.set(ref, {
        ...changes,
        aslabUid: uid,
        assistantUid: uid,
        asprakUids: [],
        activeStudentCount: 0,
        unfinishedSessionCount: 0,
        openSessionCount: 0,
        status: 'active',
        createdAt: timestamp,
        archivedAt: null,
      });
    } else {
      tx.update(ref, changes);
    }
    return { id };
  });
}
