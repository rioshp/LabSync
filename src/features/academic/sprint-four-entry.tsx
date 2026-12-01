import { router } from 'expo-router';

import { AuthButton } from '@/components/auth-screen';
import { Card, Page } from '@/features/participation/ui';

export function AslabHome() {
  return (
    <Page tabScreen backdrop="waves">
      <Card title="Laboratorium">
        <AuthButton title="Lihat lab dan kelas" onPress={() => router.push('/aslab/lab')} />
      </Card>
      <Card title="Presensi">
        <AuthButton
          title="Kebijakan presensi"
          variant="outline"
          onPress={() => router.push('/aslab/policy')}
        />
      </Card>
    </Page>
  );
}

export function StudentFinesEntry() {
  return (
    <Page tabScreen backdrop="waves">
      <Card title="Rincian tagihan akan tersedia di sini." />
    </Page>
  );
}
