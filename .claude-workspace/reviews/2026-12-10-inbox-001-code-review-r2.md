---
id: reviews/2026-12-10-inbox-001-code-review-r2
type: review
author: main
created: 2026-12-10
status: active
related: [kanban:INBOX-001, reviews/2026-12-10-inbox-001-code-review, specs/2026-12-09-inbox-001-operator-inbox]
range: 7fc8a240..f8126841 (PR #269, after W2c + W2d)
---
# Code review r2: INBOX-001 PR #269 (/code-review high)

| # | Sev | Where | Finding | Main check | Route |
|---|---|---|---|---|---|
| 1 | important | src/hooks/use-inbox.ts:190 | After "load older", each poll replaces the latest page and messages that slide off it disappear (a gap between `older` and the latest 50) | Confirmed: refresh keeps `same.older` and replaces `thread` | W2e fix |
| 2 | important | webhooks/whatsapp/handover-state-handlers.ts:35 | During handover a receipt image enters pending_confirmation, but the YES/amount reply is dropped, so the claim is orphaned and the points are still lost | Confirmed: the state set is flow, confirm code and receipt image only | W2e, main ruling below |
| 3 | nit | src/hooks/use-inbox.ts:109 | After "load more", rows that left the view stay listed | Plausible | W2e fix |
| 4 | nit | migrations/110_inbox_staff_read.sql:91 | The unread total counts resolved conversations | Plausible | W2e fix (new migration) |
| 5 | nit | infrastructure/whatsapp/provider-factory.ts:45 | `WHATSAPP_PROVIDER=fake` makes inbound webhooks return 500 | Plausible | W2e fix |
| 6 | nit | .claude/kanban.json | INBOX-001 is missing on the branch | Same as r1 #10 | main, at merge |

## Main ruling on #2 (reversible; told to the owner as a default)
A receipt needs a dialogue: prompt, then YES/NO or the amount. O1 forbids bot messages during handover, so the bot cannot complete it.
- During handover, a receipt image is NOT processed by the bot. It stays an inbound message that staff see in the inbox, and no orphan pending row is created.
- One-shot state changes that need no reply keep running silently: the Flow submission and the booking confirm code. A consent YES/NO reply to an opt-in prompt is recorded silently only if one was outstanding.
- JOIN, CLAIM and receipt confirmations are not run. Their value is the bot's reply, and staff handle them.
