import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where,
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

export async function lookupStudentByName(value: string): Promise<StudentCandidate[]> {
  const { db, uid } = await firestoreSession();
  const name = readText(value, 'Nama lengkap', 1, 100);
  await updateDoc(doc(db, 'users', uid), {
    studentLookupName: name,
    studentLookupAt: serverTimestamp(),
  });
  const snapshot = await getDocsFromServer(
    query(
      collection(db, 'users'),
      where('role', '==', 'praktikan'),
      where('accountStatus', '==', 'active'),
      where('displayName', '==', name),
      limit(10),
    ),
  );
  return snapshot.docs.map((item) => {
    const { displayName, nim } = item.data();
    return { studentUid: item.id, displayName, nim };
  });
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

export async function transferStudent(from: string, to: string, studentId: string) {
  const { db, uid } = await firestoreSession();
  if (from === to) throw new Error('Pilih kelas tujuan yang berbeda.');
  const studentUid = readId(studentId, 'Praktikan');
  const sourceClass = doc(db, 'classes', readId(from, 'Kelas asal'));
  const targetClass = doc(db, 'classes', readId(to, 'Kelas tujuan'));
  const sourceId = `${from}~${studentUid}`;
  const targetId = `${to}~${studentUid}`;
  const source = doc(db, 'enrollments', sourceId);
  const target = doc(db, 'enrollments', targetId);
  return runTransaction(db, async (tx) => {
    const fromClass = (await tx.get(sourceClass)).data();
    const toClass = (await tx.get(targetClass)).data();
    if (
      fromClass?.aslabUid !== uid ||
      toClass?.aslabUid !== uid ||
      fromClass.status !== 'active' ||
      toClass.status !== 'active'
    )
      throw new Error('Kedua kelas harus aktif dan kamu kelola.');
    const previous = (await tx.get(source)).data();
    const destination = (await tx.get(target)).data();
    if (
      destination?.status === 'active' &&
      previous?.status === 'removed' &&
      previous.transferredToClassId === to &&
      destination.transferredFromClassId === from
    )
      return;
    if (previous?.status !== 'active') throw new Error('Praktikan tidak aktif di kelas asal.');
    if (destination?.status === 'active') throw new Error('Praktikan sudah aktif di kelas tujuan.');
    const profile = (await tx.get(doc(db, 'users', studentUid))).data();
    if (profile?.role !== 'praktikan' || profile.accountStatus !== 'active')
      throw new Error('Praktikan tidak aktif.');
    const timestamp = serverTimestamp();
    tx.update(source, {
      status: 'removed',
      removedAt: timestamp,
      updatedAt: timestamp,
      transferredToClassId: to,
    });
    tx.set(target, {
      classId: to,
      labId: toClass.labId,
      aslabUid: uid,
      assistantUid: toClass.assistantUid,
      studentUid,
      studentNameSnapshot: profile.displayName,
      nimSnapshot: profile.nim,
      status: 'active',
      joinedAt: timestamp,
      updatedAt: timestamp,
      removedAt: null,
      transferredFromClassId: from,
    });
    tx.update(sourceClass, {
      activeStudentCount: fromClass.activeStudentCount - 1,
      lastEnrollmentChangeId: sourceId,
      updatedAt: timestamp,
    });
    tx.update(targetClass, {
      activeStudentCount: toClass.activeStudentCount + 1,
      lastEnrollmentChangeId: targetId,
      updatedAt: timestamp,
    });
  });
}
