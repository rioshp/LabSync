import {
  doc,
  getDocFromServer,
  runTransaction,
  serverTimestamp,
  Timestamp,
} from '@react-native-firebase/firestore';

import { evaluateLabProximity, readCheckInLocation } from './location';

import { firestoreSession, readId, readText } from './firestore-input';
import { firebaseErrorCode } from './firebase-error';
import { PRACTICUM_POLICY_PATH, readPracticumPolicy } from './practicum-policy';

const MINUTE_MS = 60_000;
const CLOCK_SKEW_WINDOW_MS = 2 * MINUTE_MS;

export async function recordParticipation(
  action: 'checkIn' | 'submitPermit',
  fields: Record<string, unknown>,
) {
  const { db, uid } = await firestoreSession();
  const classId = readId(fields.classId, 'Kelas');
  const sessionId = readId(fields.sessionId, 'Sesi');
  const id = `${sessionId}~${uid}`;
  const submittingPermit = action === 'submitPermit';
  const reason = submittingPermit ? readText(fields.reason, 'Alasan izin', 10, 1000) : '';

  const classRef = doc(db, 'classes', classId);
  const sessionRef = doc(db, 'sessions', sessionId);
  const attendanceRef = doc(db, 'attendances', id);
  const permitRef = doc(db, 'permits', id);

  function existingCheckIn(attendance: Record<string, unknown>) {
    if (attendance.classId !== classId || attendance.studentUid !== uid) {
      throw new Error('Catatan kehadiran tidak cocok dengan sesi yang dipilih.');
    }
    const timestamp = attendance.checkedInAt;
    return { id, checkedInAt: timestamp instanceof Timestamp ? timestamp.toMillis() : undefined };
  }

  async function readCommittedCheckIn() {
    const snapshot = await getDocFromServer(attendanceRef).catch(() => null);
    const attendance = snapshot?.data();
    return attendance ? existingCheckIn(attendance) : null;
  }

  let retryAsLate: boolean | undefined;
  const record = (forceLate?: boolean) =>
    runTransaction(db, async (tx) => {
      retryAsLate = undefined;
      const attendance = (await tx.get(attendanceRef)).data();
      if (attendance) {
        const existing = existingCheckIn(attendance);
        if (submittingPermit) throw new Error('Kehadiran sudah tercatat untuk sesi ini.');
        return existing;
      }
      const permit = (await tx.get(permitRef)).data();
      if (submittingPermit && permit) throw new Error('Izin sudah diajukan untuk sesi ini.');
      if (!submittingPermit && (permit?.status === 'pending' || permit?.status === 'approved')) {
        throw new Error('Izin yang menunggu atau sudah disetujui menghalangi presensi.');
      }

      const classData = (await tx.get(classRef)).data();
      const session = (await tx.get(sessionRef)).data();
      const student = (await tx.get(doc(db, 'users', uid))).data();
      if (!classData || !session || !student) throw new Error('Data sesi tidak tersedia.');
      if (session.classId !== classId || session.assistantUid !== classData.assistantUid)
        throw new Error('Data pemilik sesi tidak cocok.');
      if (submittingPermit && !['scheduled', 'open'].includes(session.status)) {
        throw new Error('Izin hanya bisa diajukan sebelum sesi selesai.');
      }
      if (!submittingPermit && session.status !== 'open') {
        throw new Error('Presensi hanya tersedia saat sesi dibuka.');
      }

      const timestamp = serverTimestamp();
      const participation = {
        classId,
        sessionId,
        assistantUid: classData.assistantUid,
        aslabUid: classData.aslabUid ?? null,
        labId: session.labId ?? null,
        studentUid: uid,
        studentNameSnapshot: student.displayName,
        nimSnapshot: student.nim,
        sessionSnapshot: {
          practicumName: classData.practicumName,
          className: classData.name,
          moduleTitle: session.moduleTitle,
          startsAt: session.startsAt,
          timeZone: classData.timeZone,
        },
      };
      if (!submittingPermit) {
        if (typeof session.labId !== 'string' || !session.labId) {
          throw new Error('Lokasi sesi belum disiapkan asisten.');
        }
        const lab = (await tx.get(doc(db, 'labs', session.labId))).data();
        const enrollment = (await tx.get(doc(db, 'enrollments', `${classId}~${uid}`))).data();
        if (
          student.role !== 'praktikan' ||
          student.accountStatus !== 'active' ||
          enrollment?.status !== 'active' ||
          classData.status !== 'active'
        ) {
          throw new Error('Presensi hanya untuk praktikan aktif yang terdaftar di kelas ini.');
        }
        if (!lab || lab.status !== 'active')
          throw new Error('Laboratorium tidak aktif. Hubungi asisten.');
        const policy = readPracticumPolicy((await tx.get(doc(db, PRACTICUM_POLICY_PATH))).data());
        const sample = readCheckInLocation(fields.location);
        const proximity = evaluateLabProximity(
          sample,
          { latitude: lab.latitude, longitude: lab.longitude },
          policy.radiusMeters,
        );
        if (!proximity.inside)
          throw new Error(
            `Kamu berada di luar area presensi (${Math.round(proximity.distanceMeters)} m dari lab, batas ${proximity.radiusMeters} m).`,
          );
        const openedAt = session.openedAt;
        if (!(openedAt instanceof Timestamp)) {
          throw new Error('Waktu sesi dibuka belum tersedia. Hubungi asisten.');
        }
        const now = Date.now();
        const graceDeadlineAt = new Timestamp(
          openedAt.seconds + policy.gracePeriodMinutes * 60,
          openedAt.nanoseconds,
        );
        const difference = now - graceDeadlineAt.toMillis();
        const late = forceLate ?? difference > 0;
        const lateMinutes = late ? Math.max(1, Math.ceil(difference / MINUTE_MS)) : 0;
        const fineId = late && policy.fineAmount > 0 ? id : null;
        if (Math.abs(difference) <= CLOCK_SKEW_WINDOW_MS) retryAsLate = !late;

        tx.set(attendanceRef, {
          ...participation,
          radiusMeters: proximity.radiusMeters,
          distanceMeters: proximity.distanceMeters,
          checkInLocation: {
            latitude: sample.latitude,
            longitude: sample.longitude,
            accuracy: sample.accuracy,
            capturedAt: Timestamp.fromMillis(sample.capturedAt),
          },
          checkedInAt: timestamp,
          attendanceStatus: late ? 'late' : 'on_time',
          gracePeriodMinutes: policy.gracePeriodMinutes,
          graceDeadlineAt,
          fineAmount: policy.fineAmount,
          lateMinutes,
          fineId,
        });
        if (fineId) {
          tx.set(doc(db, 'fines', fineId), {
            ...participation,
            attendanceId: id,
            amount: policy.fineAmount,
            currency: 'IDR',
            lateMinutes,
            gracePeriodMinutes: policy.gracePeriodMinutes,
            status: 'unpaid',
            latestOrderId: null,
            paidAt: null,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
        if (session.recap)
          tx.update(sessionRef, {
            recap: {
              ...session.recap,
              present: session.recap.present + 1,
              late: session.recap.late + (late ? 1 : 0),
            },
            lastAttendanceChangeId: id,
            updatedAt: timestamp,
          });
        return { id, fineId };
      }
      tx.set(permitRef, {
        ...participation,
        reason,
        status: 'pending',
        submittedAt: timestamp,
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
      });
      tx.update(sessionRef, {
        pendingPermitCount: session.pendingPermitCount + 1,
        lastPermitChangeId: id,
        updatedAt: timestamp,
      });
      return { id, status: 'pending' };
    });

  try {
    return await record();
  } catch (error) {
    if (submittingPermit || firebaseErrorCode(error) !== 'permission-denied') throw error;
    // A competing check-in can commit before rules evaluate a stale create attempt.
    const committed = await readCommittedCheckIn();
    if (committed) return committed;
    if (retryAsLate === undefined) throw error;
    try {
      return await record(retryAsLate);
    } catch (retryError) {
      if (firebaseErrorCode(retryError) !== 'permission-denied') throw retryError;
      const concurrent = await readCommittedCheckIn();
      if (concurrent) return concurrent;
      throw retryError;
    }
  }
}

export async function decidePermit(fields: Record<string, unknown>) {
  const { db, uid } = await firestoreSession();
  const id = readId(fields.permitId, 'Izin');
  const { decision } = fields;
  if (decision !== 'approved' && decision !== 'rejected') throw new Error('Keputusan tidak valid.');
  const note = typeof fields.decisionNote === 'string' ? fields.decisionNote.trim() : '';
  if (note.length > 500 || (decision === 'rejected' && !note)) {
    throw new Error('Penolakan memerlukan catatan dengan maksimal 500 karakter.');
  }

  const ref = doc(db, 'permits', id);
  let attemptedDecision = false;
  const decide = () =>
    runTransaction(db, async (tx) => {
      attemptedDecision = false;
      const permit = (await tx.get(ref)).data();
      if (!permit) throw new Error('Izin tidak ditemukan.');
      if (permit.status !== 'pending') {
        if (permit.status === decision && (permit.decisionNote ?? '') === note) {
          return { id, status: decision, changed: false };
        }
        throw new Error('Izin sudah diputuskan.');
      }
      const sessionRef = doc(db, 'sessions', permit.sessionId);
      const session = (await tx.get(sessionRef)).data();
      if (!session || session.classId !== permit.classId || session.pendingPermitCount < 1)
        throw new Error('Data izin sesi tidak cocok.');

      attemptedDecision = true;
      const timestamp = serverTimestamp();
      tx.update(ref, {
        status: decision,
        decidedBy: uid,
        decidedAt: timestamp,
        decisionNote: note || null,
      });
      tx.update(sessionRef, {
        pendingPermitCount: session.pendingPermitCount - 1,
        lastPermitChangeId: id,
        ...(decision === 'approved' &&
        session.recap &&
        ['scheduled', 'open'].includes(session.status)
          ? {
              recap: { ...session.recap, excused: session.recap.excused + 1 },
            }
          : {}),
        updatedAt: timestamp,
      });
      return { id, status: decision, changed: true };
    });

  try {
    return await decide();
  } catch (error) {
    if (!attemptedDecision || firebaseErrorCode(error) !== 'permission-denied') throw error;
    // Closing the session or deciding another permit can invalidate the prior recap snapshot.
    return decide();
  }
}
