const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function loadPush(docs, multicast) {
  const ref = { collection: () => ref, doc: () => ref, get: async () => ({ empty: !docs.length, docs }) };
  const common = { db: ref, admin: { messaging: () => ({ sendEachForMulticast: multicast }) } };
  const context = { module: { exports: {} }, require: name => {
    assert.equal(name, './common'); return common;
  } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../lib/push.js'), 'utf8'), context);
  return context.module.exports;
}
test('no registered devices sends nothing and reports zero', async () => {
  const push = loadPush([], () => { throw Error('Should not send'); });
  const result = await push.sendToUserTokens('owner', { title: 'Time' });
  assert.equal(result.successCount, 0);
  assert.equal(result.failureCount, 0);
});
test('multicast batches at 500, totals results and removes invalid tokens', async () => {
  const batches = []; const deleted = [];
  const docs = Array.from({ length: 501 }, (_, i) => ({ id: `token-${i}`, ref: { delete: async () => { deleted.push(i); } } }));
  const push = loadPush(docs, async ({ tokens, notification }) => {
    batches.push(tokens.length); assert.equal(notification.title, 'Time');
    return { successCount: tokens.length - 1, failureCount: 1,
      responses: tokens.map((_, i) => i === 0 ? { success: false, error: { code: 'messaging/registration-token-not-registered' } } : { success: true }) };
  });
  const result = await push.sendToUserTokens('owner', { title: 'Time' });
  assert.deepEqual(batches, [500, 1]);
  assert.deepEqual(deleted, [0, 500]);
  assert.equal(result.successCount, 499);
  assert.equal(result.failureCount, 2);
});
