import { Stack } from 'expo-router';

import { BrandColors } from '@/constants/theme';
import { AssistantClassesProvider } from '@/features/academic/useAcademic';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { useNotifications } from '@/hooks/useNotifications';

export default function RootLayout() {
  return (
    <AuthProvider>
      <RootNavigator />
    </AuthProvider>
  );
}

function RootNavigator() {
  const { user, phase, role } = useAuth();
  useNotifications();
  const signedIn = phase === 'active';

  return (
    <AssistantClassesProvider uid={signedIn && role === 'asisten' ? user?.uid : undefined}>
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'ios_from_right',
          animationDuration: 220,
          gestureEnabled: true,
          fullScreenGestureEnabled: true,
          freezeOnBlur: true,
          contentStyle: { backgroundColor: BrandColors.pageBackground },
        }}
      >
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Protected guard={!user}>
          <Stack.Screen name="register" options={{ animation: 'fade' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Protected guard={role === 'asisten'}>
            <Stack.Screen name="asisten/kelas" />
            <Stack.Screen name="asisten/sesi" />
          </Stack.Protected>
          <Stack.Protected guard={role === 'aslab'}>
            <Stack.Screen name="aslab/ruangan-lab" />
            <Stack.Screen name="aslab/mata-kuliah" />
            <Stack.Screen name="aslab/kelas-list" />
            <Stack.Screen name="aslab/policy" />
            <Stack.Screen name="aslab/lab-form" />
            <Stack.Screen name="aslab/course-form" />
            <Stack.Screen name="aslab/class-form" />
            <Stack.Screen name="aslab/class-detail" />
            <Stack.Screen name="aslab/bulk-kelas" />
            <Stack.Screen name="aslab/bulk-praktikan" />
            <Stack.Screen name="aslab/bulk-asprak" />
            <Stack.Screen name="aslab/sesi-detail" />
          </Stack.Protected>
          <Stack.Protected guard={role === 'praktikan'}>
            <Stack.Screen name="praktikan/kelas-detail" />
            <Stack.Screen name="praktikan/presensi" />
            <Stack.Screen name="praktikan/check-in" />
            <Stack.Screen name="praktikan/ajukan-izin" />
            <Stack.Screen name="praktikan/ulasan" />
            <Stack.Screen name="praktikan/tagihan-detail" />
            <Stack.Screen name="praktikan/riwayat-pembayaran" />
          </Stack.Protected>
        </Stack.Protected>
      </Stack>
    </AssistantClassesProvider>
  );
}
