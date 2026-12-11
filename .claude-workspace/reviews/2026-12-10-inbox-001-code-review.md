---
id: reviews/2026-12-10-inbox-001-code-review
type: review
author: main
created: 2026-12-10
status: active
related: [kanban:INBOX-001, specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox]
range: 7fc8a240..ae2b249c (PR #269)
---
# Code review: INBOX-001 PR #269 (/code-review high)

Each finding below was checked by hand against the code at ae2b249c.

| # | Sev | Where | Finding | Main check | Route |
|---|---|---|---|---|---|
| 1 | important | application/inbox/agent-handover.ts:21 | When shadow mode runs `handoff_to_staff`, it sets inbox handover and the real bot goes silent | Confirmed: `handoverAwareSilences` wraps every run; NOT_IN_SHADOW filters only the change and cancel booking tools | W2c fix |
| 2 | important | inbox-conversation-repository.ts:19 | Handover never expires; only a staff resolve ends it | Confirmed. Per spec (line 43 and AC-11) this is by design, so it is an owner decision | Decide D1 |
| 3 | important | webhooks/whatsapp/handlers.ts:58 | The handover gate drops state-changing handlers: the booking confirm code, receipt points claim and Flow contact form | Confirmed: `botMayReply` returns before `dispatchRoute`. This loses data, so fix it as "state handlers run, their replies suppressed" | W2c fix |
| 4 | important | application/inbox/apply-inbox-statuses.ts:22 | A receipt that arrives before its outbound row is dropped for good | Confirmed: `find` returns null → return false, and nothing retries | W2c fix |
| 5 | important | application/inbox/send-staff-message.ts:56 | If the record write fails after the provider sent, the API returns 500 or 404, which leads to a duplicate send | Confirmed: `recordSend` runs after the send and throws `notFound` | W2c fix |
| 6 | important | migrations/109_inbox.sql:243 | A failed staff send still sets handover (staff_reply) | Confirmed: the UPDATE does not check p_status | W2c fix (new migration) |
| 7 | nit | inbox-thread.tsx:65 | The contact_us reason has no label | Confirmed in the W2b handoff fyi | W2c fix |
| 8 | nit | inbox-screen.tsx:80 | `now` goes stale past midnight | Plausible | W2c fix |
| 9 | nit | use-inbox.ts:213 | Mark-read is not retried after a failure | Plausible | W2c fix |
| 10 | nit | .claude/kanban.json | INBOX-001 is missing on the branch | Main checkout carries it uncommitted, alongside BOOK changes | main, at merge |
