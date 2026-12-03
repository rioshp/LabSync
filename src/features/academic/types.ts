import type { Timestamp } from '@react-native-firebase/firestore';

export type AcademicSessionStatus = 'scheduled' | 'open' | 'closed' | 'cancelled';

export type AcademicClass = {
  id: string;
  name: string;
  timeZone: string;
  status: 'active' | 'archived';
  unfinishedSessionCount: number;
  labId?: string;
  labName?: string;
};

export type Enrollment = {
  id: string;
  classId: string;
  assistantUid: string;
  studentUid: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
  status: 'active' | 'removed';
};

export type AcademicSession = {
  id: string;
  classId: string;
  className: string;
  module: string;
  room: string;
  labId?: string;
  startsAt: Timestamp;
  endsAt: Timestamp;
  date: string;
  endDate: string;
  startTime: string;
  endTime: string;
  timeZone: string;
  status: AcademicSessionStatus;
  presentCount?: number;
  lateCount?: number;
  excusedCount?: number;
};

export type AttendanceRecord = {
  id: string;
  studentUid: string;
  studentNameSnapshot: string;
  nimSnapshot: string;
  checkedInAt: Timestamp;
  attendanceStatus?: 'on_time' | 'late';
  fineAmount?: number;
};

export type ReviewSummary = {
  id: string;
  totalSubmitted: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  failedCount: number;
  pendingCount: number;
};

export type SessionReview = {
  id: string;
  studentUid: string;
  studentNameSnapshot?: string;
  nimSnapshot?: string;
  text: string;
  submittedAt: Timestamp;
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  analysisStatus: 'pending' | 'processing' | 'succeeded' | 'failed';
};

export type ScheduleState = { sessions: AcademicSession[]; loading: boolean };
