const assert = require('node:assert/strict');
const { test } = require('node:test');
const { loadTypeScript } = require('./load-typescript.cjs');

const {
  computeDashboardMetrics,
  formatRupiah,
  getPeriodBounds,
  shiftAnchorDate,
} = loadTypeScript('src/features/dashboard/period.ts', {});

function ts(iso) {
  const ms = new Date(iso).getTime();
  return { toMillis: () => ms };
}

test('getPeriodBounds computes day, week (Mon-Sun), and month boundaries', () => {
  // Wednesday, 2 Dec 2026
  const anchor = new Date(2026, 11, 2, 14, 30, 0);

  const day = getPeriodBounds('day', anchor);
  assert.equal(day.startMs, new Date(2026, 11, 2, 0, 0, 0, 0).getTime());
  assert.equal(day.endMs, new Date(2026, 11, 2, 23, 59, 59, 999).getTime());
  assert.equal(day.label, '2 Des 2026');

  const week = getPeriodBounds('week', anchor);
  assert.equal(week.startMs, new Date(2026, 11, 0, 0, 0, 0, 0).getTime()); // 30 Nov 2026 (Mon)
  assert.equal(week.endMs, new Date(2026, 11, 6, 23, 59, 59, 999).getTime()); // 6 Dec 2026 (Sun)

  const month = getPeriodBounds('month', anchor);
  assert.equal(month.startMs, new Date(2026, 11, 1, 0, 0, 0, 0).getTime());
  assert.equal(month.endMs, new Date(2026, 11, 31, 23, 59, 59, 999).getTime());
  assert.equal(month.label, 'Desember 2026');
});

test('shiftAnchorDate moves cleanly across day, week, and month', () => {
  const anchor = new Date(2026, 11, 2);
  assert.equal(shiftAnchorDate('day', anchor, -1).getDate(), 1);
  assert.equal(shiftAnchorDate('week', anchor, 1).getDate(), 9);
  assert.equal(shiftAnchorDate('month', anchor, -1).getMonth(), 10);
});

test('formatRupiah formats IDR amounts with dot thousands separators', () => {
  assert.equal(formatRupiah(0), 'Rp 0');
  assert.equal(formatRupiah(10000), 'Rp 10.000');
  assert.equal(formatRupiah(1250000), 'Rp 1.250.000');
});

