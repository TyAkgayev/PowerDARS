const crypto = require('crypto');

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  throw error;
}

function normalizeAlert(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'Body must be a JSON object');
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
  const title = text('title', 200, true);
  const summary = text('summary', 4000, true);
  const priority = text('priority', 20) || 'normal';
  if (!['low', 'normal', 'high', 'critical'].includes(priority)) fail(400, 'Invalid priority');
  const deadline = text('deadline', 10);
  if (deadline) {
    const date = new Date(`${deadline}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== deadline) {
      fail(400, 'deadline must be a real calendar date in YYYY-MM-DD format, or null');
    }
  }
  const sourceUrl = text('sourceUrl', 2048);
  if (sourceUrl) {
    let url;
    try { url = new URL(sourceUrl); } catch { fail(400, 'sourceUrl must be an HTTPS URL'); }
    if (url.protocol !== 'https:' || url.username || url.password) fail(400, 'sourceUrl must be an HTTPS URL without credentials');
  }
  // Only allowlisted fields are stored; callers cannot choose a user or lifecycle status.
  return { source, externalId, title, summary, priority, deadline, sourceUrl,
    category: text('category', 80), excerpt: text('excerpt', 2000) };
}

function alertId(alert) {
  return crypto.createHash('sha256').update(JSON.stringify([alert.source, alert.externalId])).digest('hex');
}

async function storeAlert(db, uid, alert, timestamp) {
  const id = alertId(alert);
  const ref = db.collection('users').doc(uid).collection('timeSensitiveAlerts').doc(id);
  const payloadHash = crypto.createHash('sha256').update(JSON.stringify(alert)).digest('hex');
  const outcome = await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists && existing.data().payloadHash === payloadHash) return 'duplicate';
    if (existing.exists) {
      // A correction updates the content without reopening an alert the user resolved.
      tx.update(ref, { ...alert, payloadHash, updatedAt: timestamp() });
      return 'updated';
    }
    tx.set(ref, { ...alert, payloadHash, status: 'open', createdAt: timestamp(), updatedAt: timestamp() });
    return 'created';
  });
  return { alertId: id, outcome };
}

function createHandler({ getOwnerUid, save, logError = console.error }) {
  return async (req, res) => {
    try {
      if (req.method !== 'POST') {
        res.set('Allow', 'POST');
        fail(405, 'Use POST');
      }
      if (!req.is('application/json')) fail(415, 'Use Content-Type: application/json');
      if (req.rawBody && req.rawBody.length > 32 * 1024) fail(413, 'Alert payload is too large');
      const alert = normalizeAlert(req.body);
      const uid = await getOwnerUid();
      const result = await save(uid, alert);
      res.status(result.outcome === 'created' ? 201 : 200).json({ ok: true, ...result });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ ok: false, error: error.message });
      logError('Time-sensitive alert ingestion failed', error);
      return res.status(500).json({ ok: false, error: 'Unable to save alert; retry with the same externalId' });
    }
  };
}

module.exports = { normalizeAlert, alertId, storeAlert, createHandler };
