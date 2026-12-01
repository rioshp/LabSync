import { doc, runTransaction, serverTimestamp, Timestamp } from '@react-native-firebase/firestore';
import { createId, firestoreSession, readId, readText } from './firestore-input';
import { readCoordinates } from './location';
import { canOperateClass } from './class-access';
import { firebaseErrorCode } from './firebase-error';
import { PRACTICUM_POLICY_PATH, readPracticumPolicy } from './practicum-policy';

export type SessionAction =
  | 'createSession'
  | 'updateSession'
  | 'openSession'
  | 'closeSession'
  | 'cancelSession';
const transitions = {
  openSession: { from: 'scheduled', to: 'open', timestamp: 'openedAt' },
  closeSession: { from: 'open', to: 'closed', timestamp: 'closedAt' },
  cancelSession: { from: 'scheduled', to: 'cancelled', timestamp: 'cancelledAt' },
} as const;

function sessionSchedule(fields: Record<string, unknown>) {
  const moduleTitle = readText(fields.moduleTitle, 'Topik', 1, 120);
  const room = readText(fields.room, 'Ruang', 1, 120);
  const { startsAt, endsAt } = fields;
  if (
    typeof startsAt !== 'number' ||
    !Number.isSafeInteger(startsAt) ||
    startsAt < 0 ||
    typeof endsAt !== 'number' ||
    !Number.isSafeInteger(endsAt) ||
    endsAt <= startsAt
  ) {
    throw new Error('Waktu selesai harus setelah waktu mulai.');
  }
  return {
    moduleTitle,
    room,
    startsAt: Timestamp.fromMillis(startsAt),
    endsAt: Timestamp.fromMillis(endsAt),
  };
}

