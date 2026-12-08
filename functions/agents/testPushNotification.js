const { onRequest } = require('firebase-functions/v2/https');
const cors = require('cors')({ origin: true });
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

        const result = await sendToUserTokens(owner.docs[0].id, notification);
        if (result.successCount === 0) {
          return res.status(400).json({ error: 'No notification was sent. Enable notifications in the app first.', ...result });
        }
        return res.json({ ok: true, ...result });
      } catch (err) {
        console.error('ingestTestPushNotification error:', err.message);
        return res.status(500).json({ error: 'Unable to send the test notification.' });
      }
    });
  },
);
