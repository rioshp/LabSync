import {
  collection,
  doc,
  getDocsFromServer,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from '@react-native-firebase/firestore';

import { firestoreSession, readId } from './firestore-input';

export type Staff = { uid: string; displayName: string; email: string };

export function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

export async function lookupStaff(role: 'asisten' | 'aslab', email?: string): Promise<Staff[]> {
  const { db } = await firestoreSession();
  const normalized = email === undefined ? undefined : normalizeEmail(email);
  if (normalized !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized))
    throw new Error('Format email tidak valid.');
  const snapshot = await getDocsFromServer(
    query(
      collection(db, 'users'),
      where('role', '==', role),
      where('accountStatus', '==', 'active'),
      ...(normalized ? [where('email', '==', normalized)] : []),
      limit(normalized ? 2 : 100),
    ),
  );
  return snapshot.docs
    .map((item) => {
      const { displayName, email: address } = item.data();
      return { uid: item.id, displayName, email: address ?? '' };
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function assignAsprak(classId: string, assignees: string[]) {
  const { db, uid } = await firestoreSession();
  const ref = doc(db, 'classes', readId(classId, 'Kelas'));
  const ids = [...new Set(assignees.map((id) => readId(id, 'Asprak')))];
  return runTransaction(db, async (tx) => {
    const classroom = (await tx.get(ref)).data();
    if (classroom?.aslabUid !== uid || classroom.status !== 'active')
      throw new Error('Kelas aktif tidak dapat dikelola.');
    const next = [...new Set<string>([...classroom.asprakUids, ...ids])];
    if (next.length > 2) throw new Error('Kelas hanya dapat menampung dua Asprak.');
    if (next.length === classroom.asprakUids.length) return;
    const people = await Promise.all(next.map((id) => tx.get(doc(db, 'users', id))));
    if (
      people.some((item) => {
        const profile = item.data();
        return profile?.role !== 'asisten' || profile.accountStatus !== 'active';
      })
    )
      throw new Error('Pilih Asprak yang masih aktif.');
    tx.update(ref, { asprakUids: next, updatedAt: serverTimestamp() });
  });
}

export async function transferAsprak(from: string, to: string, staffId: string) {
  const { db, uid } = await firestoreSession();
  if (from === to) throw new Error('Pilih kelas tujuan yang berbeda.');
  const sourceRef = doc(db, 'classes', readId(from, 'Kelas asal'));
  const targetRef = doc(db, 'classes', readId(to, 'Kelas tujuan'));
  return runTransaction(db, async (tx) => {
    const source = (await tx.get(sourceRef)).data();
    const target = (await tx.get(targetRef)).data();
    if (
      source?.aslabUid !== uid ||
      target?.aslabUid !== uid ||
      source.status !== 'active' ||
      target.status !== 'active'
    )
      throw new Error('Kedua kelas harus aktif dan kamu kelola.');
    if (!source.asprakUids.includes(staffId))
      throw new Error('Asprak tidak ditugaskan di kelas asal.');
    if (target.asprakUids.includes(staffId))
      throw new Error('Asprak sudah ditugaskan di kelas tujuan.');
    if (target.asprakUids.length >= 2) throw new Error('Kelas tujuan sudah memiliki dua Asprak.');
    const remaining = source.asprakUids.filter((value: string) => value !== staffId);
    if (remaining.length === 0 && source.openSessionCount !== 0)
      throw new Error('Asprak terakhir tidak bisa dipindahkan saat ada sesi terbuka.');
    const updatedAt = serverTimestamp();
    tx.update(sourceRef, { asprakUids: remaining, updatedAt });
    tx.update(targetRef, { asprakUids: [...target.asprakUids, staffId], updatedAt });
  });
}

export async function removeAsprak(classId: string, staffId: string) {
  const { db, uid } = await firestoreSession();
  const ref = doc(db, 'classes', readId(classId, 'Kelas'));
  const targetStaffId = readId(staffId, 'Asprak');
  return runTransaction(db, async (tx) => {
    const classroom = (await tx.get(ref)).data();
    if (classroom?.aslabUid !== uid || classroom.status !== 'active')
      throw new Error('Kelas aktif tidak dapat dikelola.');
    if (!classroom.asprakUids.includes(targetStaffId))
      throw new Error('Asprak tidak ditugaskan di kelas ini.');
    const remaining = classroom.asprakUids.filter((value: string) => value !== targetStaffId);
    if (remaining.length === 0 && (classroom.openSessionCount ?? 0) !== 0)
      throw new Error('Asprak terakhir tidak bisa dicabut saat ada sesi terbuka.');
    tx.update(ref, { asprakUids: remaining, updatedAt: serverTimestamp() });
  });
}

export async function transferMaster(
  collectionName: 'labs' | 'courses',
  id: string,
  nextId: string,
) {
  const { db, uid } = await firestoreSession();
  if (nextId === uid) throw new Error('Pilih pengelola yang berbeda.');
  const ref = doc(db, collectionName, readId(id, 'Data master'));
  const next = doc(db, 'users', readId(nextId, 'Aslab'));
  return runTransaction(db, async (tx) => {
    const master = (await tx.get(ref)).data();
    const aslab = (await tx.get(next)).data();
    if (master?.aslabUid !== uid || master.status !== 'active')
      throw new Error('Data master aktif tidak dapat dikelola.');
    if (aslab?.role !== 'aslab' || aslab.accountStatus !== 'active')
      throw new Error('Pilih Aslab yang masih aktif.');
    tx.update(ref, {
      aslabUid: nextId,
      updatedAt: serverTimestamp(),
      ...(collectionName === 'labs' ? { updatedBy: uid } : {}),
    });
  });
}
