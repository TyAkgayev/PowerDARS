import { Platform } from 'react-native';
import { doc, setDoc, serverTimestamp } from 'firebase/firestore';
import firebaseApp, { db, auth } from '../config/firebase';

// From Firebase Console > Project Settings > Cloud Messaging > Web Push
// certificates. Only the public key is needed here — Firebase's backend
// holds the private half and does the actual push signing.
const VAPID_PUBLIC_KEY = 'BB6a79La0zEcSLXxq5dKROfsNtbu_XRkQw7hTX7puRjBhBUgcNJydyEF0sM76bKqBu4A68gPSjs6FVjCzscHWAM';
const TEST_PUSH_RECEIPT_URL = 'https://us-central1-dars-4e5d0.cloudfunctions.net/recordTestPushReceipt';

async function recordTestPushReceipt(requestId, channel) {
  try {
    await fetch(TEST_PUSH_RECEIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, channel }),
    });
  } catch {
    // Receipt diagnostics must never interfere with showing the notification.
  }
}

function assertWebPushSupported() {
  if (Platform.OS !== 'web') {
    throw new Error('Push notifications are only available in the web app right now.');
  }
  if (!VAPID_PUBLIC_KEY) {
    throw new Error('Push notifications aren’t configured yet (missing VAPID key).');
  }
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('Notification' in window)) {
    throw new Error('This browser does not support push notifications.');
  }
}

// Registers this browser for app reminder pushes and saves the
// resulting device token under users/{uid}/pushTokens so the scheduled
// reminder job (functions/notifications/courtReminders.js) can target it.
// `promptPermission: true` (the default) shows the OS permission prompt if
// needed — pass false to only proceed when permission is already granted,
// used for the silent on-load check so refreshing doesn't need a re-click.
async function registerForPushNotifications({ promptPermission } = { promptPermission: true }) {
  assertWebPushSupported();

  const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
  if (!(await isSupported())) {
    throw new Error('This browser does not support push notifications.');
  }

  if (Notification.permission !== 'granted') {
    if (!promptPermission) return null;
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      throw new Error('Notification permission was not granted.');
    }
  }

  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
  const messaging = getMessaging(firebaseApp);
  const token = await getToken(messaging, {
    vapidKey: VAPID_PUBLIC_KEY,
    serviceWorkerRegistration: registration,
  });
  if (!token) throw new Error('Could not get a push token from this browser.');

  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('Not signed in.');
  await setDoc(doc(db, 'users', uid, 'pushTokens', token), {
    token,
    platform: 'web',
    createdAt: serverTimestamp(),
  }, { merge: true });

  await listenForForegroundMessages();

  return token;
}

export async function enablePushNotifications() {
  return registerForPushNotifications({ promptPermission: true });
}

// Called on load: if the browser already has notification permission granted
// from a previous visit, silently re-registers (no prompt, no error thrown)
// so the UI can show "enabled" instead of resetting to "Enable Court
// Reminders" on every refresh. Returns true if reminders are active.
export async function checkPushNotificationsEnabled() {
  try {
    if (Platform.OS !== 'web') return false;
    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    if (Notification.permission !== 'granted') return false;
    const token = await registerForPushNotifications({ promptPermission: false });
    return !!token;
  } catch {
    return false;
  }
}

// Preserve the existing Car screen API; all reminders share device tokens.
export const enableCourtReminders = enablePushNotifications;
export const checkCourtRemindersEnabled = checkPushNotificationsEnabled;

let foregroundListenerPromise = null;

// FCM only invokes the service worker's background handler when the tab
// isn't focused — a foreground tab needs its own listener or messages just
// vanish silently. Safe to call anytime; it's a no-op until permission has
// actually been granted. Call this once on app load (in addition to right
// after enableCourtReminders) so foreground pushes keep working across
// reloads without the user re-clicking "Enable".
export async function listenForForegroundMessages() {
  if (Platform.OS !== 'web') return;
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  if (foregroundListenerPromise) return foregroundListenerPromise;
  foregroundListenerPromise = (async () => {
    try {
      const { getMessaging, onMessage, isSupported } = await import('firebase/messaging');
      if (!(await isSupported())) return;
      const messaging = getMessaging(firebaseApp);
      onMessage(messaging, async payload => {
        const { title, body } = payload.notification || payload.data || {};
        const notificationId = payload.data?.notificationId;
        const testPushRequestId = payload.data?.testPushRequestId;
        try {
          const registration = await navigator.serviceWorker.getRegistration();
          if (registration) {
            await registration.showNotification(title || 'PowerSync', {
              body: body || '',
              icon: '/favicon.ico',
              ...(notificationId ? { tag: `powersync-${notificationId}`, renotify: false } : {}),
            });
          } else {
            new Notification(title || 'PowerSync', {
              body: body || '',
              icon: '/favicon.ico',
              ...(notificationId ? { tag: `powersync-${notificationId}`, renotify: false } : {}),
            });
          }
          if (testPushRequestId) await recordTestPushReceipt(testPushRequestId, 'foreground');
        } catch {
          // A browser notification failure must not break the running app.
        }
      });
    } catch {
      foregroundListenerPromise = null;
    }
  })();
  return foregroundListenerPromise;
}
