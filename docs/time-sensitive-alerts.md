# Time-sensitive alert ingestion

`ingestTimeSensitiveAlert` accepts notices from an email filter or other external bot. Accepted alerts are stored in `users/{ownerUid}/timeSensitiveAlerts/{alertId}` and appear live in the Time screen. Open alerts are summarized in a push notification at 9:00 AM and 3:00 PM every day in America/New_York (including daylight-saving changes). No push is sent on ingestion itself. Ingestion never changes verified license/account status.

## Deployment and credentials

This is a public Firebase Cloud Function, separate from the Vercel frontend deployment. No shared key, Firebase login, or Authorization header is required. Deploy `functions:ingestTimeSensitiveAlert,functions:sendTimeSensitiveAlertReminders` from the repository root and use the HTTPS URL returned by Firebase. The function's region is `us-central1`.

Every submission is saved only to the existing bot owner account configured in `functions/agents/timeSensitiveAlertIngest.js`; callers cannot choose a destination UID or email. Since there is no caller authentication, anyone who discovers the endpoint can submit bounded alert data to that one account. Payload validation, size limits, and stable IDs constrain errors and duplicates but do not identify the bot.

## Request

Send `POST` with `Content-Type: application/json`. No Authorization header is required.

```json
{
  "source": "grok-email",
  "externalId": "email-message-id:license-termination",
  "title": "License termination notice",
  "summary": "The email says the license will terminate on December 15 unless the requested action is completed.",
  "priority": "high",
  "deadline": "2026-12-15",
  "category": "License",
  "excerpt": "Your license will terminate effective December 15, 2026.",
  "sourceUrl": "https://mail.google.com/"
}
```

Replace the example source URL with a usable deep link to the actual email, or omit it. Avoid forwarding the full mailbox or unrelated email content.

Required strings: `source` (80 characters), `externalId` (500), `title` (200), `summary` (4000). Strings are trimmed and cannot be empty.

Optional fields:

- `priority`: `low`, `normal` (default), `high`, or `critical`.
- `deadline`: a real `YYYY-MM-DD` date, or null/omitted when uncertain. This is a calendar date, not a timestamp. Do not guess ambiguous email dates; the UI shows “Deadline needs review.”
- `category`: up to 80 characters.
- `excerpt`: supporting source text, up to 2000 characters.
- `sourceUrl`: an HTTPS URL without embedded credentials, up to 2048 characters. The server stores it without fetching it.

The request body is limited to 32 KiB. Unknown fields are ignored. Status, timestamps, and the destination account are controlled by the server.

## Retries and corrections

Use the same `source` and `externalId` for every retry of the same notice. If one email contains multiple distinct notices, give each notice a stable suffix. Do not generate a new random ID on each attempt.

The server hashes the source/ID pair and writes transactionally:

- First submission: HTTP 201, `outcome: "created"`, status `open`.
- Identical retry: HTTP 200, `outcome: "duplicate"`, no write.
- Corrected content under the same source/ID: HTTP 200, `outcome: "updated"`, preserving creation time and lifecycle status.

Example response:

```json
{"ok":true,"alertId":"<stable hash>","outcome":"created"}
```

Send the complete alert when correcting it; omitted optional fields become null/default. An update does not reopen a resolved alert. The Time screen lets the user mark alerts resolved; those disappear from the active list and future summaries.

Retry timeouts and HTTP 500/503 with exponential backoff and the same ID. Fix HTTP 400/405/413/415 errors before retrying. A successful response means the alert is persisted, not that a push was delivered.

## Verification

Run `node --test functions/test/timeSensitiveAlerts.test.js`. These tests cover validation, fixed owner scoping, idempotency, corrections preserving lifecycle state, and error responses using a transaction stub. A deployed smoke test is still required to validate the owner lookup, Firestore, and the signed-in Time screen together.

## Push reminders

The schedule is `0 9,15 * * *` in `America/New_York`. Each run sends one digest per user with open alerts to their registered devices, including overdue alerts and notices without confirmed deadlines. Empty feeds send nothing. Digests show up to four titles/deadlines and the count of additional alerts.

Custom alerts created directly in the Time screen may include an optional `deadlineTime` in 24-hour `HH:MM` format. The countdown updates every second. Dates display as `MM-DD-YYYY`; entry accepts separated dates such as `MM-DD-YYYY` or `MM/DD/YYYY`, as well as compact `MMDDYY` and `MMDDYYYY` dates (for example, `101226` or `10122026`). Alerts are ordered by soonest deadline, with undated alerts last and overdue deadlines shown in red. Reminder digests show dates as `DD-MM-YYYY` with the time when one is set. Bot ingestion continues to use the date-only `deadline` field unless its endpoint schema is separately updated.

Users enable notifications from Time on each browser/device, or reuse an existing registration from the Car screen. OS/browser permission still requires the user's action. Native app push is not supported by the existing registration utility; this implementation uses web push. Successful FCM acceptance does not guarantee device delivery at an exact second.

Delivery receipts under `users/{uid}/timeAlertDeliveries/{date-hour}` prevent ordinary scheduler retries and overlapping runs from repeating successful digests. All-token failures release the lease for retry; partial delivery is logged without resending to successful devices. As with most external message systems, a crash after sending but before recording success can cause a duplicate. No-device runs send nothing. Foreground registration is shared, and background notification payloads use FCM's automatic display to avoid duplicate notifications.

Run all feature tests with `node --test functions/test/*.test.js`. Deployment and a real-device push check are required before treating this as live.
