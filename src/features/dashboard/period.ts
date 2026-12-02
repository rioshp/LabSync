import type { AcademicSessionStatus } from '@/features/academic/types';
import type { Lab } from '@/features/labs/types';
import type { ManagedClass } from '@/lib/classes';

export type DashboardPeriod = 'day' | 'week' | 'month';

export type PeriodBounds = {
  period: DashboardPeriod;
  startMs: number;
  endMs: number;
  label: string;
};

export type DashboardTimestamp = {
  toMillis: () => number;
};

export type DashboardSession = {
  id: string;
  classId: string;
  labId?: string;
  courseId?: string | null;
  aslabUid?: string | null;
  moduleTitle: string;
  room: string;
  startsAt: DashboardTimestamp;
  endsAt: DashboardTimestamp;
  status: AcademicSessionStatus;
  presentCount?: number | null;
  lateCount?: number | null;
  excusedCount?: number | null;
};

export type DashboardEnrollment = {
  id: string;
  classId: string;
  studentUid: string;
  status: 'active' | 'removed';
};

export type DashboardSessionSnapshot = {
  practicumName?: string;
  className?: string;
  moduleTitle?: string;
  startsAt?: DashboardTimestamp;
  timeZone?: string;
};

export type DashboardFine = {
  id: string;
  studentUid: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
  classId: string;
  sessionId: string;
  amount: number;
  status: 'unpaid' | 'pending' | 'paid' | 'failed';
  latestOrderId?: string | null;
  sessionSnapshot?: DashboardSessionSnapshot;
  createdAt: DashboardTimestamp;
  paidAt?: DashboardTimestamp | null;
  updatedAt?: DashboardTimestamp | null;
};

export type DashboardPayment = {
  id: string;
  orderId: string;
  fineId: string;
  studentUid: string;
  classId: string;
  sessionId: string;
  amount: number;
  status: 'pending' | 'success' | 'failed';
  paymentType?: string | null;
  sessionSnapshot?: DashboardSessionSnapshot;
  createdAt: DashboardTimestamp;
  paidAt?: DashboardTimestamp | null;
};

export type ClassActivityStatus = 'live' | 'scheduled' | 'idle';

export type ClassActivityItem = {
  classId: string;
  className: string;
  courseName: string;
  labName: string;
  labDescription: string;
  timeZone: string;
  studentCount: number;
  activityStatus: ClassActivityStatus;
  activeSession: DashboardSession | null;
};

export type FinanceHistoryItem = {
  id: string;
  studentName: string;
  nim: string;
  sessionLabel: string;
  amount: number;
  timestampMs: number;
  status: 'paid' | 'success' | 'pending' | 'unpaid' | 'failed';
};

const MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Ags',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

function formatShortDate(date: Date): string {
  return `${date.getDate()} ${SHORT_MONTHS_ID[date.getMonth()]} ${date.getFullYear()}`;
}

export function getPeriodBounds(period: DashboardPeriod, anchorDate: Date): PeriodBounds {
  if (period === 'day') {
    const start = startOfDay(anchorDate);
    const end = endOfDay(anchorDate);
    return {
      period,
      startMs: start.getTime(),
      endMs: end.getTime(),
      label: formatShortDate(start),
    };
  }

  if (period === 'week') {
    // Week starts on Monday (day 1), Sunday is day 0 -> offset 6
    const dayOfWeek = anchorDate.getDay();
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(
      anchorDate.getFullYear(),
      anchorDate.getMonth(),
      anchorDate.getDate() + diffToMonday,
      0,
      0,
      0,
      0,
    );
    const sunday = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + 6,
      23,
      59,
      59,
      999,
    );
    const sameMonth = monday.getMonth() === sunday.getMonth() && monday.getFullYear() === sunday.getFullYear();
    const label = sameMonth
      ? `${monday.getDate()}–${sunday.getDate()} ${SHORT_MONTHS_ID[monday.getMonth()]} ${monday.getFullYear()}`
      : `${monday.getDate()} ${SHORT_MONTHS_ID[monday.getMonth()]} – ${formatShortDate(sunday)}`;
    return {
      period,
      startMs: monday.getTime(),
      endMs: sunday.getTime(),
      label,
    };
  }

  const firstDay = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1, 0, 0, 0, 0);
  const lastDay = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0, 23, 59, 59, 999);
  return {
    period,
    startMs: firstDay.getTime(),
    endMs: lastDay.getTime(),
    label: `${MONTHS_ID[firstDay.getMonth()]} ${firstDay.getFullYear()}`,
  };
}

export function shiftAnchorDate(period: DashboardPeriod, anchorDate: Date, delta: -1 | 1): Date {
  if (period === 'day') {
    return new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() + delta);
  }
  if (period === 'week') {
    return new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate() + delta * 7);
  }
  return new Date(anchorDate.getFullYear(), anchorDate.getMonth() + delta, 1);
}

export function formatRupiah(amount: number): string {
  const rounded = Math.max(0, Math.round(amount));
  const formatted = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `Rp ${formatted}`;
}

function inBounds(ms: number, bounds: PeriodBounds): boolean {
  return ms >= bounds.startMs && ms <= bounds.endMs;
}

