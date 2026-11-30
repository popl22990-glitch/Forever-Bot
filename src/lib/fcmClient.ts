import { getMessaging, getToken, isSupported, onMessage, type MessagePayload } from 'firebase/messaging';
import app from './firebase';

export interface FcmSupportResult {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  vapidConfigured: boolean;
  reason?: string;
}

export function getFirebaseVapidKey(): string {
  return String(import.meta.env?.VITE_FIREBASE_VAPID_KEY || '').trim();
}

export async function getFcmBrowserSupport(): Promise<FcmSupportResult> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return {
      supported: false,
      permission: 'unsupported',
      vapidConfigured: Boolean(getFirebaseVapidKey()),
      reason: 'This browser does not support Web Push / Service Worker notifications.',
    };
  }

  const supported = await isSupported().catch(() => false);
  const vapidConfigured = Boolean(getFirebaseVapidKey());

  if (!supported) {
    return {
      supported: false,
      permission: Notification.permission,
      vapidConfigured,
      reason: 'Firebase Cloud Messaging is not supported in this browser context (HTTPS or installed PWA required on iOS/Android).',
    };
  }

  return {
    supported: true,
    permission: Notification.permission,
    vapidConfigured,
    reason: vapidConfigured
      ? undefined
      : 'VITE_FIREBASE_VAPID_KEY is not configured yet in environment settings.',
  };
}

export async function registerBrowserFcmToken(): Promise<{
  ok: boolean;
  token?: string;
  missingVapidKey?: boolean;
  error?: string;
}> {
  const support = await getFcmBrowserSupport();
  if (!support.supported) {
    return { ok: false, error: support.reason || 'Push notifications are not supported on this browser.' };
  }

  const vapidKey = getFirebaseVapidKey();
  if (!vapidKey) {
    return {
      ok: false,
      missingVapidKey: true,
      error:
        'Web Push VAPID key (VITE_FIREBASE_VAPID_KEY) is not set yet. Add your Firebase Cloud Messaging Web Push certificate key pair to enable device registration.',
    };
  }

  let permission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return {
      ok: false,
      error:
        permission === 'denied'
          ? 'Browser notification permission is blocked. Allow notifications in browser Site Settings.'
          : 'Notification permission was dismissed.',
    };
  }

  try {
    const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/firebase-cloud-messaging-push-scope',
    });
    await navigator.serviceWorker.ready;

    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    });

    if (!token) {
      return {
        ok: false,
        error: 'Firebase did not return a device push token. Verify your VAPID key matches this Firebase project.',
      };
    }

    return { ok: true, token };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to register device push token.',
    };
  }
}

export async function subscribeForegroundFcmMessages(
  handler: (payload: MessagePayload) => void
): Promise<() => void> {
  try {
    const supported = await isSupported().catch(() => false);
    if (!supported) return () => {};
    const messaging = getMessaging(app);
    return onMessage(messaging, handler);
  } catch {
    return () => {};
  }
}
