---
id: specs/2026-12-07-stamp-reward-retry
type: spec
author: main
created: 2026-12-07
status: active
supersedes: null
superseded_by: null
related: [kanban:EATS-005, kanban:EATS-004, specs/2026-12-05-eats365-pos-stamps, threats/2026-12-07-stamp-reward-retry, plans/2026-12-07-stamp-reward-retry]
---

# PRD: A completed stamp card always gets its reward coupon (EATS-005)

## Problem Statement

Review 2026-12-06 (EATS-004): when a card completes, the reward coupon is minted after the stamp has committed; a failed mint is only logged and never retried, on the staff-scan path and the POS path. On the POS path no cashier sees the failure, and since EATS-004 r2 the mint runs after the till's answer, so a process restart in between also loses it. Owner, 2026-12-06: fix before the production release; 2026-12-07: "yes go ahead".

**Learn-question (POC):** after a mint fails or the process dies mid-completion, does the member still end up with exactly one reward coupon, without anyone noticing or acting? From: the owner. Where: the member's coupons in the dashboard and `/member/query` at the till.

## User Stories

### Story 1: "stored reward-issued marker + retry/reconcile, for both the staff-scan and the POS completion paths"
- **AC-1** Given a card completed (staff scan or Eats365 bill) whose reward mint failed or never ran, when the reconcile runs, then the member gets the reward coupon (same terms as a normal completion, incl. till terms) and the card is marked issued.
- **AC-2** A completed card never gets more than one reward coupon, whatever the number of retries, reconcile runs or concurrent attempts (enforced by the database, not by timing).
- **AC-3** The reconcile is reachable as a cron route (Bearer `CRON_SECRET`, like the existing `/api/cron/*`), ships with a `scripts/cron/` wrapper and a row in `deploy/README.md` Scheduled Jobs, and logs counts only.
- **AC-4** A retried coupon sends no WhatsApp message (default ruling below); the normal staff-scan completion still sends its message as today, and the POS completion still sends none.
- **AC-5** Cards completed before this change are treated as issued: deploying it mints nothing for old cards.

## UI Feedback States

No new UI. The coupon appears in the member's coupon list and in `/member/query` like any reward coupon.

## Scope

**In:** an issued marker on completed cards, a DB-enforced one-coupon-per-card guard, the immediate path using it, a cron reconcile, the Forge job wrapper and README row, backfill of existing completed cards.

**Out:** WhatsApp on a retried reward, points-redemption mint failures (`redeem-reward.ts`), repairing cards that failed before this change, dashboard alerts.

## Explicitly Not Handled

- Rewards lost before this change are not repaired (backfill marks old completed cards issued).
- A retried reward sends no WhatsApp message: the member sees it at the till or in the dashboard.
- A card whose reward no longer exists is marked as failed and logged, not retried forever.
- The Forge Scheduled Job is created at the production release, not by this PR.

## Open Questions

1. Should a reward retried for a staff-scan completion also send the WhatsApp message? Default: no (a late message the member can't place; the coupon is visible). Revisit with slice 6.
