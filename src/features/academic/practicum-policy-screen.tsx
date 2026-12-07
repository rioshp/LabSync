import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { BrandColors } from '@/constants/theme';
import { useLive } from '@/features/participation/data';
import { Card, Feedback, Page, styles } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import { mutationError } from '@/lib/mutations';
import {
  DEFAULT_PRACTICUM_POLICY,
  PRACTICUM_POLICY_PATH,
  savePracticumPolicy,
  type PracticumPolicy,
} from '@/lib/practicum-policy';

const fields = [
  ['radiusMeters', 'Radius presensi (meter)', 'Rentang yang diizinkan: 10–100 meter.'],
  ['gracePeriodMinutes', 'Toleransi keterlambatan (menit)', 'Batas waktu setelah sesi dibuka sebelum dianggap terlambat.'],
  ['fineAmount', 'Denda keterlambatan (rupiah)', 'Nominal tagihan otomatis untuk presensi terlambat (0 untuk tanpa denda).'],
] as const;

function parseField(value: string) {
  return value.trim() ? Number(value.trim().replace(',', '.')) : Number.NaN;
}

export default function PracticumPolicyScreen() {
  const { user, role } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<Partial<Record<keyof PracticumPolicy, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const lock = useRef(false);
  const scope = role === 'aslab' ? (user?.uid ?? '') : '';
  const policy = useLive<PracticumPolicy>(
    scope,
    scope ? { kind: 'doc', path: PRACTICUM_POLICY_PATH } : null,
    attempt,
  );
  const current = policy.data ?? DEFAULT_PRACTICUM_POLICY;

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await savePracticumPolicy({
        radiusMeters: parseField(draft.radiusMeters ?? String(current.radiusMeters)),
        gracePeriodMinutes: parseField(
          draft.gracePeriodMinutes ?? String(current.gracePeriodMinutes),
        ),
        fineAmount: parseField(draft.fineAmount ?? String(current.fineAmount)),
      });
      setDraft({});
      setSaved(true);
    } catch (err) {
      setError(mutationError(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Page detail title="Kebijakan presensi" subtitle="Berlaku untuk semua lab dan kelas." backdrop="topo">
      <Feedback {...policy} retry={() => setAttempt((value) => value + 1)} />
      {!policy.loading && !policy.error ? (
        <>
          <View style={local.pillStrip}>
            <View style={local.pill}>
              <Text style={local.pillLabel}>Radius</Text>
              <Text style={local.pillValue}>{current.radiusMeters} m</Text>
            </View>
            <View style={local.pill}>
              <Text style={local.pillLabel}>Toleransi</Text>
              <Text style={local.pillValue}>{current.gracePeriodMinutes} mnt</Text>
            </View>
            <View style={local.pill}>
              <Text style={local.pillLabel}>Denda</Text>
              <Text style={local.pillValue}>Rp{current.fineAmount.toLocaleString('id-ID')}</Text>
            </View>
          </View>
          <Card>
            {fields.map(([key, label, hint]) => (
              <View key={key} style={local.fieldGroup}>
                <AuthField
                  label={label}
                  value={draft[key] ?? String(current[key])}
                  onChangeText={(value) => {
                    setSaved(false);
                    setDraft((state) => ({ ...state, [key]: value }));
                  }}
                  editable={!busy}
                  keyboardType={key === 'radiusMeters' ? 'decimal-pad' : 'number-pad'}
                />
                <Text style={local.hint}>{hint}</Text>
              </View>
            ))}
            <View style={local.noteBox}>
              <Text style={styles.muted}>
                Perubahan berlaku untuk presensi berikutnya. Catatan hadir yang sudah tersimpan
                tetap mempertahankan snapshot kebijakan saat presensi dilakukan.
              </Text>
            </View>
            <AuthError message={error} />
            {saved ? (
              <View style={local.successBox}>
                <Text accessibilityLiveRegion="polite" style={local.successText}>
                  Kebijakan presensi berhasil disimpan.
                </Text>
              </View>
            ) : null}
            <AuthButton
              title="Simpan kebijakan"
              busy={busy}
              disabled={policy.offline}
              onPress={save}
            />
          </Card>
        </>
      ) : null}
    </Page>
  );
}

const local = StyleSheet.create({
  pillStrip: {
    flexDirection: 'row',
    gap: 8,
  },
  pill: {
    flex: 1,
    backgroundColor: BrandColors.paper,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: BrandColors.line,
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 2,
  },
  pillLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: BrandColors.muted,
  },
  pillValue: {
    fontSize: 14,
    fontWeight: '800',
    color: BrandColors.ink,
  },
  fieldGroup: {
    gap: 4,
  },
  hint: {
    fontSize: 12,
    lineHeight: 17,
    color: BrandColors.muted,
  },
  noteBox: {
    borderRadius: 12,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  successBox: {
    borderRadius: 12,
    backgroundColor: BrandColors.soft,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  successText: {
    color: BrandColors.ink,
    fontSize: 13,
    fontWeight: '700',
  },
});
