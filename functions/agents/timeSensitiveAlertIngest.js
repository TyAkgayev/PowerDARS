const { onRequest } = require('firebase-functions/v2/https');
const { admin, db } = require('../lib/common');
const { createHandler, storeAlert } = require('../lib/timeSensitiveAlerts');

// Match the owner used by the existing external-bot integration. Never accept
// a destination UID from the request body.
const OWNER_EMAIL = 'takgayev@powerdars.app';

exports.ingestTimeSensitiveAlert = onRequest(
  { invoker: 'public', region: 'us-central1' },
  createHandler({
    getOwnerUid: async () => {
      const users = await db.collection('users').where('email', '==', OWNER_EMAIL).limit(1).get();
      if (users.empty) throw new Error('Alert owner account not found');
      return users.docs[0].id;
    },
    save: (uid, alert) => storeAlert(db, uid, alert, () => admin.firestore.FieldValue.serverTimestamp()),
  }),
);
