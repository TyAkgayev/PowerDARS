const { onRequest } = require('firebase-functions/v2/https');
const { admin, db } = require('../lib/common');
const { createHandler, storeTicket } = require('../lib/courtTicketIngest');

const OWNER_EMAIL = 'takgayev@powerdars.app';

exports.ingestCourtTicket = onRequest(
  { invoker: 'public', region: 'us-central1' },
  createHandler({
    getOwnerUid: async () => {
      const users = await db.collection('users').where('email', '==', OWNER_EMAIL).limit(1).get();
      if (users.empty) throw new Error('Court ticket owner account not found');
      return users.docs[0].id;
    },
    save: (uid, ticket) => storeTicket(db, uid, ticket, () => admin.firestore.FieldValue.serverTimestamp()),
  }),
);
