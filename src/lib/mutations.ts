import { randomUUID } from 'expo-crypto';

import { changeLab } from './labs';
import { changeClass } from './classes';
import { changeCourse } from './courses';
import { firebaseErrorCode } from './firebase-error';
import {
  notifyPermitDecided,
  notifySessionOpened,
  notifySessionUpdated,
} from './notification-triggers';
import { decidePermit, recordParticipation } from './participation';
import { getReviewAccess, submitReview } from './reviews';
import { changeEnrollment, lookupStudent } from './roster';
import { changeSession } from './sessions';

type Fields = Record<string, unknown>;

const actions = {
  createLab: (fields: Fields) => changeLab('createLab', fields),
  updateLab: (fields: Fields) => changeLab('updateLab', fields),
  archiveLab: (fields: Fields) => changeLab('archiveLab', fields),
  createCourse: (fields: Fields) => changeCourse('createCourse', fields),
  updateCourse: (fields: Fields) => changeCourse('updateCourse', fields),
  archiveCourse: (fields: Fields) => changeCourse('archiveCourse', fields),
  createClass: (fields: Fields) => changeClass('createClass', fields),
  updateClass: (fields: Fields) => changeClass('updateClass', fields),
  archiveClass: (fields: Fields) => changeClass('archiveClass', fields),
  createSession: (fields: Fields) => changeSession('createSession', fields),
  updateSession: (fields: Fields) => changeSession('updateSession', fields),
  openSession: (fields: Fields) => changeSession('openSession', fields),
  closeSession: (fields: Fields) => changeSession('closeSession', fields),
  cancelSession: (fields: Fields) => changeSession('cancelSession', fields),
  lookupStudent,
  addStudent: (fields: Fields) => changeEnrollment('addStudent', fields),
  removeStudent: (fields: Fields) => changeEnrollment('removeStudent', fields),
  checkIn: (fields: Fields) => recordParticipation('checkIn', fields),
  submitPermit: (fields: Fields) => recordParticipation('submitPermit', fields),
  decidePermit,
  getReviewAccess,
  submitReview,
};

export function newRequestId() {
  return randomUUID();
}

export async function mutate<T = unknown>(
  action: keyof typeof actions,
  fields: Fields,
): Promise<T> {
  const result = await actions[action](fields);
  const createdSessionId = result && 'id' in result ? result.id : undefined;
  const changed = result && 'changed' in result && result.changed === true;

  // Jalankan trigger push notification setelah mutasi berhasil (non-blocking).
  try {
    if (
      action === 'createSession' &&
      changed &&
      typeof fields.classId === 'string' &&
      typeof createdSessionId === 'string'
    ) {
      void notifySessionUpdated({
        classId: fields.classId,
        sessionId: createdSessionId,
        action: 'createSession',
      }).catch((err) => console.warn('Trigger notification createSession error:', err));
    } else if (
      action === 'openSession' &&
      changed &&
      typeof fields.classId === 'string' &&
      typeof fields.sessionId === 'string'
    ) {
      void notifySessionOpened({
        classId: fields.classId,
        sessionId: fields.sessionId,
      }).catch((err) => console.warn('Trigger notification openSession error:', err));
    } else if (
      action === 'updateSession' &&
      changed &&
      typeof fields.classId === 'string' &&
      typeof fields.sessionId === 'string'
    ) {
      void notifySessionUpdated({
        classId: fields.classId,
        sessionId: fields.sessionId,
        action: 'updateSession',
      }).catch((err) => console.warn('Trigger notification updateSession error:', err));
    } else if (
      action === 'cancelSession' &&
      changed &&
      typeof fields.classId === 'string' &&
      typeof fields.sessionId === 'string'
    ) {
      void notifySessionUpdated({
        classId: fields.classId,
        sessionId: fields.sessionId,
        action: 'cancelSession',
      }).catch((err) => console.warn('Trigger notification cancelSession error:', err));
    } else if (
      action === 'decidePermit' &&
      changed &&
      typeof fields.permitId === 'string' &&
      (fields.decision === 'approved' || fields.decision === 'rejected')
    ) {
      void notifyPermitDecided({
        permitId: fields.permitId,
        decision: fields.decision,
        decisionNote: typeof fields.decisionNote === 'string' ? fields.decisionNote : undefined,
      }).catch((err) => console.warn('Trigger notification decidePermit error:', err));
    }
  } catch (error) {
    console.warn('Gagal memicu trigger notifikasi:', error);
  }

  return result as T;
}

export function mutationError(error: unknown) {
  const code = firebaseErrorCode(error);
  if (['unavailable', 'deadline-exceeded', 'network-request-failed'].includes(code)) {
    return 'Server belum dapat dihubungi. Periksa koneksi lalu coba lagi.';
  }
  if (code === 'unauthenticated') return 'Sesi akun tidak tersedia. Silakan masuk lagi.';
  if (code === 'permission-denied') return 'Akun kamu tidak memiliki akses untuk tindakan ini.';
  if (
    [
      'already-exists',
      'invalid-argument',
      'failed-precondition',
      'not-found',
      'resource-exhausted',
    ].includes(code) &&
    error instanceof Error
  )
    return error.message;
  if (!code && error instanceof Error) return error.message;
  return 'Tindakan belum berhasil. Silakan coba lagi.';
}
