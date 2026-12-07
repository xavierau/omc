---
id: artifacts/2026-12-07-stamp-reward-retry-impl
type: artifact
author: dev
created: 2026-12-07
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, plans/2026-12-07-stamp-reward-retry, artifacts/2026-12-07-stamp-reward-retry-dev-handoff, tests/evidence/2026-12-07-stamp-reward-retry, kanban:EATS-005]
---

# EATS-005 implementation note: a completed stamp card always gets its reward coupon

Stage: POC (`WT_STAGE=poc`). Branch `feature/eats365-stamp-reward-retry` from 4f8aecc0, PR #267 into `feature/eats365-p2-pos-stamps`.

## Files Changed

| File | Purpose |
|---|---|
| `supabase/migrations/108_stamp_card_reward_issue.sql` | `coupons.stamp_card_id` + unique index `uq_coupons_stamp_card` (R1); card columns `reward_issued_at`, `reward_coupon_id`, `reward_failed_at`; pending-scan partial index; backfill (R6); trigger `stamp_card_reward_issued` (marks the card issued in the coupon insert, refuses another member/restaurant or an issued card) |
| `src/application/issue-stamp-card-reward.ts` (new) | the one issue routine: card → reward (same restaurant) → mint linked to the card → event only when this call minted |
| `src/application/reconcile-stamp-rewards.ts` (new) | reconcile use case with deps, 10 min grace, 50 per run, counts + card ids in logs |
| `src/app/api/cron/stamp-rewards/route.ts` (new) | Bearer `CRON_SECRET` route, step/500 shape of booking-reminders |
| `src/application/complete-stamp-card.ts` | both completion paths go through the issue routine; staff WhatsApp only after a fresh issue |
| `src/application/mint-and-deliver-reward.ts` | `mintRewardCoupon` takes `stampCardId`; the code-collision retry no longer retries a card conflict; `deliver` exported as `deliverReward`; `isStampCardRewardConflict` |
| `src/infrastructure/supabase/repositories/{coupon-mapper,coupon-repository}.ts` | `stampCardId` → `stamp_card_id` on insert |
| `src/infrastructure/supabase/repositories/stamp-card-repository.ts` | record gains the two markers; `listPendingStampRewardCards`, `markStampCardRewardFailed` |
| `scripts/cron/stamp-rewards.sh`, `deploy/README.md` | wrapper + Scheduled Jobs row (every 5 min), "six" jobs, release pre-check |
| tests | `stamp-reward-retry.db.test.ts` (6), `stamp-reward-retry.postgrest.db.test.ts` (9), `issue-stamp-card-reward.test.ts` (9), `reconcile-stamp-rewards.test.ts` (3), cron `route.test.ts` (8), `complete-stamp-card.test.ts` rewritten (7) |

## Key Decisions

- **Link on the coupon, marker on the card.** The unique index on `coupons.stamp_card_id` is R1. The trigger writes the card marker inside the coupon insert, so there is no state with a linked coupon and an unmarked card. The trigger raises with SQLSTATE 23505 for an already-issued/failed card, so the app classifies it like the index conflict.
- **Event after the mint, outside the transaction.** `reward_redeem` goes through `emitEvent` (listener dispatch), as before. A crash between the coupon insert and the event loses that event (coupon kept, card marked); never two events.
- **Immediate path keeps its behaviour on a missing reward**: it now also marks the card failed, then throws as before. A failed issue still skips `openNextStampCard`; `apply_stamp` opens a card on the next stamp, as before.
- **Reconcile deps** (`stampRewardDeps()`), as booking-reminders, so the DB test scopes the real listing query to its own restaurants (`restaurantIds`, tests only) and never touches the owner's rows.
- **Live-run fault**: a local-only DB trigger on `coupons` for the walk's member, dropped after; no test hook in app code. The 10-minute grace was passed by moving that card's `completed_at` back 11 minutes.

## Tests

15 DB tests (6 psql, 9 PostgREST) on local Supabase 127.0.0.1:55622; 27 unit tests new or rewritten. Red: `red.log` (4 psql failures, PostgREST file failed to import). Green: `green-db.log`, `green-related.log` (EATS-004 DB tests + related units, 1038 passed). Gate: `ac7-gate.log` (tsc clean, 9968 passed, 0 failed). Live: `ac6-live-walk.log`, `ac6-app-log.log`.

## Deferred / Tech Debt

- A card whose issue throws every run for a reason other than a missing reward is retried every run; with >50 such cards they would hold the batch (oldest first). Not seen; no attempt counter added.
- Release-window double mint (README pre-check): cards completed by the old code between migration and restart.
- The reconcile does not open the next card; `apply_stamp` does on the next stamp.

## Review Hand-off

- Trigger `stamp_card_reward_issued`: the 23505 reuse and the refusal paths.
- `isStampCardRewardConflict` regex vs the PostgREST message text.
- `complete-stamp-card.test.ts` was rewritten (it mocked `mintAndDeliverReward`, no longer called by this file).
