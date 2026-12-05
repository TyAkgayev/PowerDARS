const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTicket, storeTicket, createHandler } = require('../lib/courtTicketIngest');

const valid = {
  source: 'grok-email', externalId: 'message-123-ticket-1', ticketNumber: 'ABC123',
  violationCharge: 'Speeding', hearingDate: '2027-01-15',
};

test('normalizes valid ticket data and allows an omitted ticket number', () => {
  assert.deepEqual(normalizeTicket(valid), { ...valid, violationPoints: null });
  assert.equal(normalizeTicket({ ...valid, ticketNumber: null }).ticketNumber, null);
  assert.equal(normalizeTicket({ ...valid, violationPoints: 3 }).violationPoints, 3);
});

test('rejects missing fields, invalid dates, unsupported fields, and invalid points', () => {
  for (const body of [
    null,
    { ...valid, hearingDate: '2027-02-29' },
    { ...valid, hearingDate: '01/15/2027' },
    { ...valid, violationCharge: '  ' },
    { ...valid, uid: 'another-user' },
    { ...valid, violationPoints: -1 },
    { ...valid, violationPoints: 2.5 },
  ]) assert.throws(() => normalizeTicket(body), { statusCode: 400 });
  assert.equal(normalizeTicket({ ...valid, hearingDate: '2028-02-29' }).hearingDate, '2028-02-29');
});

test('stores idempotently and updates corrected ticket data under the same external ID', async () => {
  let stored;
  const ref = {};
  const db = {
    collection: name => { assert.equal(name, 'users'); return { doc: uid => { assert.equal(uid, 'owner'); return { collection: name => { assert.equal(name, 'courtTickets'); return { doc: id => { ref.id = id; return ref; } }; } }; } }; },
    runTransaction: async fn => fn({
      get: async () => ({ exists: !!stored, data: () => stored }),
      set: (_ref, value) => { stored = value; },
      update: (_ref, value) => { stored = { ...stored, ...value }; },
    }),
  };
  const ticket = normalizeTicket(valid);
  assert.equal((await storeTicket(db, 'owner', ticket, () => 'created')).outcome, 'created');
  assert.equal(stored.status, 'open');
  assert.equal((await storeTicket(db, 'owner', ticket, () => 'ignored')).outcome, 'duplicate');
  const corrected = { ...ticket, hearingDate: '2027-01-20' };
  assert.equal((await storeTicket(db, 'owner', corrected, () => 'updated')).outcome, 'updated');
  assert.equal(stored.hearingDate, '2027-01-20');
  assert.equal(stored.status, 'open');
});

async function request(overrides = {}, save = async () => ({ ticketId: 'id', outcome: 'created' })) {
  let lookupCount = 0;
  let savedUid;
  const handler = createHandler({
    getOwnerUid: async () => { lookupCount++; return 'owner'; },
    save: async (uid, ticket) => { savedUid = uid; return save(uid, ticket); },
    logError: () => {},
  });
  const req = { method: 'POST', rawBody: Buffer.from('{}'), is: () => true, body: valid, ...overrides };
  const res = { status(code) { this.code = code; return this; }, set() { return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res);
  return { ...res, lookupCount, savedUid };
}

test('returns create and duplicate statuses and rejects unsupported requests before owner lookup', async () => {
  assert.equal((await request()).code, 201);
  assert.equal((await request({}, async () => ({ ticketId: 'id', outcome: 'duplicate' }))).code, 200);
  for (const [overrides, code] of [
    [{ method: 'GET' }, 405],
    [{ is: () => false }, 415],
    [{ rawBody: Buffer.alloc(16 * 1024 + 1) }, 413],
    [{ body: { ...valid, hearingDate: 'bad' } }, 400],
  ]) {
    const result = await request(overrides);
    assert.equal(result.code, code);
    assert.equal(result.lookupCount, 0);
  }
});
