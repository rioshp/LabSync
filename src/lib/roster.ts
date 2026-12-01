import {
  doc,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
} from '@react-native-firebase/firestore';

import { firebaseErrorCode } from './firebase-error';
import { firestoreSession, readId, readNim, readText } from './firestore-input';

export type StudentCandidate = { studentUid: string; displayName: string; nim: string };

export async function lookupStudent(fields: Record<string, unknown>) {
  const { db } = await firestoreSession();
  const nim = readNim(fields.nim);
  const empty = { studentUid: null, displayName: null, nim: null };
  const key = (await getDocFromServer(doc(db, 'studentKeys', nim))).data();
  if (!key) return empty;

  const studentUid = readId(key.studentUid, 'Peserta');
  try {
    const student = (await getDocFromServer(doc(db, 'users', studentUid))).data();
    if (
      student?.role === 'praktikan' &&
      student.accountStatus === 'active' &&
      student.nim === nim
    ) {
      return { studentUid, displayName: student.displayName, nim };
    }
    return empty;
  } catch (error) {
    if (firebaseErrorCode(error) === 'permission-denied') return empty;
    throw error;
  }
}

export async function changeEnrollment(
  action: 'addStudent' | 'removeStudent',
  fields: Record<string, unknown>,
) {
  const { db, uid } = await firestoreSession();
  const classId = readId(fields.classId, 'Kelas');
  const studentUid = readId(fields.studentUid, 'Peserta');
  const classRef = doc(db, 'classes', classId);
  const id = `${classId}~${studentUid}`;
  const ref = doc(db, 'enrollments', id);

  return runTransaction(db, async (tx) => {
    const parent = (await tx.get(classRef)).data();
    if (parent?.aslabUid !== uid || parent.status !== 'active')
      throw new Error('Kelas aktif tidak dapat dikelola.');
    const existing = (await tx.get(ref)).data();
    const timestamp = serverTimestamp();
    if (action === 'removeStudent') {
      if (!existing) throw new Error('Peserta tidak ditemukan dalam kelas.');
      if (existing.status === 'removed') return { removed: false };
      tx.update(ref, { status: 'removed', removedAt: timestamp, updatedAt: timestamp });
    } else {
      if (existing?.status === 'active') return { studentUid, added: false };
      const { displayName, nim } = (await tx.get(doc(db, 'users', studentUid))).data() ?? {};
      tx.set(ref, {
        classId,
        labId: parent.labId,
        aslabUid: uid,
        assistantUid: parent.assistantUid,
        studentUid,
        studentNameSnapshot: readText(displayName, 'Nama peserta', 1, 100),
        nimSnapshot: readNim(nim),
        status: 'active',
        joinedAt: timestamp,
        updatedAt: timestamp,
        removedAt: null,
      });
    }
    tx.update(classRef, {
      activeStudentCount: parent.activeStudentCount + (action === 'removeStudent' ? -1 : 1),
      lastEnrollmentChangeId: id,
      updatedAt: timestamp,
    });
    return action === 'removeStudent' ? { removed: true } : { studentUid, added: true };
  });
}
