import { useRef, useState } from 'react';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { useLive } from '@/features/participation/data';
import { Card, Feedback, Page } from '@/features/participation/ui';
import { useAuth } from '@/hooks/useAuth';
import { mutationError } from '@/lib/mutations';
import {
  DEFAULT_PRACTICUM_POLICY,
  PRACTICUM_POLICY_PATH,
  savePracticumPolicy,
  type PracticumPolicy,
} from '@/lib/practicum-policy';

const fields = [
  ['radiusMeters', 'Radius presensi (meter)'],
  ['gracePeriodMinutes', 'Toleransi keterlambatan (menit)'],
  ['fineAmount', 'Denda keterlambatan (rupiah)'],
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
    try {
      await savePracticumPolicy({
        radiusMeters: parseField(draft.radiusMeters ?? String(current.radiusMeters)),
        gracePeriodMinutes: parseField(
          draft.gracePeriodMinutes ?? String(current.gracePeriodMinutes),
        ),
        fineAmount: parseField(draft.fineAmount ?? String(current.fineAmount)),
      });
      setDraft({});
    } catch (err) {
      setError(mutationError(err));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Page detail title="Kebijakan presensi" subtitle="Berlaku untuk semua lab dan kelas.">
      <Feedback {...policy} retry={() => setAttempt((value) => value + 1)} />
      {!policy.loading && !policy.error ? (
        <Card>
          {fields.map(([key, label]) => (
            <AuthField
              key={key}
              label={label}
              value={draft[key] ?? String(current[key])}
              onChangeText={(value) => setDraft((state) => ({ ...state, [key]: value }))}
              editable={!busy}
              keyboardType={key === 'radiusMeters' ? 'decimal-pad' : 'number-pad'}
            />
          ))}
          <AuthError message={error} />
          <AuthButton
            title="Simpan kebijakan"
            busy={busy}
            disabled={policy.offline}
            onPress={save}
          />
        </Card>
      ) : null}
    </Page>
  );
}
