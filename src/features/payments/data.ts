import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  where,
  type Timestamp,
} from '@react-native-firebase/firestore';
import { useEffect, useState } from 'react';

import { firebaseErrorCode } from '@/lib/firebase-error';

export type FineStatus = 'unpaid' | 'pending' | 'paid' | 'failed';
export type PaymentStatus = 'pending' | 'success' | 'failed';

export type FineSessionSnapshot = {
  practicumName: string;
  className: string;
  moduleTitle: string;
  startsAt: Timestamp;
  timeZone: string;
};

export type StudentFine = {
  id: string;
  attendanceId: string;
  studentUid: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
  classId: string;
  labId: string;
  sessionId: string;
  aslabUid: string | null;
  assistantUid: string;
  sessionSnapshot: FineSessionSnapshot;
  amount: number;
  currency: 'IDR';
  lateMinutes: number;
  gracePeriodMinutes: number;
  status: FineStatus;
  latestOrderId: string | null;
  createdAt: Timestamp;
  paidAt: Timestamp | null;
  updatedAt: Timestamp;
};

export type StudentPayment = {
  id: string;
  orderId: string;
  fineId: string;
  studentUid: string;
  aslabUid: string | null;
  labId: string;
  classId: string;
  sessionId: string;
  sessionSnapshot: FineSessionSnapshot;
  fineCreatedAt: Timestamp;
  amount: number;
  status: PaymentStatus;
  gateway: 'midtrans_sandbox';
  midtransTransactionId: string | null;
  midtransTransactionStatus: string | null;
  paymentType: string | null;
  snapToken: string;
  redirectUrl: string;
  expiresAt: Timestamp;
  createdAt: Timestamp;
  paidAt: Timestamp | null;
  updatedAt: Timestamp;
};

type PersistentState<T> = {
  data: T | null;
  loading: boolean;
  error: string | null;
  offline: boolean;
};

const INITIAL_STATE = { data: null, loading: true, error: null, offline: false };

/**
 * Subscribe to Firestore with immediate cache emission so fines and payment history
 * remain readable after force-close and offline reopen (AC-18).
 */
function usePersistentCollection<T>(
  uid: string,
  collectionName: 'fines' | 'payments',
  attempt: number,
): PersistentState<T[]> {
  const key = `${uid}:${collectionName}:${attempt}`;
  const [state, setState] = useState<{ key: string; value: PersistentState<T[]> }>({
    key: '',
    value: INITIAL_STATE,
  });

  useEffect(() => {
    if (!uid) return;
    let active = true;
    let stop: (() => void) | null = null;

    void import('@/lib/firebase')
      .then(({ db }) => {
        if (!active) return;
        const q = query(
          collection(db, collectionName),
          where('studentUid', '==', uid),
          orderBy('createdAt', 'desc'),
        );
        stop = onSnapshot(
          q,
          { includeMetadataChanges: true },
          (snapshot) => {
            if (!active) return;
            const rows = snapshot.docs.map((item) => ({ ...item.data(), id: item.id }) as T);
            setState({
              key,
              value: {
                data: rows,
                loading: false,
                error: null,
                offline: snapshot.metadata.fromCache,
              },
            });
          },
          (error) => {
            if (!active) return;
            setState({
              key,
              value: {
                data: null,
                loading: false,
                error:
                  firebaseErrorCode(error) === 'permission-denied'
                    ? 'Kamu tidak memiliki akses ke data ini.'
                    : 'Data gagal dimuat. Periksa koneksi dan coba lagi.',
                offline: false,
              },
            });
          },
        );
      })
      .catch(() => {
        if (!active) return;
        setState({
          key,
          value: {
            data: null,
            loading: false,
            error: 'Gagal menghubungkan ke Firestore.',
            offline: false,
          },
        });
      });

    return () => {
      active = false;
      stop?.();
    };
  }, [uid, collectionName, key]);

  if (!uid) return { ...INITIAL_STATE, loading: false };
  return state.key === key ? state.value : INITIAL_STATE;
}

export function useStudentFines(uid: string, attempt = 0) {
  return usePersistentCollection<StudentFine>(uid, 'fines', attempt);
}

export function useStudentPayments(uid: string, attempt = 0) {
  return usePersistentCollection<StudentPayment>(uid, 'payments', attempt);
}

export function useStudentFine(uid: string, fineId: string, attempt = 0): PersistentState<StudentFine> {
  const key = `${uid}:fine:${fineId}:${attempt}`;
  const [state, setState] = useState<{ key: string; value: PersistentState<StudentFine> }>({
    key: '',
    value: INITIAL_STATE,
  });

  useEffect(() => {
    if (!uid || !fineId) return;
    let active = true;
    let stop: (() => void) | null = null;

    void import('@/lib/firebase')
      .then(({ db }) => {
        if (!active) return;
        stop = onSnapshot(
          doc(db, 'fines', fineId),
          { includeMetadataChanges: true },
          (snapshot) => {
            if (!active) return;
            const raw = snapshot.data();
            setState({
              key,
              value: {
                data: raw ? ({ ...raw, id: snapshot.id } as StudentFine) : null,
                loading: false,
                error: null,
                offline: snapshot.metadata.fromCache,
              },
            });
          },
          (error) => {
            if (!active) return;
            setState({
              key,
              value: {
                data: null,
                loading: false,
                error:
                  firebaseErrorCode(error) === 'permission-denied'
                    ? 'Tagihan ini tidak dapat diakses.'
                    : 'Gagal memuat detail tagihan.',
                offline: false,
              },
            });
          },
        );
      })
      .catch(() => {
        if (!active) return;
        setState({
          key,
          value: {
            data: null,
            loading: false,
            error: 'Gagal menghubungkan ke Firestore.',
            offline: false,
          },
        });
      });

    return () => {
      active = false;
      stop?.();
    };
  }, [uid, fineId, key]);

  if (!uid || !fineId) return { ...INITIAL_STATE, loading: false };
  return state.key === key ? state.value : INITIAL_STATE;
}
