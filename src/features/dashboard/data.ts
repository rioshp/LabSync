import { useState } from 'react';

import type { Lab } from '@/features/labs/types';
import { useLive } from '@/features/participation/data';
import { useAuth } from '@/hooks/useAuth';
import type { ManagedClass } from '@/lib/classes';
import type {
  DashboardEnrollment,
  DashboardFine,
  DashboardPayment,
  DashboardSession,
} from './period';

export function useAslabDashboardData() {
  const { user, role } = useAuth();
  const uid = role === 'aslab' ? (user?.uid ?? '') : '';
  const [attempt, setAttempt] = useState(0);

  const ownedFilter = [{ field: 'aslabUid', value: uid }];
  const activeEnrollmentFilter = [
    { field: 'aslabUid', value: uid },
    { field: 'status', value: 'active' },
  ];

  const labs = useLive<Lab[]>(
    uid,
    uid ? { kind: 'list', path: 'labs', filters: ownedFilter } : null,
    attempt,
  );
  const classes = useLive<ManagedClass[]>(
    uid,
    uid ? { kind: 'list', path: 'classes', filters: ownedFilter } : null,
    attempt,
  );
  const sessions = useLive<DashboardSession[]>(
    uid,
    uid ? { kind: 'list', path: 'sessions', filters: ownedFilter } : null,
    attempt,
  );
  const enrollments = useLive<DashboardEnrollment[]>(
    uid,
    uid ? { kind: 'list', path: 'enrollments', filters: activeEnrollmentFilter } : null,
    attempt,
  );
  const fines = useLive<DashboardFine[]>(
    uid,
    uid ? { kind: 'list', path: 'fines', filters: ownedFilter } : null,
    attempt,
  );
  const payments = useLive<DashboardPayment[]>(
    uid,
    uid ? { kind: 'list', path: 'payments', filters: ownedFilter } : null,
    attempt,
  );

  const loading =
    labs.loading ||
    classes.loading ||
    sessions.loading ||
    enrollments.loading ||
    fines.loading ||
    payments.loading;

  const error =
    labs.error ??
    classes.error ??
    sessions.error ??
    enrollments.error ??
    fines.error ??
    payments.error;

  const offline =
    labs.offline ||
    classes.offline ||
    sessions.offline ||
    enrollments.offline ||
    fines.offline ||
    payments.offline;

  return {
    uid,
    labs: labs.data ?? [],
    classes: classes.data ?? [],
    sessions: sessions.data ?? [],
    enrollments: enrollments.data ?? [],
    fines: fines.data ?? [],
    payments: payments.data ?? [],
    loading,
    error,
    offline,
    retry: () => setAttempt((value) => value + 1),
  };
}
