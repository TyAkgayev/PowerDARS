const { onRequest } = require('firebase-functions/v2/https');
const cors = require('cors')({ origin: true });
const { randomUUID } = require('crypto');
const { db } = require('../lib/common');
const { sendToUserTokens } = require('../lib/push');

const OWNER_EMAIL = 'takgayev@powerdars.app';
const MAX_MESSAGE_LENGTH = 4000;

function readNotification(body) {
  if (typeof body === 'string') {
    return { title: 'PowerDARS Test', body };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;

  const message = body.message ?? body.body;
  const text = typeof message === 'string'
    ? message
    : message === undefined
      ? JSON.stringify(body)
      : JSON.stringify(message);
  const title = typeof body.title === 'string' && body.title.trim()
    ? body.title.trim()
    : 'PowerDARS Test';
  return { title, body: text };
}

exports.ingestTestPushNotification = onRequest(
  { cors: true, invoker: 'public', region: 'us-central1' },
  async (req, res) => {
    const requestReceivedAtMs = Date.now();
    const requestId = randomUUID();
    cors(req, res, async () => {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });

      const notification = readNotification(req.body);
      if (!notification || !notification.body?.trim()) {
        return res.status(400).json({ error: 'Send a non-empty message in the message or body field.' });
      }
      if (notification.title.length > 200 || notification.body.length > MAX_MESSAGE_LENGTH) {
        return res.status(413).json({ error: 'Title must be 200 characters or less and message 4000 characters or less.' });
      }

      try {
        const owner = await db.collection('users').where('email', '==', OWNER_EMAIL).limit(1).get();
        if (owner.empty) return res.status(404).json({ error: 'Notification owner account not found.' });

        const result = await sendToUserTokens(owner.docs[0].id, notification, {
          notificationId: requestId,
          testPushRequestId: requestId,
          dataOnly: true,
        });
        const responseAtMs = Date.now();
        const fcmAcceptedAt = result.successCount > 0 ? result.fcmResponseAt : null;
        const diagnostics = {
          requestId,
          requestReceivedAt: new Date(requestReceivedAtMs).toISOString(),
          tokenLookupCompletedAt: result.tokenLookupCompletedAt,
          fcmSendStartedAt: result.fcmSendStartedAt,
          fcmResponseAt: result.fcmResponseAt,
          fcmAcceptedAt,
          requestToTokenLookupMs: result.tokenLookupCompletedAt
            ? Date.parse(result.tokenLookupCompletedAt) - requestReceivedAtMs
            : null,
          fcmRoundTripMs: result.fcmSendStartedAt && result.fcmResponseAt
            ? Date.parse(result.fcmResponseAt) - Date.parse(result.fcmSendStartedAt)
            : null,
          totalMs: responseAtMs - requestReceivedAtMs,
          meaning: 'FCM accepted time, not confirmation that a device displayed the notification.',
        };
        console.info('Test push timing', {
          requestId,
          ...diagnostics,
          tokenCount: result.tokenCount,
          successCount: result.successCount,
          failureCount: result.failureCount,
        });
        if (result.successCount === 0) {
          return res.status(400).json({
            error: 'No notification was sent. Enable notifications in the app first.',
            ...result,
            diagnostics,
          });
        }
        return res.json({ ok: true, ...result, diagnostics });
      } catch (err) {
        const failedAtMs = Date.now();
        const diagnostics = {
          requestId,
          requestReceivedAt: new Date(requestReceivedAtMs).toISOString(),
          failedAt: new Date(failedAtMs).toISOString(),
          totalMs: failedAtMs - requestReceivedAtMs,
        };
        console.error('ingestTestPushNotification error', { ...diagnostics, message: err.message });
        return res.status(500).json({ error: 'Unable to send the test notification.', diagnostics });
      }
    });
  },
);

// The app and service worker call this after successfully asking the browser
// to show a test notification. The request ID is a random UUID created by the
// send endpoint, so it is not a reusable credential or user-provided target.
exports.recordTestPushReceipt = onRequest(
  { cors: true, invoker: 'public', region: 'us-central1' },
  async (req, res) => {
    const receivedAt = new Date().toISOString();
    cors(req, res, async () => {
      if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
      const { requestId, channel } = req.body || {};
      if (typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
        return res.status(400).json({ error: 'A valid test push requestId is required.' });
      }
      if (!['foreground', 'background'].includes(channel)) {
        return res.status(400).json({ error: 'channel must be foreground or background.' });
      }

      console.info('Test push reached notification handler', { requestId, channel, receivedAt });
      return res.json({ ok: true, requestId, channel, receivedAt });
    });
  },
);
