import { useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AuthButton, AuthError } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { classLocalDateTime, formatDateTime } from '@/features/academic/time';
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
          {sessionData.status === 'open' && sessionData.openedAt && policy.data ? (
            <Text style={styles.muted}>
              Dibuka {classLocalDateTime(sessionData.openedAt.toDate(), context.data.timeZone).time}{' '}
              · Batas tepat waktu{' '}
              {
                classLocalDateTime(
                  new Date(
                    sessionData.openedAt.toMillis() + policy.data.gracePeriodMinutes * 60_000,
                  ),
                  context.data.timeZone,
                ).time
              }
            </Text>
          ) : null}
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
              <View style={local.policyStrip}>
                <View style={local.policyPill}>
                  <Text style={local.policyLabel}>Radius</Text>
                  <Text style={local.policyVal}>{policy.data.radiusMeters} m</Text>
                </View>
                <View style={local.policyPill}>
                  <Text style={local.policyLabel}>Toleransi</Text>
                  <Text style={local.policyVal}>{policy.data.gracePeriodMinutes} mnt</Text>
                </View>
                <View style={local.policyPill}>
                  <Text style={local.policyLabel}>Denda</Text>
                  <Text style={local.policyVal}>
                    {policy.data.fineAmount > 0 ? formatRupiah(policy.data.fineAmount) : 'Rp0'}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  local.geofenceCard,
                  proximity?.inside
                    ? local.geofenceInside
                    : proximity
                      ? local.geofenceOutside
                      : null,
                ]}
              >
                <View
                  style={[
                    local.pinCircle,
                    proximity?.inside
                      ? local.pinCircleInside
                      : proximity
                        ? local.pinCircleOutside
                        : null,
                  ]}
                >
                  <SymbolView
                    name={{ ios: 'mappin.and.ellipse', android: 'location_on', web: 'location_on' } as never}
                    tintColor={
                      proximity?.inside
                        ? BrandColors.success
                        : proximity
                          ? BrandColors.danger
                          : BrandColors.ink
                    }
                    size={22}
                  />
                </View>
                <Text style={local.geofenceTitle}>
                  {proximity
                    ? proximity.inside
                      ? 'Di Dalam Area Presensi'
                      : 'Di Luar Area Presensi'
                    : 'Memeriksa Lokasi GPS'}
                </Text>
                <Text style={local.geofenceSub}>
                  {lab.data.name} · Batas {policy.data.radiusMeters} m
                </Text>
                <View style={local.geofencePills}>
                  {proximity ? (
                    <Text
                      style={[
                        local.metricPill,
                        proximity.inside ? local.metricPillOk : local.metricPillDanger,
                      ]}
                    >
                      {proximity.inside ? 'Valid' : 'Jarak'} · {Math.round(proximity.distanceMeters)} m
                    </Text>
                  ) : null}
                  {location.sample?.accuracy != null ? (
                    <Text style={local.metricPill}>
                      Akurasi ±{Math.round(location.sample.accuracy)} m
                    </Text>
                  ) : null}
                </View>
              </View>

              {policy.data.fineAmount > 0 ? (
                <View style={local.lateNotice}>
                  <Text style={local.lateNoticeText}>
                    Presensi melewati toleransi {policy.data.gracePeriodMinutes} menit akan tercatat
                    terlambat dan dikenakan denda {formatRupiah(policy.data.fineAmount)}.
                  </Text>
                </View>
              ) : null}

              <AuthError message={locationMessage} />
              <LocationStatus location={location} />
              <AuthButton
                title="Konfirmasi presensi →"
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

const local = StyleSheet.create({
  policyStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  policyPill: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  policyLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: BrandColors.muted,
  },
  policyVal: {
    fontSize: 13,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  geofenceCard: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.pageBackground,
    paddingVertical: 18,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 6,
  },
  geofenceInside: {
    borderColor: BrandColors.success,
    backgroundColor: BrandColors.successSoft,
  },
  geofenceOutside: {
    borderColor: BrandColors.danger,
    backgroundColor: BrandColors.paper,
  },
  pinCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: BrandColors.paper,
    borderWidth: 1,
    borderColor: BrandColors.line,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  pinCircleInside: {
    borderColor: BrandColors.success,
  },
  pinCircleOutside: {
    borderColor: BrandColors.danger,
  },
  geofenceTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: BrandColors.ink,
    textAlign: 'center',
  },
  geofenceSub: {
    fontSize: 12,
    color: BrandColors.muted,
    textAlign: 'center',
  },
  geofencePills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 4,
  },
  metricPill: {
    fontSize: 12,
    fontWeight: '700',
    color: BrandColors.ink,
    backgroundColor: BrandColors.paper,
    borderWidth: 1,
    borderColor: BrandColors.line,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  metricPillOk: {
    borderColor: BrandColors.success,
    color: BrandColors.success,
  },
  metricPillDanger: {
    borderColor: BrandColors.danger,
    color: BrandColors.danger,
  },
  lateNotice: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: BrandColors.line,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  lateNoticeText: {
    fontSize: 12,
    lineHeight: 18,
    color: BrandColors.muted,
  },
});