export function computeDashboardMetrics({
  labs,
  classes,
  sessions,
  enrollments,
  fines,
  payments,
  bounds,
}: {
  labs: readonly Lab[];
  classes: readonly ManagedClass[];
  sessions: readonly DashboardSession[];
  enrollments: readonly DashboardEnrollment[];
  fines: readonly DashboardFine[];
  payments: readonly DashboardPayment[];
  bounds: PeriodBounds;
}) {
  const activeLabs = labs.filter((lab) => lab.status === 'active');
  const activeClasses = classes.filter((cls) => cls.status === 'active');
  const labById = new Map(labs.map((lab) => [lab.id, lab]));
  const classById = new Map(classes.map((cls) => [cls.id, cls]));

  const enrollmentsByClass = new Map<string, number>();
  let totalActiveStudents = 0;
  for (const enrollment of enrollments) {
    if (enrollment.status !== 'active') continue;
    totalActiveStudents += 1;
    enrollmentsByClass.set(enrollment.classId, (enrollmentsByClass.get(enrollment.classId) ?? 0) + 1);
  }

  const periodSessions = sessions.filter((session) => inBounds(session.startsAt.toMillis(), bounds));

  const liveAndUpcomingSessions = sessions
    .filter(
      (session) =>
        session.status === 'open' ||
        (session.status === 'scheduled' && inBounds(session.startsAt.toMillis(), bounds)),
    )
    .sort((a, b) => {
      if (a.status === 'open' && b.status !== 'open') return -1;
      if (a.status !== 'open' && b.status === 'open') return 1;
      return a.startsAt.toMillis() - b.startsAt.toMillis();
    });

  const pastSessions = periodSessions
    .filter((session) => session.status === 'closed' || session.status === 'cancelled')
    .sort((a, b) => b.startsAt.toMillis() - a.startsAt.toMillis());

  const classActivities: ClassActivityItem[] = activeClasses
    .map((cls) => {
      const lab = labById.get(cls.labId);
      const classSessions = sessions.filter((s) => s.classId === cls.id);
      const openSession = classSessions.find((s) => s.status === 'open') ?? null;
      const scheduledInPeriod = classSessions
        .filter((s) => s.status === 'scheduled' && inBounds(s.startsAt.toMillis(), bounds))
        .sort((a, b) => a.startsAt.toMillis() - b.startsAt.toMillis())[0] ?? null;

      const activityStatus: ClassActivityStatus = openSession
        ? 'live'
        : scheduledInPeriod
          ? 'scheduled'
          : 'idle';

      return {
        classId: cls.id,
        className: cls.name,
        courseName: cls.courseName,
        labName: lab?.name ?? cls.labName ?? 'Lab belum dipilih',
        labDescription: lab?.description ?? '',
        timeZone: cls.timeZone,
        studentCount: enrollmentsByClass.get(cls.id) ?? cls.activeStudentCount ?? 0,
        activityStatus,
        activeSession: openSession ?? scheduledInPeriod,
      };
    })
    .sort((a, b) => {
      const weight = { live: 0, scheduled: 1, idle: 2 };
      if (weight[a.activityStatus] !== weight[b.activityStatus]) {
        return weight[a.activityStatus] - weight[b.activityStatus];
      }
      return a.className.localeCompare(b.className, 'id');
    });

  let paidRevenue = 0;
  let outstandingFines = 0;

  for (const fine of fines) {
    if (fine.status === 'paid') {
      const paidMs = (fine.paidAt ?? fine.updatedAt ?? fine.createdAt).toMillis();
      if (inBounds(paidMs, bounds)) paidRevenue += fine.amount;
    } else {
      if (inBounds(fine.createdAt.toMillis(), bounds)) outstandingFines += fine.amount;
    }
  }

  const fineById = new Map(fines.map((fine) => [fine.id, fine]));
  const paymentByOrderId = new Map(payments.map((payment) => [payment.orderId || payment.id, payment]));
  const financeItems: FinanceHistoryItem[] = [];
  const coveredFineIds = new Set<string>();

  for (const payment of payments) {
    const fine = fineById.get(payment.fineId);
    const txMs = (payment.paidAt ?? payment.createdAt).toMillis();
    if (!inBounds(txMs, bounds)) continue;
    coveredFineIds.add(payment.fineId);
    const snap = payment.sessionSnapshot ?? fine?.sessionSnapshot;
    const cls = classById.get(payment.classId);
    financeItems.push({
      id: `pay-${payment.id}`,
      studentName: fine?.studentNameSnapshot ?? 'Praktikan',
      nim: fine?.nimSnapshot ?? '-',
      sessionLabel: `${snap?.className ?? cls?.name ?? '-'} · ${snap?.moduleTitle ?? 'Sesi'}`,
      amount: payment.amount,
      timestampMs: txMs,
      status: payment.status,
    });
  }

  for (const fine of fines) {
    if (coveredFineIds.has(fine.id)) continue;
    const txMs = (fine.paidAt ?? fine.createdAt).toMillis();
    if (!inBounds(txMs, bounds)) continue;
    const linkedPayment = fine.latestOrderId ? paymentByOrderId.get(fine.latestOrderId) : undefined;
    const cls = classById.get(fine.classId);
    financeItems.push({
      id: `fine-${fine.id}`,
      studentName: fine.studentNameSnapshot,
      nim: fine.nimSnapshot,
      sessionLabel: `${fine.sessionSnapshot?.className ?? cls?.name ?? '-'} · ${fine.sessionSnapshot?.moduleTitle ?? 'Sesi'}`,
      amount: fine.amount,
      timestampMs: txMs,
      status: linkedPayment ? linkedPayment.status : fine.status,
    });
  }

  financeItems.sort((a, b) => b.timestampMs - a.timestampMs);

  return {
    activeLabCount: activeLabs.length,
    activeClassCount: activeClasses.length,
    totalActiveStudents,
    periodSessionCount: periodSessions.length,
    paidRevenue,
    outstandingFines,
    classActivities,
    liveAndUpcomingSessions,
    pastSessions,
    financeItems,
    classById,
    labById,
  };
}
