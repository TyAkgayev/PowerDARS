const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDates, parseSchedule, addWorkDates, createHandler } = require('../lib/nychhcWorkSchedule');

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
  for (const body of [null, [], {}, { dates: '2026-12-01' }, { dates: [], uid: 'another-user' },
    { dates: [], shift: '8pm-8am' }, { dates: [], location: 'Other' }, { dates: [], headNurse: {}, 'Head Nurse': 'Alex' },
    { dates: Array(101).fill('2026-12-01') }]) {
    assert.throws(() => parseDates(body), { statusCode: 400 });
  }
});

test('maps one head nurse to every date or CSV names to dates in request order', () => {
  assert.deepEqual(parseSchedule({ dates: ['2026-12-03', '2026-12-01'], headNurse: 'Alex Kim' }), {
    dates: ['2026-12-01', '2026-12-03'],
    headNurses: { '2026-12-01': 'Alex Kim', '2026-12-03': 'Alex Kim' },
  });
  assert.deepEqual(parseSchedule({ dates: ['2026-12-03', '2026-12-01'], 'Head Nurse': 'Alex Kim, Jamie Lee' }), {
    dates: ['2026-12-01', '2026-12-03'],
    headNurses: { '2026-12-01': 'Jamie Lee', '2026-12-03': 'Alex Kim' },
  });
  assert.throws(() => parseSchedule({ dates: ['2026-12-01'], headNurse: 'Alex Kim, Jamie Lee' }), { statusCode: 400 });
  assert.deepEqual(parseSchedule({ dates: ['2026-12-01', '2026-12-03'], headNurse: '' }).headNurses,
    { '2026-12-01': null, '2026-12-03': null });
});

test('rejects ambiguous CSV counts and malformed nurse names', () => {
  for (const body of [
    { dates: ['2026-12-01', '2026-12-02'], headNurse: 'Alex, Jamie, Sam' },
    { dates: ['2026-12-01'], headNurse: 'Alex, Jamie' },
    { dates: ['2026-12-01', '2026-12-02'], headNurse: 'Alex, ' },
    { dates: ['2026-12-01'], headNurse: 'A'.repeat(101) },
  ]) assert.throws(() => parseSchedule(body), { statusCode: 400 });
});

test('adds fixed shifts, preserves other entries, and safely handles a retry', async () => {
  const manual = { date: '2026-12-01', shift: '8pm-8am', location: 'Other', note: 'keep' };
  const untouched = { date: '2026-11-29', shift: '7am-3pm', location: 'Elsewhere' };
  const stored = new Map([['2026-12-01', manual], ['2026-11-29', untouched]]);
  const segments = [];
  const collection = { doc: date => ({ date }) };
  const db = {
    collection: name => {
      segments.push(name);
      return { doc: uid => {
        segments.push(uid);
        return { collection: name => { segments.push(name); return collection; } };
      } };
    },
    runTransaction: async fn => fn({
      getAll: async (...refs) => refs.map(ref => ({ exists: stored.has(ref.date), data: () => stored.get(ref.date) })),
      create: (ref, data) => { assert.ok(!stored.has(ref.date)); stored.set(ref.date, data); },
      update: (ref, data) => { stored.set(ref.date, { ...stored.get(ref.date), ...data }); },
    }),
  };
  const { dates, headNurses } = parseSchedule({ dates: ['2026-12-01', '2026-12-02', '2026-12-02'], headNurse: 'Taylor' });
  assert.deepEqual(await addWorkDates(db, 'owner', dates, () => 'timestamp', headNurses), {
    addedDates: ['2026-12-02'], skippedDates: ['2026-12-01'], updatedDates: [],
  });
  assert.deepEqual(segments, ['users', 'owner', 'workSchedule']);
  assert.deepEqual(stored.get('2026-12-02'), { date: '2026-12-02', shift: '7am-7pm', location: 'Kings County', source: 'nychhc-email', createdAt: 'timestamp', headNurse: 'Taylor' });
  assert.deepEqual(stored.get('2026-12-01'), manual);
  assert.deepEqual(stored.get('2026-11-29'), untouched);
  assert.deepEqual(await addWorkDates(db, 'owner', dates, () => 'later', headNurses), {
    addedDates: [], skippedDates: dates, updatedDates: [],
  });
  assert.equal(stored.size, 3);
});