test('computeDashboardMetrics aggregates KPIs, class statuses, sessions, and finances by period', () => {
  const anchor = new Date(2026, 11, 2, 10, 0, 0);
  const dayBounds = getPeriodBounds('day', anchor);
  const monthBounds = getPeriodBounds('month', anchor);

  const labs = [
    { id: 'lab1', name: 'Lab A', description: 'Lt 2', status: 'active', latitude: 0, longitude: 0, aslabUid: 'a1' },
    { id: 'lab2', name: 'Lab B', description: 'Lt 3', status: 'archived', latitude: 0, longitude: 0, aslabUid: 'a1' },
  ];
  const classes = [
    {
      id: 'cls1',
      name: 'PPK C1',
      courseId: 'c1',
      courseName: 'PPK',
      labId: 'lab1',
      labName: 'Lab A',
      timeZone: 'Asia/Jakarta',
      status: 'active',
      aslabUid: 'a1',
      asprakUids: ['asp1'],
      activeStudentCount: 1,
      unfinishedSessionCount: 1,
    },
    {
      id: 'cls2',
      name: 'PPK C2',
      courseId: 'c1',
      courseName: 'PPK',
      labId: 'lab1',
      labName: 'Lab A',
      timeZone: 'Asia/Jakarta',
      status: 'active',
      aslabUid: 'a1',
      asprakUids: ['asp1'],
      activeStudentCount: 1,
      unfinishedSessionCount: 1,
    },
  ];
  const enrollments = [
    { id: 'cls1~s1', classId: 'cls1', studentUid: 's1', status: 'active' },
    { id: 'cls2~s2', classId: 'cls2', studentUid: 's2', status: 'active' },
    { id: 'cls2~s3', classId: 'cls2', studentUid: 's3', status: 'removed' },
  ];
  const sessions = [
    {
      id: 'ses1',
      classId: 'cls1',
      labId: 'lab1',
      moduleTitle: 'Modul 1',
      room: 'Lab A',
      startsAt: ts('2026-12-02T08:00:00+07:00'),
      endsAt: ts('2026-12-02T10:00:00+07:00'),
      status: 'open',
    },
    {
      id: 'ses2',
      classId: 'cls2',
      labId: 'lab1',
      moduleTitle: 'Modul 2',
      room: 'Lab A',
      startsAt: ts('2026-12-04T08:00:00+07:00'),
      endsAt: ts('2026-12-04T10:00:00+07:00'),
      status: 'scheduled',
    },
    {
      id: 'ses3',
      classId: 'cls1',
      labId: 'lab1',
      moduleTitle: 'Modul 0',
      room: 'Lab A',
      startsAt: ts('2026-12-02T06:00:00+07:00'),
      endsAt: ts('2026-12-02T07:00:00+07:00'),
      status: 'closed',
      presentCount: 10,
      lateCount: 2,
      excusedCount: 1,
    },
  ];
  const fines = [
    {
      id: 'ses3~s1',
      studentUid: 's1',
      studentNameSnapshot: 'Budi',
      nimSnapshot: '235150',
      classId: 'cls1',
      sessionId: 'ses3',
      amount: 10000,
      status: 'paid',
      latestOrderId: 'ord1',
      createdAt: ts('2026-12-02T06:20:00+07:00'),
      paidAt: ts('2026-12-02T09:00:00+07:00'),
    },
    {
      id: 'ses3~s2',
      studentUid: 's2',
      studentNameSnapshot: 'Siti',
      nimSnapshot: '235151',
      classId: 'cls1',
      sessionId: 'ses3',
      amount: 10000,
      status: 'unpaid',
      latestOrderId: null,
      createdAt: ts('2026-12-05T06:20:00+07:00'),
      paidAt: null,
    },
  ];
  const payments = [
    {
      id: 'ord1',
      orderId: 'ord1',
      fineId: 'ses3~s1',
      studentUid: 's1',
      classId: 'cls1',
      sessionId: 'ses3',
      amount: 10000,
      status: 'success',
      createdAt: ts('2026-12-02T08:55:00+07:00'),
      paidAt: ts('2026-12-02T09:00:00+07:00'),
    },
  ];

  const dayMetrics = computeDashboardMetrics({
    labs,
    classes,
    sessions,
    enrollments,
    fines,
    payments,
    bounds: dayBounds,
  });

  assert.equal(dayMetrics.activeLabCount, 1);
  assert.equal(dayMetrics.activeClassCount, 2);
  assert.equal(dayMetrics.totalActiveStudents, 2);
  assert.equal(dayMetrics.periodSessionCount, 2);
  assert.equal(dayMetrics.paidRevenue, 10000);
  assert.equal(dayMetrics.outstandingFines, 0);
  assert.equal(dayMetrics.pastSessions.length, 1);
  assert.equal(dayMetrics.liveAndUpcomingSessions.length, 1);
  assert.equal(dayMetrics.financeItems.length, 1);
  assert.equal(dayMetrics.classActivities[0].activityStatus, 'live');
  assert.equal(dayMetrics.classActivities[1].activityStatus, 'idle');

  const monthMetrics = computeDashboardMetrics({
    labs,
    classes,
    sessions,
    enrollments,
    fines,
    payments,
    bounds: monthBounds,
  });

  assert.equal(monthMetrics.periodSessionCount, 3);
  assert.equal(monthMetrics.outstandingFines, 10000);
  assert.equal(monthMetrics.liveAndUpcomingSessions.length, 2);
  assert.equal(monthMetrics.financeItems.length, 2);
  assert.equal(monthMetrics.classActivities[1].activityStatus, 'scheduled');
});
