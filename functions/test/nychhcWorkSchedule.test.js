const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDates, addWorkDates, createHandler } = require('../lib/nychhcWorkSchedule');

test('sorts and deduplicates dates; empty list is a no-op', () => {
  assert.deepEqual(parseDates({ dates: ['2026-12-03', '2026-12-01', '2026-12-03'] }), ['2026-12-01', '2026-12-03']);
  assert.deepEqual(parseDates({ dates: [] }), []);
});
test('rejects malformed and impossible dates before any writes', () => {
  for (const date of ['2026-02-29', '2026-04-31', '12/01/2026', '2026-12-01T07:00:00Z', '../bad', 123, null, ' 2026-12-01']) {
    assert.throws(() => parseDates({ dates: ['2026-12-01', date] }), { statusCode: 400 });
  }
  assert.deepEqual(parseDates({ dates: ['2028-02-29'] }), ['2028-02-29']);
});
test('rejects payload overrides and oversized date lists', () => {
  for (const body of [null, [], {}, { dates: '2026-12-01' }, { dates: [], uid: 'another-user' }, { dates: [], shift: '8pm-8am' }, { dates: [], location: 'Other' }, { dates: Array(101).fill('2026-12-01') }]) {
    assert.throws(() => parseDates(body), { statusCode: 400 });
  }
});
test('adds fixed shifts, preserves all existing entries, and safely handles a retry', async () => {
  const manual = { date: '2026-12-01', shift: '8pm-8am', location: 'Other', note: 'keep' };
  const untouched = { date: '2026-11-29', shift: '7am-3pm', location: 'Elsewhere' };
  const stored = new Map([['2026-12-01', manual], ['2026-11-29', untouched]]);
  const segments = [];
  const collection = { doc: date => ({ date }) };
  const db = { collection: name => { segments.push(name); return { doc: uid => { segments.push(uid); return { collection: name => { segments.push(name); return collection; } }; } }; },
    runTransaction: async fn => {
      let read = false;
      return fn({ getAll: async (...refs) => { read = true; return refs.map(ref => ({ exists: stored.has(ref.date) })); },
        create: (ref, data) => { assert.ok(read); assert.ok(!stored.has(ref.date)); stored.set(ref.date, data); } });
    } };
  const dates = parseDates({ dates: ['2026-12-01', '2026-12-02', '2026-12-02'] });
  assert.deepEqual(await addWorkDates(db, 'owner', dates, () => 'timestamp'), { addedDates: ['2026-12-02'], skippedDates: ['2026-12-01'] });
  assert.deepEqual(segments, ['users', 'owner', 'workSchedule']);
  assert.deepEqual(stored.get('2026-12-02'), { date: '2026-12-02', shift: '7am-7pm', location: 'Kings County', source: 'nychhc-email', createdAt: 'timestamp' });
  assert.deepEqual(stored.get('2026-12-01'), manual);
  assert.deepEqual(stored.get('2026-11-29'), untouched);
  assert.deepEqual(await addWorkDates(db, 'owner', dates, () => 'later'), { addedDates: [], skippedDates: dates });
  assert.equal(stored.size, 3);
});
test('empty dates do not start a database transaction', async () => {
  assert.deepEqual(await addWorkDates({}, 'owner', [], () => null), { addedDates: [], skippedDates: [] });
});
async function request(overrides = {}, save = async () => ({ addedDates: ['2026-12-01'], skippedDates: [] })) {
  let lookups = 0; let savedUid;
  const handler = createHandler({ getOwnerUid: async () => { lookups++; return 'owner'; },
    save: async (uid, dates) => { savedUid = uid; return save(uid, dates); }, logError: () => {} });
  const req = { method: 'POST', headers: {}, is: () => true, body: { dates: ['2026-12-01'] }, ...overrides };
  const res = { status(code) { this.code = code; return this; }, set() { return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res); return { ...res, lookups, savedUid };
}
test('accepts a request without any authorization header', async () => {
  const result = await request();
  assert.equal(result.code, 200); assert.equal(result.savedUid, 'owner');
  assert.equal(result.body.added, 1); assert.equal(result.body.location, 'Kings County');
});
test('enforces method, body type, size and dates before owner lookup', async () => {
  for (const [overrides, code] of [[{ method: 'GET' }, 405], [{ is: () => false }, 415], [{ rawBody: Buffer.alloc(16385) }, 413], [{ body: { dates: ['bad'] } }, 400]]) {
    const result = await request(overrides); assert.equal(result.code, code); assert.equal(result.lookups, 0);
  }
});
test('storage failures are retryable without exposing internal errors', async () => {
  const result = await request({}, async () => { throw Error('internal details'); });
  assert.equal(result.code, 500); assert.ok(!result.body.error.includes('internal details'));
});
