import { doc, serverTimestamp, setDoc } from '@react-native-firebase/firestore';

import { firestoreSession } from './firestore-input';
import { readRadius } from './location';

export const PRACTICUM_POLICY_PATH = 'settings/practicumPolicy';

export type PracticumPolicy = {
  radiusMeters: number;
  gracePeriodMinutes: number;
  fineAmount: number;
};

export const DEFAULT_PRACTICUM_POLICY: PracticumPolicy = {
  radiusMeters: 30,
  gracePeriodMinutes: 15,
  fineAmount: 10_000,
};

export function readPracticumPolicy(data: Record<string, unknown> | undefined): PracticumPolicy {
  if (!data) throw new Error('Kebijakan presensi belum diatur oleh Aslab.');
  const { gracePeriodMinutes, fineAmount } = data;
  if (
    typeof gracePeriodMinutes !== 'number' ||
    !Number.isInteger(gracePeriodMinutes) ||
    gracePeriodMinutes < 0 ||
    gracePeriodMinutes > 120
  ) {
    throw new Error('Toleransi keterlambatan harus 0–120 menit.');
  }
  if (typeof fineAmount !== 'number' || !Number.isSafeInteger(fineAmount) || fineAmount < 0) {
    throw new Error('Nominal denda harus berupa rupiah bulat dan tidak negatif.');
  }
  return { radiusMeters: readRadius(data.radiusMeters), gracePeriodMinutes, fineAmount };
}

export async function savePracticumPolicy(policy: PracticumPolicy) {
  const { db, uid } = await firestoreSession();
  await setDoc(doc(db, PRACTICUM_POLICY_PATH), {
    ...readPracticumPolicy(policy),
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  });
}
