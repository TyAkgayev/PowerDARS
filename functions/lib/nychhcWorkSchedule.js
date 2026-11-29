const SHIFT = '7am-7pm';
const LOCATION = 'Kings County';
const MAX_DATES = 100;

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}

function parseDates(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray(body.dates)) {
    fail(400, 'Send a JSON object with a dates array');
  }
  if (Object.keys(body).some(key => key !== 'dates')) fail(400, 'Only the dates field is accepted');
  if (body.dates.length > MAX_DATES) fail(400, `Send at most ${MAX_DATES} dates per request`);
  for (const value of body.dates) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      fail(400, 'Every date must use YYYY-MM-DD format');
    }
    const date = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      fail(400, `Invalid calendar date: ${value}`);
    }
  }
  return [...new Set(body.dates)].sort();
}

async function addWorkDates(db, uid, dates, timestamp) {
  if (!dates.length) return { addedDates: [], skippedDates: [] };
  const collection = db.collection('users').doc(uid).collection('workSchedule');
  const refs = dates.map(date => collection.doc(date));
  return db.runTransaction(async tx => {
    // Read all candidates before writing. The transaction retries if a manual
    // edit or another ingestion creates a candidate while this request runs.
    const snapshots = await tx.getAll(...refs);
    const addedDates = [];
    const skippedDates = [];
    snapshots.forEach((snapshot, index) => {
      const date = dates[index];
      if (snapshot.exists) {
        skippedDates.push(date);
      } else {
        tx.create(refs[index], { date, shift: SHIFT, location: LOCATION,
          source: 'nychhc-email', createdAt: timestamp() });
        addedDates.push(date);
      }
    });
    return { addedDates, skippedDates };
  });
}

function createHandler({ getOwnerUid, save, logError = console.error }) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') {
        res.set('Allow', 'POST');
        fail(405, 'Use POST');
      }
      if (!req.is('application/json')) fail(415, 'Use Content-Type: application/json');
      if (req.rawBody && req.rawBody.length > 16 * 1024) fail(413, 'Request body is too large');
      const dates = parseDates(req.body);
      const uid = await getOwnerUid();
      const result = await save(uid, dates);
      return res.status(200).json({ ok: true, shift: SHIFT, location: LOCATION,
        added: result.addedDates.length, skipped: result.skippedDates.length, ...result });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ ok: false, error: error.message });
      logError('NYCHHC work schedule ingestion failed', error);
      return res.status(500).json({ ok: false, error: 'Unable to save schedule; retry the same dates' });
    }
  };
}

module.exports = { SHIFT, LOCATION, parseDates, addWorkDates, createHandler };
