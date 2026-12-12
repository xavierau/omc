---
id: reviews/2026-12-02-book-021-code-review
type: review
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-021, specs/2026-12-02-book-021-deposits-release-switch, threats/2026-12-02-book-021-deposits-release-switch]
---
# BOOK-021 `/code-review high` on 72a92774..686282e9

Run by dev (book021-dev) on the branch diff `72a92774..686282e9` (the first commit). Fixes are in `b7406b0d`.
9 findings: 2 important, 7 nit.

| # | Sev | Where | Finding | Disposition |
|---|---|---|---|---|
| 1 | important | `src/domain/entities/booking-deposit.ts:44` | `NON_FINAL_DEPOSIT_STATUSES` counts `paid`, `lapsed`, `refunded` (they have outgoing moves), so once a pilot has used deposits, `/p` and the webhook never 404 again with the switch off. | **Kept by design, docs corrected.** Each of those can still get a money event from Stripe (late payment after a lapse; a dashboard refund of a paid deposit; `refund.failed` after `refunded`, W6c). Threat R78 / spec AC-4 put "never strand money" above the 404. The 404 still holds where it matters for this release: production has never taken a deposit. `.env.example` and `deploy/README.md` now say the routes stay reachable after deposits were used (token- and signature-checked). A narrower or time-windowed definition is raised to the owner as a decision in the impl artifact. |
| 2 | important | `src/app/api/webhooks/payments/stripe/route.ts:45` | When the gate is closed, account events (`account.updated`, deauthorized) also get a 404, so a deauthorization during a switched-off period is lost. | **Not changed: fixed item.** The brief fixes the webhook at 404 while off everywhere with nothing in flight. Given #1, this only happens when no deposit was ever taken (or all were kept / refunded elsewhere). If it does, turning the switch on with a deauthorized account makes startDeposit fail, and the diner gets the existing `payment_unavailable` answer (R54: no booking is held, nothing is charged). Raised as an FYI. |
| 3 | nit | `.../payments/link/return/route.ts:44` | The OAuth return gives raw JSON 404 for an off restaurant, and 404 comes before the admin 403. | **Not changed: fixed item** ("link/return return 404"). It only happens if the operator turns a restaurant off in the middle of a link. Settings would not show the Payments block to show a notice anyway. |
| 4 | nit | `src/application/payments/deposits-release.ts:44` | While off, every `/p` and webhook hit runs the non-final query; no status index, so it can be a full scan. | **Accepted** (threat model, Open Risks: "one indexed count, low traffic", main 2026-12-02). The query is `limit 1` and stops at the first in-flight row. A full scan needs every row kept / refunded elsewhere on a table of pilot size. No migration is allowed (fixed). Caching was considered and dropped: a process-lifetime "false" memo is sound but leaks across in-process tests. |
| 5 | nit | `src/domain/value-objects/deposits-switch.ts:25` | `ALL` / `OFF` fail closed (correct), but the warning only talked about malformed ids. | **Fixed** (`b7406b0d`). The warning now says the accepted values ("off, all (lower case) or a list of restaurant ids"); it is one fixed text, so nothing of the value is logged. Test added. |
| 6 | nit | `src/application/agent/process-agent-reply.ts:341` | The tool-description switch defaulted to on when it was not wired. | **Fixed** (`b7406b0d`). It now defaults to off (fail closed, R76); agent-deps wires the real switch. Test updated: not wired = no deposit sentence. |
| 7 | nit | `src/application/payments/deposits-release.ts:54` | `withoutDepositTemplate` returns `T`, so the type still claims `deposit_request` exists. | **Accepted, guarded.** The only per-kind consumer (`BookingTemplateStatusList`) filters by presence, and `parseTemplateStatuses` requires every other kind (tests in `booking-template-statuses-ui.test.tsx`). An honest optional type would touch ~25 call sites of `BookingTemplateStatuses` for a POC switch. Left for a later cleanup. |
| 8 | nit | `src/hooks/use-booking-availability.ts:51` | The `listedKinds` block was inserted between `parseTemplateStatuses` and its doc comment. | **Fixed** (`b7406b0d`). |
| 9 | nit | `.claude/kanban.json` | No BOOK-021 entry. | **Fixed**: BOOK-021 added to Review with workspace_artifacts and the PR (final commit). |

After the fixes: whole-project `tsc --noEmit` exit 0 (`artifacts/evidence/2026-12-02-book-021/tsc.log`). Full vitest: 790 files / 9389 tests passed (`vitest-full.log`).
