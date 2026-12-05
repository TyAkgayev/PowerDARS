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
  if (Object.keys(body).some(key => !['dates', 'headNurse', 'Head Nurse'].includes(key))) {
    fail(400, 'Only dates and Head Nurse fields are accepted');
  }
  if ('headNurse' in body && 'Head Nurse' in body) fail(400, 'Send only one Head Nurse field');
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

function parseSchedule(body) {
  const dates = parseDates(body);
  const orderedDates = [...new Set(body.dates)];
  const csv = body.headNurse ?? body['Head Nurse'];
  const headNurses = Object.fromEntries(dates.map(date => [date, null]));

  if (csv == null || csv === '') return { dates, headNurses };
  if (typeof csv !== 'string' || csv.length > 10000) {
    fail(400, 'Head Nurse must be a comma-separated string of names');
  }
  const names = csv.split(',').map(name => name.trim());
  if (names.length > MAX_DATES || names.some(name => !name || name.length > 100)) {
    fail(400, 'Head Nurse names must be nonempty and at most 100 characters each');
  }
  if (names.length !== 1 && names.length !== orderedDates.length) {
    fail(400, 'Send one Head Nurse name for all dates, or one name for each unique date in request order');
  }

  if (names.length === 1) {
    dates.forEach(date => { headNurses[date] = names[0]; });
  } else {
    orderedDates.forEach((date, index) => { headNurses[date] = names[index]; });
  }
  return { dates, headNurses };
}

async function addWorkDates(db, uid, dates, timestamp, headNurses = {}) {
  if (!dates.length) return { addedDates: [], skippedDates: [] };
  const collection = db.collection('users').doc(uid).collection('workSchedule');
  const refs = dates.map(date => collection.doc(date));
  return db.runTransaction(async tx => {
    // Read all candidates before writing. The transaction retries if a manual
    // edit or another ingestion creates a candidate while this request runs.
    const snapshots = await tx.getAll(...refs);
    const addedDates = [];
    const skippedDates = [];
    const updatedDates = [];
    snapshots.forEach((snapshot, index) => {
      const date = dates[index];
      if (snapshot.exists) {
        const existing = snapshot.data();
        const headNurse = headNurses[date];
        if (existing.source === 'nychhc-email' && headNurse && existing.headNurse !== headNurse) {
          tx.update(refs[index], { headNurse, updatedAt: timestamp() });
          updatedDates.push(date);
        } else {
          skippedDates.push(date);
        }
      } else {
        const data = { date, shift: SHIFT, location: LOCATION,
          source: 'nychhc-email', createdAt: timestamp() };
        if (headNurses[date]) data.headNurse = headNurses[date];
        tx.create(refs[index], data);
        addedDates.push(date);
      }
    });
    return { addedDates, skippedDates, updatedDates };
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
      const { dates, headNurses } = parseSchedule(req.body);
      const uid = await getOwnerUid();
      const result = await save(uid, dates, headNurses);
      const updatedDates = result.updatedDates || [];
      return res.status(200).json({ ok: true, shift: SHIFT, location: LOCATION,
        added: result.addedDates.length, skipped: result.skippedDates.length, updated: updatedDates.length,
        ...result, updatedDates });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ ok: false, error: error.message });
      logError('NYCHHC work schedule ingestion failed', error);
      return res.status(500).json({ ok: false, error: 'Unable to save schedule; retry the same dates' });
    }
  };
}

module.exports = { SHIFT, LOCATION, parseDates, parseSchedule, addWorkDates, createHandler };
