const TIME_ZONE = 'America/New_York';
const SCHEDULE = '0 9,15 * * *';

function reminderSlot(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}-${parts.hour}`;
}

function displayDeadline(alert) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(alert.deadline || '');
  if (!match) return 'date needs review';
  const [, year, month, day] = match;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(alert.deadlineTime || '')
    ? ` ${alert.deadlineTime}` : '';
  return `${day}-${month}-${year}${time}`;
}

function buildReminder(alerts) {
  const open = alerts.filter(alert => alert.status === 'open');
  if (!open.length) return null;
  const priorities = { critical: 0, high: 1, normal: 2, low: 3 };
  open.sort((a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999')
    || (priorities[a.priority] ?? 2) - (priorities[b.priority] ?? 2));
  const lines = open.slice(0, 4).map(alert => `${String(alert.title || 'Alert').slice(0, 140)} — ${displayDeadline(alert)}`);
  if (open.length > 4) lines.push(`+${open.length - 4} more in Time`);
  return {
    title: `Time · ${open.length} ${open.length === 1 ? 'alert needs' : 'alerts need'} attention`,
    body: lines.join('\n').slice(0, 900),
  };
}

// A per-user/slot lease prevents overlapping scheduler deliveries from sending
// the same digest twice. Failed sends release the lease for a retry. As with
// any external push, a crash after delivery but before recording it can repeat.
async function deliverReminder({ db, uid, slot, notification, send, now = Date.now }) {
  const ref = db.collection('users').doc(uid).collection('timeAlertDeliveries').doc(slot);
  const claimed = await db.runTransaction(async tx => {
    const snapshot = await tx.get(ref);
    const data = snapshot.exists ? snapshot.data() : {};
    if (data.status === 'sent' || (data.leaseUntil || 0) > now()) return false;
    tx.set(ref, { status: 'sending', leaseUntil: now() + 5 * 60 * 1000 }, { merge: true });
    return true;
  });
  if (!claimed) return;
  try {
    const result = await send(uid, notification);
    if (result.failureCount && !result.successCount) throw new Error('All push deliveries failed');
    await ref.set({ status: 'sent', leaseUntil: 0, sentAt: now(),
      successCount: result.successCount, failureCount: result.failureCount }, { merge: true });
    return result;
  } catch (error) {
    await ref.set({ status: 'failed', leaseUntil: 0 }, { merge: true });
    throw error;
  }
}

module.exports = { TIME_ZONE, SCHEDULE, reminderSlot, displayDeadline, buildReminder, deliverReminder };
