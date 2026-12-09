---
id: plans/2026-12-07-stamp-reward-retry
type: plan
author: main
created: 2026-12-07
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, kanban:EATS-005]
---

# Plan: EATS-005 stamp card reward retry (POC task list)

Branch `feature/eats365-stamp-reward-retry` from `feature/eats365-p2-pos-stamps` @ 4f8aecc0 (stacked; PR base = that branch, so #266's approved head stays as is). Step 0: commit the EATS-004 r2 re-review, set the first 2026-12-06 review superseded, add INDEX / active lines.

1. Migration `108_stamp_card_reward_issue.sql`: an issued marker on `member_stamp_cards` (e.g. `reward_coupon_id` / `reward_issued_at`, `reward_failed_at`) and a unique link coupon→card (R1); backfill existing completed cards as issued (R6); index for the reconcile's "completed, not issued, not failed" scan.
2. One issue function used by both paths: mint the coupon linked to the card and set the marker; a duplicate (unique violation / already issued) is "already issued", not an error. `reward_redeem` event only from the call that issued it (R4).
3. `completeCard` (staff + POS) goes through it; the staff path still sends its WhatsApp after a fresh issue only.
4. Reconcile use case + `/api/cron/stamp-rewards` (Bearer CRON_SECRET, as booking-reminders), grace period, batch limit, missing reward → failed (R2, R3, R5); no message (AC-4).
5. `scripts/cron/stamp-rewards.sh` + `deploy/README.md` Scheduled Jobs row (AC-3).
6. Evidence: DB tests on local Supabase per R-id; one live run: force a mint failure on a POS completion → no coupon → call the cron route with curl → coupon in `/member/query`; second call mints nothing.

Wiring: migration, repository, complete-stamp-card, cron route + wrapper + README, kanban EATS-005.
