const { onSchedule } = require('firebase-functions/v2/scheduler');
const { db } = require('../lib/common');
const { sendToUserTokens } = require('../lib/push');
const { TIME_ZONE, SCHEDULE, reminderSlot, buildReminder, deliverReminder } = require('../lib/timeAlertReminders');

exports.sendTimeSensitiveAlertReminders = onSchedule(
  { schedule: SCHEDULE, timeZone: TIME_ZONE, retryCount: 3 },
  async event => {
    const slot = reminderSlot(new Date(event.scheduleTime));
    const users = await db.collection('users').get();
    let failures = 0;
    for (const user of users.docs) {
      try {
        const alerts = await user.ref.collection('timeSensitiveAlerts').where('status', '==', 'open').get();
        const notification = buildReminder(alerts.docs.map(doc => doc.data()));
        if (!notification) continue;
        const result = await deliverReminder({ db, uid: user.id, slot, notification, send: sendToUserTokens });
        if (result?.failureCount) console.warn('Some Time push deliveries failed', { uid: user.id, failureCount: result.failureCount });
      } catch (error) {
        failures++;
        console.error('Time reminder failed', { uid: user.id, error: error.message });
      }
    }
    if (failures) throw new Error(`Time reminders failed for ${failures} users`);
  },
);
