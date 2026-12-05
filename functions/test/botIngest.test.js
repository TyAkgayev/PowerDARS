const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createIngestBotResultHandler } = require('../agents/botIngest');

async function send(overrides = {}) {
  let ownerLookups = 0;
  let saved;
  const handler = createIngestBotResultHandler({
    getOwnerUid: async () => { ownerLookups++; return 'fixed-owner'; },
    save: async (uid, body) => { saved = { uid, body }; return { written: ['insuranceStatus/latest'] }; },
    logError: () => {},
  });
  const req = {
    method: 'POST', rawBody: Buffer.from('{}'), headers: {},
    body: { source: 'geico', data: { insuranceStatus: 'OK' } }, ...overrides,
  };
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler(req, res);
  return { ...res, ownerLookups, saved };
}

test('accepts bot results without Authorization and always uses the configured owner', async () => {
  const result = await send();
  assert.equal(result.code, undefined);
  assert.equal(result.ownerLookups, 1);
  assert.equal(result.saved.uid, 'fixed-owner');
  assert.equal(result.body.ok, true);
});

test('rejects invalid requests before looking up or writing to the owner account', async () => {
  for (const [overrides, code] of [
    [{ method: 'GET' }, 405],
    [{ rawBody: Buffer.alloc(256 * 1024 + 1) }, 413],
    [{ body: { source: 'unknown', data: {} } }, 400],
  ]) {
    const result = await send(overrides);
    assert.equal(result.code, code);
    assert.equal(result.ownerLookups, 0);
    assert.equal(result.saved, undefined);
  }
});
