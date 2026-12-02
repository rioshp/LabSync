import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { AuthButton, AuthError, AuthField } from '@/components/auth-screen';
import { useAslabScope } from '@/features/aslab/management-data';
import { useManagementAction } from '@/features/aslab/management-ui';
import { useLive } from '@/features/participation/data';
import { Card, Feedback, Page, styles } from '@/features/participation/ui';
import { mutate, newRequestId } from '@/lib/mutations';
import { PRACTICUM_POLICY_PATH, type PracticumPolicy } from '@/lib/practicum-policy';

import LabLocationPicker, { type LabLocationDraft } from './lab-location-picker';
import type { Lab } from './types';

export default function LabForm() {
  const uid = useAslabScope();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [attempt, setAttempt] = useState(0);
  const lab = useLive<Lab>(
    uid,
    uid && id && !id.includes('/') ? { kind: 'doc', path: `labs/${id}` } : null,
    attempt,
  );
  return (
    <Page detail title={id ? 'Ubah ruangan lab' : 'Tambah ruangan lab'}>
      <Feedback {...lab} retry={() => setAttempt((value) => value + 1)} />
      {!lab.loading && !lab.error ? (
        id && lab.data?.aslabUid !== uid ? (
          <Card title="Laboratorium tidak dapat dikelola." />
        ) : (
          <LabEditor key={id ?? 'new'} uid={uid} lab={lab.data} />
        )
      ) : null}
    </Page>
  );
}

function LabEditor({ uid, lab }: { uid: string; lab: Lab | null }) {
  const [requestId] = useState(newRequestId);
  const [name, setName] = useState(lab?.name ?? '');
  const [description, setDescription] = useState(lab?.description ?? '');
  const [location, setLocation] = useState<LabLocationDraft | null>(
    lab ? { latitude: lab.latitude, longitude: lab.longitude } : null,
  );
  const [picking, setPicking] = useState(false);
  const action = useManagementAction();
  const policy = useLive<PracticumPolicy>(uid, { kind: 'doc', path: PRACTICUM_POLICY_PATH });

  async function save() {
    if (!location) return;
    const done = await action.run(() =>
      mutate(lab ? 'updateLab' : 'createLab', {
        labId: lab?.id,
        requestId,
        name,
        description,
        ...location,
      }),
    );
    if (done) {
      if (router.canGoBack()) router.back();
      else router.replace('/aslab/lab');
    }
  }

  return (
    <Card>
      <AuthField label="Nama ruangan" value={name} onChangeText={setName} maxLength={100} />
      <AuthField
        label="Deskripsi lokasi"
        value={description}
        onChangeText={setDescription}
        maxLength={500}
        multiline
      />
      <Text style={styles.muted}>
        {location
          ? `${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`
          : 'Belum memilih lokasi.'}
      </Text>
      <AuthButton
        title="Pilih lokasi di peta"
        variant="outline"
        onPress={() => setPicking(true)}
        disabled={action.busy}
      />
      <AuthError message={action.error} />
      <AuthButton
        title="Simpan ruangan"
        busy={action.busy}
        disabled={!name.trim() || !location}
        onPress={() => void save()}
      />
      {picking ? (
        <LabLocationPicker
          value={location}
          radiusMeters={policy.data?.radiusMeters}
          onCancel={() => setPicking(false)}
          onConfirm={(value) => {
            setLocation(value);
            setPicking(false);
          }}
        />
      ) : null}
    </Card>
  );
}