test('updates only head-nurse assignment on existing endpoint-created schedule entries', async () => {
  const stored = new Map([['2026-12-01', {
    date: '2026-12-01', shift: '7am-7pm', location: 'Kings County', source: 'nychhc-email',
    headNurse: 'Alex Kim', createdAt: 'original',
  }]]);
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: date => ({ date }) }) }) }),
    runTransaction: async fn => fn({
      getAll: async (...refs) => refs.map(ref => ({ exists: stored.has(ref.date), data: () => stored.get(ref.date) })),
      update: (ref, data) => { stored.set(ref.date, { ...stored.get(ref.date), ...data }); },
      create: (ref, data) => { stored.set(ref.date, data); },
    }),
  };
  const schedule = parseSchedule({ dates: ['2026-12-01'], headNurse: 'Jamie Lee' });
  assert.deepEqual(await addWorkDates(db, 'owner', schedule.dates, () => 'updated-at', schedule.headNurses), {
    addedDates: [], skippedDates: [], updatedDates: ['2026-12-01'],
  });
  assert.deepEqual(stored.get('2026-12-01'), {
    date: '2026-12-01', shift: '7am-7pm', location: 'Kings County', source: 'nychhc-email',
    headNurse: 'Jamie Lee', createdAt: 'original', updatedAt: 'updated-at',
  });
});

test('empty dates do not start a database transaction', async () => {
  assert.deepEqual(await addWorkDates({}, 'owner', [], () => null), { addedDates: [], skippedDates: [] });
});

async function request(overrides = {}, save = async () => ({ addedDates: ['2026-12-01'], skippedDates: [], updatedDates: [] })) {
  let lookups = 0;
  let savedUid;
  let savedHeadNurses;
  const handler = createHandler({
    getOwnerUid: async () => { lookups++; return 'owner'; },
    save: async (uid, dates, headNurses) => { savedUid = uid; savedHeadNurses = headNurses; return save(uid, dates, headNurses); },
    logError: () => {},
  });
  const req = { method: 'POST', headers: {}, is: () => true, body: { dates: ['2026-12-01'] }, ...overrides };
  const res = { status(code) { this.code = code; return this; }, set() { return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res);
  return { ...res, lookups, savedUid, savedHeadNurses };
}

test('accepts a request without authorization and reports counts', async () => {
  const result = await request();
  assert.equal(result.code, 200);
  assert.equal(result.savedUid, 'owner');
  assert.equal(result.body.added, 1);
  assert.equal(result.body.location, 'Kings County');
  assert.equal(result.body.updated, 0);
});

test('passes head-nurse assignments through to storage and returns updated dates', async () => {
  const result = await request({ body: { dates: ['2026-12-01', '2026-12-02'], headNurse: 'Alex Kim, Jamie Lee' } },
    async () => ({ addedDates: ['2026-12-01'], skippedDates: [], updatedDates: ['2026-12-02'] }));
  assert.equal(result.savedHeadNurses['2026-12-01'], 'Alex Kim');
  assert.equal(result.savedHeadNurses['2026-12-02'], 'Jamie Lee');
  assert.equal(result.body.updated, 1);
});

test('enforces method, body type, size and dates before owner lookup', async () => {
  for (const [overrides, code] of [[{ method: 'GET' }, 405], [{ is: () => false }, 415], [{ rawBody: Buffer.alloc(16385) }, 413], [{ body: { dates: ['bad'] } }, 400]]) {
    const result = await request(overrides);
    assert.equal(result.code, code);
    assert.equal(result.lookups, 0);
  }
});

test('storage failures are retryable without exposing internal errors', async () => {
  const result = await request({}, async () => { throw Error('internal details'); });
  assert.equal(result.code, 500);
  assert.ok(!result.body.error.includes('internal details'));
});
