import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type Timestamp,
} from '@react-native-firebase/firestore';
import { useEffect, useState } from 'react';

import type { AcademicSessionStatus } from '@/features/academic/types';
import { firebaseErrorCode } from '@/lib/firebase-error';

export type Session = {
  classId: string;
  assistantUid: string;
  moduleTitle: string;
  room: string;
  labId?: string;
  startsAt: Timestamp;
  endsAt: Timestamp;
  openedAt?: Timestamp | null;
  status: AcademicSessionStatus;
  presentCount?: number | null;
  lateCount?: number | null;
  excusedCount?: number | null;
};
export type ClassInfo = { name: string; practicumName: string; timeZone: string };
type Snapshot = {
  className: string;
  practicumName: string;
  moduleTitle: string;
  startsAt: Timestamp;
  timeZone: string;
};
export type Attendance = {
  id: string;
  sessionId: string;
  classId: string;
  studentUid: string;
  checkedInAt: Timestamp;
  sessionSnapshot: Snapshot;
  attendanceStatus?: 'on_time' | 'late';
  lateMinutes?: number;
  gracePeriodMinutes?: number;
  fineAmount?: number;
  fineId?: string | null;
};
export type Permit = {
  id: string;
  sessionId: string;
  classId: string;
  studentUid: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
  reason: string;
  decisionNote: string | null;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: Timestamp;
  sessionSnapshot: Snapshot;
};
export type Review = {
  id: string;
  analysisStatus: 'pending' | 'processing' | 'succeeded' | 'failed';
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  text: string;
};

export const permitStatuses = { pending: 'Menunggu', approved: 'Disetujui', rejected: 'Ditolak' };
export const sentiments = { positive: 'Positif', neutral: 'Netral', negative: 'Negatif' };

type Filter = { field: string; value: string };
type LiveState<T> = { data: T | null; loading: boolean; error: string | null; offline: boolean };
type Source = {
  path: string;
  kind: 'doc' | 'list';
  filters?: Filter[];
  order?: string;
  pageSize?: number;
  classIds?: string[];
};
const initial = { data: null, loading: true, error: null, offline: false };

/** Scope subscriptions to the signed-in account and wait for server confirmation before showing cached data. */
export function useLive<T>(scope: string, source: Source | null, attempt = 0): LiveState<T> {
  const encoded = source && JSON.stringify(source);
  const key = JSON.stringify([scope, encoded, attempt]);
  const [state, setState] = useState<{ key: string; value: LiveState<T> }>({
    key: '',
    value: initial,
  });

  useEffect(() => {
    if (!encoded) return;
    const spec: Source = JSON.parse(encoded);
    let active = true;
    let confirmed = false;
    const stops: (() => void)[] = [];
    function update(data: T | null, offline: boolean, error: string | null = null) {
      if (active) setState({ key, value: { data, offline, error, loading: false } });
    }
    function onError(error: unknown) {
      clearTimeout(timer);
      update(
        null,
        false,
        firebaseErrorCode(error) === 'permission-denied'
          ? 'Kamu tidak memiliki akses ke data ini.'
          : 'Data gagal dimuat. Periksa koneksi dan coba lagi.',
      );
      active = false;
      for (const stop of stops) stop();
    }

    void import('@/lib/firebase')
      .then(({ db }) => {
        if (!active) return;
        const meta = { includeMetadataChanges: true };
        if (spec.kind === 'doc') {
          stops.push(
            onSnapshot(
              doc(db, spec.path),
              meta,
              (snapshot) => {
                confirmed ||= !snapshot.metadata.fromCache;
                if (!confirmed) return;
                const data = snapshot.data();
                update(
                  data ? ({ ...data, id: snapshot.id } as T) : null,
                  snapshot.metadata.fromCache,
                );
              },
              onError,
            ),
          );
          return;
        }
        const filters = (spec.filters ?? []).map(({ field, value }) => where(field, '==', value));
        const options = [
          ...filters,
          ...(spec.order ? [orderBy(spec.order, 'desc')] : []),
          ...(spec.pageSize ? [limit(spec.pageSize)] : []),
        ];
        const groups = spec.classIds ?? [null];
        const results = new Map<
          string | null,
          { rows: Record<string, unknown>[]; offline: boolean }
        >();
        if (!groups.length) {
          confirmed = true;
          update([] as T, false);
          return;
        }
        for (const classId of groups) {
          const constraints = classId ? [where('classId', '==', classId), ...options] : options;
          stops.push(
            onSnapshot(
              query(collection(db, spec.path), ...constraints),
              meta,
              (snapshot) => {
                if (!active || (snapshot.metadata.fromCache && !results.has(classId))) return;
                results.set(classId, {
                  rows: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })),
                  offline: snapshot.metadata.fromCache,
                });
                if (results.size !== groups.length) return;
                confirmed = true;
                const values = [...results.values()];
                const rows = values.flatMap((result) => result.rows);
                if (groups.length > 1 && spec.order) {
                  const order = spec.order;
                  const milliseconds = (row: Record<string, unknown>) =>
                    (row[order] as Timestamp | undefined)?.toMillis() ?? 0;
                  rows.sort((a, b) => milliseconds(b) - milliseconds(a));
                }
                update(
                  rows.slice(0, spec.pageSize) as T,
                  values.some((result) => result.offline),
                );
              },
              onError,
            ),
          );
        }
      })
      .catch(onError);

    const timer = setTimeout(() => {
      if (!confirmed) update(null, true, 'Koneksi diperlukan untuk memuat data akun ini.');
    }, 10_000);
    return () => {
      active = false;
      clearTimeout(timer);
      for (const stop of stops) stop();
    };
  }, [encoded, key]);

  return !source ? { ...initial, loading: false } : state.key === key ? state.value : initial;
}
