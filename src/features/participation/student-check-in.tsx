import { useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { AuthButton, AuthError } from '@/components/auth-screen';
import { formatDateTime } from '@/features/academic/time';
import { formatRupiah } from '@/features/dashboard/period';
import { LocationStatus } from '@/features/labs/location-status';
import { useDeviceLocation } from '@/features/labs/useLabs';
import { useAuth } from '@/hooks/useAuth';
import {
  evaluateLabProximity,
  getFreshLocation,
  LocationError,
  type Coordinates,
} from '@/lib/location';
import { mutate, mutationError } from '@/lib/mutations';
import { notifyFineCreatedLocal } from '@/lib/notifications';
import { PRACTICUM_POLICY_PATH, type PracticumPolicy } from '@/lib/practicum-policy';
import { useLive, type Attendance, type ClassInfo, type Permit, type Session } from './data';
import { Card, Feedback, Page, styles } from './ui';

type CheckInLab = Coordinates & { name: string; status: 'active' | 'archived' };

export default function StudentCheckIn() {
  const { user, role } = useAuth();
  const params = useLocalSearchParams<{ classId?: string; sessionId?: string }>();
  const classId = typeof params.classId === 'string' ? params.classId : '';
  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
  if (
    !user ||
    role !== 'praktikan' ||
    !classId ||
    !sessionId ||
    classId.includes('/') ||
    sessionId.includes('/')
  ) {
    return (
      <Page detail title="Presensi">
        <Card title="Sesi tidak dapat diakses." />
      </Page>
    );
  }
  return (
    <CheckIn
      key={`${user.uid}:${classId}:${sessionId}`}
      uid={user.uid}
      classId={classId}
      sessionId={sessionId}
    />
  );
}

function CheckIn({ uid, classId, sessionId }: { uid: string; classId: string; sessionId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const session = useLive<Session>(uid, { kind: 'doc', path: `sessions/${sessionId}` }, attempt);
  const context = useLive<ClassInfo>(uid, { kind: 'doc', path: `classes/${classId}` }, attempt);
  const attendance = useLive<Attendance>(
    uid,
    { kind: 'doc', path: `attendances/${sessionId}~${uid}` },
    attempt,
  );
  const permit = useLive<Permit>(
    uid,
    { kind: 'doc', path: `permits/${sessionId}~${uid}` },
    attempt,
  );
  const sessionData = session.data?.classId === classId ? session.data : null;
  const labId = sessionData?.labId;
  const policy = useLive<PracticumPolicy>(
    uid,
    { kind: 'doc', path: PRACTICUM_POLICY_PATH },
    attempt,
  );
  const lab = useLive<CheckInLab>(
    uid,
    labId ? { kind: 'doc', path: `labs/${labId}` } : null,
    attempt,
  );
  const present = !!attendance.data || sent;
  const blockedPermit = permit.data?.status === 'pending' || permit.data?.status === 'approved';
  const eligible =
    !present &&
    !blockedPermit &&
    sessionData?.status === 'open' &&
    lab.data?.status === 'active' &&
    !!policy.data;
  const location = useDeviceLocation(eligible);
  const sources = [session, context, attendance, permit, lab, policy];
  const loading = sources.some((source) => source.loading);
  const dataError = sources.find((source) => source.error)?.error ?? null;
  const offline = sources.some((source) => source.offline);
  let proximity: ReturnType<typeof evaluateLabProximity> | null = null;
  let locationMessage: string | null = null;
  if (eligible && location.sample && lab.data && policy.data) {
    try {
      proximity = evaluateLabProximity(
        location.sample,
        lab.data,
        policy.data.radiusMeters,
        location.now,
      );
    } catch (err) {
      locationMessage = err instanceof Error ? err.message : 'Lokasi belum siap.';
    }
  }
  async function submit() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const sample = await getFreshLocation();
      const result = (await mutate('checkIn', { classId, sessionId, location: sample })) as
        | { id: string; fineId?: string | null }
        | undefined;
      if (result?.fineId && sessionData && context.data && policy.data) {
        void notifyFineCreatedLocal({
          fineId: result.fineId,
          moduleTitle: sessionData.moduleTitle,
          className: context.data.name,
          amount: policy.data.fineAmount,
        });
      }
      setSent(true);
    } catch (err) {
      setError(err instanceof LocationError ? err.message : mutationError(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <Page detail title="Presensi lokasi" subtitle={sessionData?.moduleTitle}>
      <Feedback
        loading={loading}
        error={dataError}
        offline={offline}
        retry={() => setAttempt((n) => n + 1)}
      />
      {context.data && sessionData ? (
        <Card title={context.data.name}>
          <Text style={styles.text}>{lab.data?.name ?? sessionData.room}</Text>
          <Text style={styles.muted}>
            {formatDateTime(sessionData.startsAt.toDate(), context.data.timeZone)}
          </Text>
          <Text style={styles.badgeSoft}>
            Status sesi:{' '}
            {sessionData.status === 'open'
              ? 'Dibuka'
              : sessionData.status === 'closed'
                ? 'Selesai'
                : sessionData.status === 'scheduled'
                  ? 'Terjadwal'
                  : 'Dibatalkan'}
          </Text>
        </Card>
      ) : null}
      {present ? (
        <Card title="Kehadiran sudah tercatat">
          {attendance.data ? (
            <Text style={attendance.data.attendanceStatus === 'late' ? styles.badgeDanger : styles.badgeSuccess}>
              {attendance.data.attendanceStatus === 'late'
                ? `Terlambat (${attendance.data.lateMinutes ?? 0} menit)`
                : 'Tepat Waktu'}
            </Text>
          ) : null}
          <Text style={styles.text}>
            {attendance.data && context.data
              ? formatDateTime(attendance.data.checkedInAt.toDate(), context.data.timeZone)
              : 'Presensi berhasil disimpan di server.'}
          </Text>
          {attendance.data?.attendanceStatus === 'late' &&
          attendance.data.fineId &&
          typeof attendance.data.fineAmount === 'number' ? (
            <Text style={styles.muted}>
              Tagihan denda: {formatRupiah(attendance.data.fineAmount)}
            </Text>
          ) : null}
        </Card>
      ) : !loading && !dataError ? (
        <Card title="Pemeriksaan lokasi">
          {blockedPermit ? (
            <Text style={styles.text}>
              Izin menunggu atau sudah disetujui. Presensi tidak tersedia.
            </Text>
          ) : sessionData?.status !== 'open' ? (
            <Text style={styles.text}>Presensi hanya tersedia saat sesi dibuka asisten.</Text>
          ) : !labId ? (
            <Text style={styles.text}>Lokasi sesi belum disiapkan asisten.</Text>
          ) : !lab.data || lab.data.status !== 'active' ? (
            <Text style={styles.text}>Laboratorium tidak aktif. Hubungi asisten.</Text>
          ) : !policy.data ? (
            <Text style={styles.text}>Kebijakan presensi belum diatur oleh Aslab.</Text>
          ) : (
            <>
              <Text style={styles.text}>
                Batas area presensi: {policy.data.radiusMeters} meter.
              </Text>
              <Text style={styles.muted}>
                Toleransi keterlambatan: {policy.data.gracePeriodMinutes} menit
                {policy.data.fineAmount > 0
                  ? ` · Denda terlambat: ${formatRupiah(policy.data.fineAmount)}`
                  : ''}
              </Text>
              {proximity ? (
                <Text style={styles.text}>
                  {proximity.inside ? 'Di dalam' : 'Di luar'} area · jarak{' '}
                  {Math.round(proximity.distanceMeters)} m.
                </Text>
              ) : null}
              {location.sample?.accuracy != null ? (
                <Text style={styles.muted}>
                  Akurasi GPS ±{Math.round(location.sample.accuracy)} m
                </Text>
              ) : null}
              <AuthError message={locationMessage} />
              <LocationStatus location={location} />
              <AuthButton
                title="Konfirmasi presensi"
                busy={busy}
                disabled={offline || !proximity?.inside || !!locationMessage}
                onPress={() => void submit()}
              />
            </>
          )}
        </Card>
      ) : null}
      <AuthError message={error} />
    </Page>
  );
}
