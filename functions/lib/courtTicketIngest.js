const crypto = require('crypto');

const MAX_BODY_BYTES = 16 * 1024;

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}

function normalizeTicket(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Body must be a JSON object');
  const allowed = ['source', 'externalId', 'ticketNumber', 'violationCharge', 'hearingDate', 'violationPoints'];
  if (Object.keys(body).some(key => !allowed.includes(key))) fail(400, 'Request contains unsupported fields');
  const text = (key, max, required = false) => {
    const value = body[key];
    if (value == null && !required) return null;
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
      fail(400, `${key} must be a nonempty string of at most ${max} characters`);
    }
    return value.trim();
  };
  const source = text('source', 80, true);
  const externalId = text('externalId', 500, true);
  const ticketNumber = text('ticketNumber', 100);
  const violationCharge = text('violationCharge', 500, true);
  const hearingDate = text('hearingDate', 10, true);
  const parsedDate = new Date(`${hearingDate}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hearingDate) || !Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== hearingDate) {
    fail(400, 'hearingDate must be a real calendar date in YYYY-MM-DD format');
  }
  let violationPoints = null;
  if (body.violationPoints != null) {
    if (!Number.isInteger(body.violationPoints) || body.violationPoints < 0 || body.violationPoints > 100) {
      fail(400, 'violationPoints must be a whole number from 0 to 100, or null');
    }
    violationPoints = body.violationPoints;
  }
  return { source, externalId, ticketNumber, violationCharge, hearingDate, violationPoints };
}

function ticketId(ticket) {
  return crypto.createHash('sha256').update(JSON.stringify([ticket.source, ticket.externalId])).digest('hex');
}

async function storeTicket(db, uid, ticket, timestamp) {
  const id = ticketId(ticket);
  const ref = db.collection('users').doc(uid).collection('courtTickets').doc(id);
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify(ticket)).digest('hex');
  const outcome = await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists && existing.data().payloadHash === payloadHash) return 'duplicate';
    if (existing.exists) {
      tx.update(ref, { ...ticket, payloadHash, updatedAt: timestamp() });
      return 'updated';
    }
    tx.set(ref, { ...ticket, payloadHash, status: 'open', createdAt: timestamp(), updatedAt: timestamp() });
    return 'created';
  });
  return { ticketId: id, outcome };
}

function createHandler({ getOwnerUid, save, logError = console.error }) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') {
        res.set('Allow', 'POST');
        fail(405, 'Use POST');
      }
      if (!req.is('application/json')) fail(415, 'Use Content-Type: application/json');
      if (req.rawBody && req.rawBody.length > MAX_BODY_BYTES) fail(413, 'Ticket payload is too large');
      const ticket = normalizeTicket(req.body);
      const uid = await getOwnerUid();
      const result = await save(uid, ticket);
      return res.status(result.outcome === 'created' ? 201 : 200).json({ ok: true, ...result });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ ok: false, error: error.message });
      logError('Court ticket ingestion failed', error);
      return res.status(500).json({ ok: false, error: 'Unable to save ticket; retry with the same externalId' });
    }
  };
}

module.exports = { MAX_BODY_BYTES, normalizeTicket, ticketId, storeTicket, createHandler };