export async function changeSession(action: SessionAction, fields: Record<string, unknown>) {
  const { db, uid } = await firestoreSession();
  const classId = readId(fields.classId, 'Kelas');
  const sessionId =
    action === 'createSession' ? createId(uid, fields.requestId) : readId(fields.sessionId, 'Sesi');
  const classRef = doc(db, 'classes', classId);
  const ref = doc(db, 'sessions', sessionId);
  const requestedSchedule =
    action === 'createSession' || action === 'updateSession' ? sessionSchedule(fields) : null;
  let nearOpeningDeadline = false;
  let attemptedClose = false;

  const change = (promptAfterServerRejection = false) =>
    runTransaction(db, async (tx) => {
      nearOpeningDeadline = false;
      attemptedClose = false;
      const classData = (await tx.get(classRef)).data();
      const session = (await tx.get(ref)).data();
      const projection = (await tx.get(doc(db, 'labSchedules', sessionId))).data();
      const profile = (await tx.get(doc(db, 'users', uid))).data();
      if (
        !classData ||
        profile?.accountStatus !== 'active' ||
        !canOperateClass(classData, uid, profile.role)
      ) {
        throw new Error('Kelas tidak dapat diakses.');
      }
      if (profile.role === 'aslab' && (action === 'openSession' || action === 'closeSession')) {
        throw new Error('Hanya Asprak yang dapat membuka atau menutup sesi.');
      }
      if (
        (session && session.classId !== classId) ||
        (projection && projection.classId !== classId)
      ) {
        throw new Error('ID sesi sudah digunakan oleh kelas lain. Buka kembali formulir sesi.');
      }
      const schedule = requestedSchedule && {
        ...requestedSchedule,
        labId: readId(classData.labId, 'Laboratorium'),
      };
      if (action === 'createSession' && session && schedule) {
        if (
          Object.entries(schedule).every(([key, value]) =>
            value instanceof Timestamp
              ? session[key]?.toMillis() === value.toMillis()
              : session[key] === value,
          )
        )
          return { id: sessionId, changed: false };
        throw new Error('Permintaan ini sudah dipakai. Buka kembali formulir sesi.');
      }
      if (classData.status !== 'active') throw new Error('Kelas sudah diarsipkan.');
      if (action !== 'createSession' && !session) throw new Error('Sesi tidak ditemukan.');
      if (
        !schedule &&
        action !== 'createSession' &&
        action !== 'updateSession' &&
        session?.status === transitions[action].to
      ) {
        return { status: transitions[action].to, changed: false };
      }
      const labId = schedule?.labId ?? session?.labId;
      if (schedule || action === 'openSession') {
        if (typeof labId !== 'string' || !labId)
          throw new Error('Pilih laboratorium sebelum membuka sesi.');
        const lab = (await tx.get(doc(db, 'labs', labId))).data();
        if (!lab || lab.status !== 'active')
          throw new Error('Laboratorium tidak aktif. Pilih laboratorium lain.');
        readCoordinates(lab);
      }
      let lateOpenConfirmed = false;
      if (action === 'openSession') {
        if (session!.status !== 'scheduled') throw new Error('Status sesi sudah berubah.');
        if (!session!.recap)
          throw new Error('Sesi belum memiliki penghitung rekap. Buat ulang sesi sebelum membuka.');
        const policy = readPracticumPolicy((await tx.get(doc(db, PRACTICUM_POLICY_PATH))).data());
        const startsAt = session!.startsAt.toMillis();
        const deadline = startsAt + policy.gracePeriodMinutes * 60_000;
        const now = Date.now();
        const openingConfirmation = `${sessionId}:${startsAt}:${policy.gracePeriodMinutes}:${policy.fineAmount}`;
        lateOpenConfirmed = fields.openingConfirmation === openingConfirmation;
        if (promptAfterServerRejection || (now > deadline && !lateOpenConfirmed))
          return { openingConfirmation };
        if (fields.previewOpening === true) return { changed: false };
        nearOpeningDeadline = !lateOpenConfirmed && deadline - now <= 120_000;
      }
      const timestamp = serverTimestamp();
      // Publish safe map data with the source session; never expose private class collections.
      const publish = (next: Record<string, unknown>) => {
        if (typeof next.labId !== 'string') return; // Historical sessions may not have a lab yet.
        tx.set(doc(db, 'labSchedules', sessionId), {
          classId,
          sessionId,
          assistantUid: classData.assistantUid,
          aslabUid: next.aslabUid ?? null,
          labId: next.labId,
          practicumName: classData.practicumName,
          className: classData.name,
          timeZone: classData.timeZone,
          moduleTitle: next.moduleTitle,
          room: next.room,
          startsAt: next.startsAt,
          endsAt: next.endsAt,
          status: next.status,
          updatedAt: timestamp,
        });
      };
      if (action === 'createSession' && schedule) {
        const next = {
          ...schedule,
          classId,
          courseId: classData.courseId ?? null,
          aslabUid: classData.aslabUid ?? null,
          assistantUid: classData.assistantUid,
          status: 'scheduled',
          openedAt: null,
          closedAt: null,
          openedBy: null,
          closedBy: null,
          cancelledAt: null,
          pendingPermitCount: 0,
          recap: { present: 0, late: 0, excused: 0 },
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        tx.set(ref, next);
        tx.update(classRef, {
          unfinishedSessionCount: classData.unfinishedSessionCount + 1,
          lastSessionChangeId: sessionId,
          updatedAt: timestamp,
        });
        publish(next);
        return { id: sessionId, changed: true };
      }
      if (action === 'updateSession' && schedule) {
        if (session!.status !== 'scheduled')
          throw new Error('Hanya sesi terjadwal yang bisa diubah.');
        if (
          Object.entries(schedule).every(([key, value]) =>
            value instanceof Timestamp
              ? session![key]?.toMillis() === value.toMillis()
              : session![key] === value,
          )
        )
          return { changed: false };
        tx.update(ref, { ...schedule, updatedAt: timestamp });
        publish({ ...session, ...schedule });
        return { updated: true, changed: true };
      }
      if (action === 'createSession' || action === 'updateSession')
        throw new Error('Jadwal sesi tidak valid.');
      const transition = transitions[action];
      if (session!.status !== transition.from) throw new Error('Status sesi sudah berubah.');
      if (action === 'cancelSession' && session!.pendingPermitCount !== 0)
        throw new Error('Putuskan izin yang tertunda sebelum membatalkan sesi.');
      const openCount = classData.openSessionCount ?? 0;
      if (action === 'closeSession' && openCount < 1)
        throw new Error('Penghitung sesi terbuka belum sesuai. Hubungi pengelola data.');
      if (action !== 'openSession' && classData.unfinishedSessionCount < 1)
        throw new Error('Penghitung sesi kelas tidak cocok. Hubungi pengelola.');
      attemptedClose = action === 'closeSession';
      tx.update(classRef, {
        lastSessionChangeId: sessionId,
        updatedAt: timestamp,
        ...(action === 'openSession'
          ? { openSessionCount: openCount + 1 }
          : {
              unfinishedSessionCount: classData.unfinishedSessionCount - 1,
              ...(action === 'closeSession' ? { openSessionCount: openCount - 1 } : {}),
            }),
      });
      tx.update(ref, {
        status: transition.to,
        [transition.timestamp]: timestamp,
        ...(action === 'openSession' ? { openedBy: uid, lateOpenConfirmed } : {}),
        ...(action === 'closeSession'
          ? {
              closedBy: uid,
              presentCount: session!.recap?.present ?? null,
              lateCount: session!.recap?.late ?? null,
              excusedCount: session!.recap?.excused ?? null,
            }
          : {}),
        updatedAt: timestamp,
      });
      publish({ ...session, status: transition.to });
      return { status: transition.to, changed: true };
    });

  try {
    return await change();
  } catch (error) {
    if (firebaseErrorCode(error) !== 'permission-denied') throw error;
    if (nearOpeningDeadline) {
      // The server can cross the deadline before the device clock. Ask again without writing.
      return change(true);
    }
    if (attemptedClose) return change();
    throw error;
  }
}
