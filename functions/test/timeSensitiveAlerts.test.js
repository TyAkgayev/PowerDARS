const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAlert, alertId, storeAlert, createHandler } = require('../lib/timeSensitiveAlerts');
const sample = { source: 'grok-email', externalId: 'message-123:license', title: 'License termination notice', summary: 'Email reports termination on December 15.', deadline: '2026-12-15', priority: 'high' };

test('normalizes allowed fields and ignores destination/status supplied by caller', () => {
  const alert = normalizeAlert({ ...sample, title: ' Notice ', uid: 'other-user', status: 'resolved' });
  assert.equal(alert.title, 'Notice');
  assert.equal(alert.sourceUrl, null);
  assert.equal(alert.uid, undefined);
  assert.equal(alert.status, undefined);
});
test('requires identifiers and bounded content', () => {
  for (const field of ['source', 'externalId', 'title', 'summary']) {
    assert.throws(() => normalizeAlert({ ...sample, [field]: '' }), { statusCode: 400 });
  }
  assert.throws(() => normalizeAlert({ ...sample, title: 'a'.repeat(201) }), { statusCode: 400 });
  assert.throws(() => normalizeAlert([]), { statusCode: 400 });
});
test('rejects impossible/ambiguous dates and accepts leap dates or unknown deadlines', () => {
  for (const deadline of ['2026-02-29', '2026-04-31', '12/15/2026', 'tomorrow']) {
    assert.throws(() => normalizeAlert({ ...sample, deadline }), { statusCode: 400 });
  }
  assert.equal(normalizeAlert({ ...sample, deadline: '2028-02-29' }).deadline, '2028-02-29');
  assert.equal(normalizeAlert({ ...sample, deadline: null }).deadline, null);
});
test('rejects unsafe links and unknown priority', () => {
  for (const sourceUrl of ['javascript:alert(1)', 'http://example.com', 'https://user:pass@example.com', 'not a url']) {
    assert.throws(() => normalizeAlert({ ...sample, sourceUrl }), { statusCode: 400 });
  }
  assert.throws(() => normalizeAlert({ ...sample, priority: 'urgent' }), { statusCode: 400 });
});
test('deduplication ID includes source and is safe for Firestore paths', () => {
  assert.match(alertId(sample), /^[a-f0-9]{64}$/);
  assert.equal(alertId(sample), alertId({ ...sample, summary: 'Corrected summary' }));
  assert.notEqual(alertId(sample), alertId({ ...sample, source: 'another-bot' }));
});
test('creates, deduplicates retries, and updates without losing resolved status', async () => {
  let stored;
  let writes = 0;
  const segments = [];
  const ref = { collection: key => { segments.push(key); return ref; }, doc: key => { segments.push(key); return ref; } };
  const db = { collection: ref.collection, runTransaction: fn => fn({
    get: async () => ({ exists: !!stored, data: () => stored }),
    set: (_, value) => { stored = value; writes++; },
    update: (_, value) => { stored = { ...stored, ...value }; writes++; },
  }) };
  const alert = normalizeAlert(sample);
  assert.equal((await storeAlert(db, 'owner', alert, () => 'timestamp')).outcome, 'created');
  assert.deepEqual(segments.slice(0, 3), ['users', 'owner', 'timeSensitiveAlerts']);
  assert.equal(stored.status, 'open');
  assert.equal((await storeAlert(db, 'owner', alert, () => 'later')).outcome, 'duplicate');
  assert.equal(writes, 1);
  stored.status = 'resolved';
  assert.equal((await storeAlert(db, 'owner', { ...alert, title: 'Correction' }, () => 'later')).outcome, 'updated');
  assert.equal(stored.status, 'resolved');
  assert.equal(stored.createdAt, 'timestamp');
  assert.equal(stored.updatedAt, 'later');
});

async function request(overrides = {}, save = async () => ({ alertId: 'id', outcome: 'created' })) {
  let ownerCalls = 0;
  let savedUid;
  const handler = createHandler({ getOwnerUid: async () => { ownerCalls++; return 'owner'; },
    save: async (uid, alert) => { savedUid = uid; return save(uid, alert); }, logError: () => {} });
  const req = { method: 'POST', headers: {}, is: () => true, body: sample, ...overrides };
  const res = { code: 200, headers: {}, set(k, v) { this.headers[k] = v; return this; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res);
  return { ...res, ownerCalls, savedUid };
}
test('HTTP accepts and saves bot requests without a secret', async () => {
  const result = await request({ headers: {} });
  assert.equal(result.code, 201);
  assert.equal(result.ownerCalls, 1);
  assert.equal(result.savedUid, 'owner');
});
test('HTTP enforces method, JSON, size and validation before storage', async () => {
  for (const [overrides, code] of [[{ method: 'GET' }, 405], [{ is: () => false }, 415], [{ rawBody: Buffer.alloc(32769) }, 413], [{ body: {} }, 400]]) {
    const result = await request(overrides);
    assert.equal(result.code, code);
    assert.equal(result.ownerCalls, 0);
  }
});
test('HTTP acknowledges saved alerts and retries with correct response codes', async () => {
  const created = await request({ body: { ...sample, uid: 'attacker' } });
  assert.equal(created.code, 201);
  assert.equal(created.savedUid, 'owner');
  for (const outcome of ['duplicate', 'updated']) {
    const result = await request({}, async () => ({ alertId: 'id', outcome }));
    assert.equal(result.code, 200);
    assert.equal(result.body.outcome, outcome);
  }
});
test('storage failures return retryable errors without leaking internals', async () => {
  const result = await request({}, async () => { throw new Error('private backend details'); });
  assert.equal(result.code, 500);
  assert.equal(result.body.ok, false);
  assert.ok(!result.body.error.includes('private'));
});
