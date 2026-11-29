const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SCHEDULE, TIME_ZONE, reminderSlot, buildReminder, deliverReminder } = require('../lib/timeAlertReminders');

test('schedule is 9 AM and 3 PM New York time, in winter and summer', () => {
  assert.equal(SCHEDULE, '0 9,15 * * *');
  assert.equal(TIME_ZONE, 'America/New_York');
  for (const [utc, slot] of [
    ['2026-12-01T14:00:00Z', '2026-12-01-09'], ['2026-12-01T20:00:00Z', '2026-12-01-15'],
    ['2026-07-01T13:00:00Z', '2026-07-01-09'], ['2026-07-01T19:00:00Z', '2026-07-01-15'],
  ]) assert.equal(reminderSlot(new Date(utc)), slot);
});
test('empty and resolved-only feeds do not notify', () => {
  assert.equal(buildReminder([]), null);
  assert.equal(buildReminder([{ status: 'resolved', title: 'Done' }]), null);
});
test('digest includes overdue and unknown-date alerts, sorted by deadline, with bounded content', () => {
  const result = buildReminder([
    { status: 'open', title: 'Unknown' },
    { status: 'resolved', title: 'Hidden' },
    { status: 'open', title: 'Overdue', deadline: '2020-01-01' },
    ...Array.from({ length: 5 }, (_, i) => ({ status: 'open', title: `Later ${i}`, deadline: '2027-01-01' })),
  ]);
  assert.match(result.title, /7 alerts/);
  assert.ok(result.body.startsWith('Overdue'));
  assert.match(result.body, /\+3 more/);
  assert.ok(!result.body.includes('Hidden'));
  assert.ok(result.body.length <= 900);
  assert.match(buildReminder([{ status: 'open', title: 'Unknown' }]).body, /date needs review/);
});
function fixture() {
  let stored;
  const ref = { collection: () => ref, doc: () => ref, set: async data => { stored = { ...stored, ...data }; } };
  const db = { collection: () => ref, runTransaction: async fn => fn({
    get: async () => ({ exists: !!stored, data: () => stored }),
    set: (_, data) => { stored = { ...stored, ...data }; },
  }) };
  return { db, state: () => stored };
}
test('successful digest is not resent for the same slot', async () => {
  const f = fixture(); let sends = 0;
  const args = { db: f.db, uid: 'owner', slot: '2026-12-01-09', notification: {}, now: () => 1000,
    send: async () => { sends++; return { successCount: 1, failureCount: 0 }; } };
  await deliverReminder(args);
  await deliverReminder(args);
  assert.equal(sends, 1);
  assert.equal(f.state().status, 'sent');
});
test('failed send releases lease and can be retried', async () => {
  const f = fixture();
  const args = { db: f.db, uid: 'owner', slot: 'slot', notification: {}, now: () => 1000,
    send: async () => ({ successCount: 0, failureCount: 1 }) };
  await assert.rejects(deliverReminder(args));
  assert.equal(f.state().status, 'failed');
  await deliverReminder({ ...args, send: async () => ({ successCount: 1, failureCount: 0 }) });
  assert.equal(f.state().status, 'sent');
});
test('active lease suppresses overlapping invocation', async () => {
  const f = fixture(); let release;
  const pending = new Promise(resolve => { release = resolve; });
  let sends = 0;
  const args = { db: f.db, uid: 'owner', slot: 'slot', notification: {}, now: () => 1000,
    send: async () => { sends++; await pending; return { successCount: 1, failureCount: 0 }; } };
  const first = deliverReminder(args);
  await new Promise(resolve => setImmediate(resolve));
  await deliverReminder(args);
  release(); await first;
  assert.equal(sends, 1);
});
