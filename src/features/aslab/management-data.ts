import { useState } from 'react';

import type { Lab } from '@/features/labs/types';
import { useLabs } from '@/features/labs/useLabs';
import { useLive } from '@/features/participation/data';
import { useAuth } from '@/hooks/useAuth';
import type { ManagedClass } from '@/lib/classes';
import type { Course } from '@/lib/courses';

export function useAslabScope() {
  const { user, role } = useAuth();
  return role === 'aslab' ? (user?.uid ?? '') : '';
}

export function useManagement({
  activeLabs = false,
  ownedLabs = false,
  courses = false,
  classes = false,
}) {
  const uid = useAslabScope();
  const [attempt, setAttempt] = useState(0);
  const labs = useLabs(activeLabs && !!uid);
  const owned = [{ field: 'aslabUid', value: uid }];
  const managedLabs = useLive<Lab[]>(
    uid,
    uid && ownedLabs ? { kind: 'list', path: 'labs', filters: owned } : null,
    attempt,
  );
  const courseData = useLive<Course[]>(
    uid,
    uid && courses ? { kind: 'list', path: 'courses', filters: owned } : null,
    attempt,
  );
  const classData = useLive<ManagedClass[]>(
    uid,
    uid && classes ? { kind: 'list', path: 'classes', filters: owned } : null,
    attempt,
  );
  return {
    uid,
    labs,
    managedLabs,
    courses: courseData,
    classes: classData,
    attempt,
    retry: () => {
      if (activeLabs) labs.retry();
      setAttempt((value) => value + 1);
    },
  };
}

export function sortByName<T extends { name: string }>(items: readonly T[]) {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'id'));
}
