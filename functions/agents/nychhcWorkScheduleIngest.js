const { onRequest } = require('firebase-functions/v2/https');
const { admin, db } = require('../lib/common');
const { createHandler, addWorkDates } = require('../lib/nychhcWorkSchedule');

const OWNER_EMAIL = 'takgayev@powerdars.app';

// Deliberately unauthenticated as requested. The only supported operation is
// adding fixed-format shifts and optional head-nurse assignments to the
// configured owner's calendar. No caller-selected user, shift, location,
// or deletes are accepted; only previously ingested head-nurse names can update.
exports.ingestNYCHHCWorkSchedule = onRequest(
  { invoker: 'public', region: 'us-central1' },
  createHandler({
    getOwnerUid: async () => {
      const users = await db.collection('users').where('email', '==', OWNER_EMAIL).limit(1).get();
      if (users.empty) throw new Error('Work schedule owner account not found');
      return users.docs[0].id;
    },
    save: (uid, dates, headNurses) => addWorkDates(
      db, uid, dates, () => admin.firestore.FieldValue.serverTimestamp(), headNurses,
    ),
  }),
);
