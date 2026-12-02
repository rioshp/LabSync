import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/hooks/useAuth';
import {
  getNotificationPermissionStatus,
  getNotificationsModule,
  openNotificationSettings,
  registerPushToken,
  requestNotificationPermission,
  unregisterPushToken,
  type NotificationPermissionStatus,
} from '@/lib/notifications';

export function resolveNotificationUrl(
  data: Record<string, unknown> | undefined,
): string | null {
  if (!data) return null;

  if (typeof data.url === 'string' && data.url.startsWith('/')) {
    return data.url;
  }

  const { type, classId, sessionId } = data;
  if (type === 'session_created' || type === 'session_opened' || type === 'session_updated') {
    if (typeof classId === 'string' && classId && typeof sessionId === 'string' && sessionId) {
      return `/praktikan/presensi?classId=${encodeURIComponent(classId)}&sessionId=${encodeURIComponent(sessionId)}`;
    }
  }

  if (type === 'session_cancelled') {
    return '/jadwal';
  }

  if (type === 'permit_decided') {
    if (typeof classId === 'string' && classId && typeof sessionId === 'string' && sessionId) {
      return `/praktikan/presensi?classId=${encodeURIComponent(classId)}&sessionId=${encodeURIComponent(sessionId)}`;
    }
    return '/praktikan/kelas';
  }

  if (type === 'fine_created' || type === 'payment_failed') {
    const fineId = typeof data.fineId === 'string' ? data.fineId : '';
    if (fineId) {
      return `/praktikan/tagihan-detail?fineId=${encodeURIComponent(fineId)}`;
    }
    return '/praktikan/tagihan';
  }

  if (type === 'payment_success') {
    return '/praktikan/riwayat-pembayaran';
  }

  return null;
}

function navigateFromNotification(
  data: Record<string, unknown> | undefined,
  router: ReturnType<typeof useRouter>,
) {
  const url = resolveNotificationUrl(data);
  if (!url) return;
  try {
    router.push(url as any);
  } catch (error) {
    console.warn('Gagal menavigasi ke url notifikasi:', url, error);
  }
}

export function useNotifications() {
  const { user, phase } = useAuth();
  const router = useRouter();
  const [status, setStatus] = useState<NotificationPermissionStatus>('undetermined');
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const previousUidRef = useRef<string | null>(null);
  const handledResponseIdRef = useRef<string | null>(null);
  const pendingNavigationRef = useRef<Record<string, unknown> | null>(null);
  const isActiveRef = useRef(false);

  const checkStatus = useCallback(async () => {
    const current = await getNotificationPermissionStatus();
    setStatus(current);
    return current;
  }, []);

  const requestPermission = useCallback(async () => {
    setLoading(true);
    try {
      const nextStatus = await requestNotificationPermission();
      setStatus(nextStatus);
      if (nextStatus === 'granted' && user?.uid) {
        const token = await registerPushToken(user.uid);
        setPushToken(token);
      }
      return nextStatus;
    } finally {
      setLoading(false);
    }
  }, [user?.uid]);

  // Handle lifecycle registrasi dan deregistrasi push token saat login/logout.
  useEffect(() => {
    const currentUid = phase === 'active' && user ? user.uid : null;
    const previousUid = previousUidRef.current;

    // Pengguna baru saja logout.
    if (previousUid && !currentUid) {
      unregisterPushToken(previousUid);
      setPushToken(null);
    }

    // Pengguna baru saja login dengan profil aktif.
    if (currentUid && currentUid !== previousUid) {
      void (async () => {
        const perm = await checkStatus();
        if (perm === 'granted' || perm === 'undetermined') {
          const token = await registerPushToken(currentUid);
          setPushToken(token);
          await checkStatus();
        }
      })();
    }

    previousUidRef.current = currentUid;
  }, [checkStatus, phase, user]);

  // Flush cold-start notification navigation once the user session becomes active.
  useEffect(() => {
    const active = phase === 'active' && !!user;
    isActiveRef.current = active;
    if (active && pendingNavigationRef.current) {
      const pending = pendingNavigationRef.current;
      pendingNavigationRef.current = null;
      const timer = setTimeout(() => {
        navigateFromNotification(pending, router);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [phase, router, user]);

  // Listener interaksi notifikasi (saat foreground, background tap, dan cold start).
  useEffect(() => {
    const notifications = getNotificationsModule();
    if (!notifications) return;

    function dispatchOrQueue(data: Record<string, unknown> | undefined) {
      if (!data) return;
      if (isActiveRef.current) {
        navigateFromNotification(data, router);
      } else {
        pendingNavigationRef.current = data;
      }
    }

    // 1. Tangani cold start (aplikasi dibuka dari kondisi mati lewat tap notifikasi).
    void notifications.getLastNotificationResponseAsync().then((response) => {
      if (response && response.notification.request.identifier !== handledResponseIdRef.current) {
        handledResponseIdRef.current = response.notification.request.identifier;
        const data = response.notification.request.content.data as Record<string, unknown>;
        dispatchOrQueue(data);
      }
    });

    // 2. Listener tap notifikasi saat aplikasi di background atau minimised.
    const responseSub = notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as Record<string, unknown>;
      dispatchOrQueue(data);
    });

    // 3. Listener notifikasi diterima saat aplikasi di foreground.
    const receivedSub = notifications.addNotificationReceivedListener((_notification) => {
      // Notifikasi otomatis ditampilkan oleh setNotificationHandler di foreground.
    });

    return () => {
      responseSub.remove();
      receivedSub.remove();
    };
  }, [router]);

  return {
    status,
    pushToken,
    loading,
    requestPermission,
    refreshStatus: checkStatus,
    openSettings: openNotificationSettings,
  };
}
