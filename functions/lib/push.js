// Shared helpers for every scheduled push-reminder job (court dates, card
// payments, ...). Device tokens aren't reminder-type-specific — one web push
// registration (users/{uid}/pushTokens, written by
// src/utils/pushNotifications.js) receives pushes from every job below.
const { admin, db } = require('./common');
const { randomUUID } = require('crypto');

const UNREGISTERED_TOKEN_ERRORS = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

// Whole calendar days between today and an ISO (YYYY-MM-DD) date string, or
// null if the date is missing/unparseable.
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T00:00:00`);
  if (isNaN(target.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target - today) / 86400000);
}

async function sendToUserTokens(uid, notification, options = {}) {
  const tokensSnap = await db.collection('users').doc(uid).collection('pushTokens').get();
  const tokenLookupCompletedAtMs = Date.now();
  if (tokensSnap.empty) {
    return {
      tokenCount: 0,
      successCount: 0,
      failureCount: 0,
      tokenLookupCompletedAt: new Date(tokenLookupCompletedAtMs).toISOString(),
      fcmSendStartedAt: null,
      fcmResponseAt: null,
    };
  }

  // Every token receiving this logical push shares the same notification tag.
  // If a device has duplicate subscriptions, the browser replaces the first
  // notification with the next instead of displaying the same alert twice.
  const notificationId = options.notificationId || randomUUID();
  let successCount = 0;
  let failureCount = 0;
  let fcmSendStartedAtMs = null;
  let fcmResponseAtMs = null;
  // FCM accepts up to 500 tokens per multicast.
  for (let offset = 0; offset < tokensSnap.docs.length; offset += 500) {
    const docs = tokensSnap.docs.slice(offset, offset + 500);
    if (fcmSendStartedAtMs === null) fcmSendStartedAtMs = Date.now();
    const message = {
      tokens: docs.map(d => d.id),
      data: {
        notificationId,
        ...(options.testPushRequestId ? { testPushRequestId: options.testPushRequestId } : {}),
        ...(options.dataOnly ? { title: notification.title || '', body: notification.body || '' } : {}),
      },
      ...(!options.dataOnly ? {
        notification,
        webpush: {
          notification: { tag: `powersync-${notificationId}`, renotify: false },
        },
      } : {}),
    };
    const resp = await admin.messaging().sendEachForMulticast(message);
    fcmResponseAtMs = Date.now();
    successCount += resp.successCount;
    failureCount += resp.failureCount;
    await Promise.all(resp.responses.map((r, i) => {
      if (!r.success && UNREGISTERED_TOKEN_ERRORS.has(r.error?.code)) {
        return docs[i].ref.delete().catch(() => {});
      }
      return null;
    }));
  }
  return {
    tokenCount: tokensSnap.docs.length,
    successCount,
    failureCount,
    tokenLookupCompletedAt: new Date(tokenLookupCompletedAtMs).toISOString(),
    fcmSendStartedAt: new Date(fcmSendStartedAtMs).toISOString(),
    fcmResponseAt: new Date(fcmResponseAtMs).toISOString(),
  };
}

module.exports = { daysUntil, sendToUserTokens };
