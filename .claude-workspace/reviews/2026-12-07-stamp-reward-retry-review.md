---
id: reviews/2026-12-07-stamp-reward-retry-review
type: review
author: verifier
mode: re-review
created: 2026-12-07
status: superseded
supersedes: null
superseded_by: reviews/2026-12-07-stamp-reward-retry-r2-rereview
related: [specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, plans/2026-12-07-stamp-reward-retry, artifacts/2026-12-07-stamp-reward-retry-dev-handoff, artifacts/2026-12-07-stamp-reward-retry-impl, kanban:EATS-005]
---

# Code Review: EATS-005 stamp card reward retry (PR #267)

## Summary

Range `4f8aecc0..f9dc16f4` (origin `feature/eats365-stamp-reward-retry` = `f9dc16f4`, checked with `git ls-remote`; escalation condition not met). The brief says `mode: re-review`, but no earlier review of this PR exists in `reviews/`, so this is a full first review of the range against spec AC-1..AC-5 and threat R1..R6, with the brief's nine focus points.

The core design is sound. One coupon per card is a partial unique index on `coupons.stamp_card_id`. The card marker is written by an AFTER INSERT trigger in the same statement, so a linked coupon never exists next to an unmarked card, even when the client times out after the server committed. The pre-check and the 23505 classification turn every duplicate into `already_issued`. Only the call whose insert won emits `reward_redeem`. Reconcile and POS send nothing.

One defect blocks: a transient error while reading the reward is treated as "reward deleted". The card is marked `reward_failed_at` for good, and the reconcile never retries it. That is a permanent coupon loss in exactly the failure class (a database or network blip) this change exists to repair.

The deploy-window double mint (focus 2) is real but narrow. I rate it should-fix and recommend a small code fix over the README's manual step.

Run here: the 4 touched unit files passed (27 tests). The 2 EATS-005 DB files passed against local Supabase 127.0.0.1:55622 under `resource-lock.py supabase-whatsapp-crm` (15 passed, none skipped). Integration 5db591fd… and member cf793669… were not touched. The tests delete only the restaurants they create.

## Focus-point results

| # | Focus | Result |
|---|---|---|
| 1 | R1 one coupon per card under every interleaving | Holds (see below); finding C1 is the exception, where the card ends with zero coupons, not two |
| 2 | Backfill R6 + deploy-window gap | Backfill correct and idempotent; gap = I1 (should-fix, code fix recommended) |
| 3 | R2 member/restaurant/reward from the card row, till terms copied | Holds: `issue-stamp-card-reward.ts:29-48` reads only the card; trigger `108:47-59` refuses a coupon whose member/restaurant differ; `buildCouponParams` copies `posTerms`; DB test asserts COF30 + condition list |
| 4 | R3 cron auth identical to booking-reminders, logs counts and ids | Holds: `route.ts:13-16` byte-identical `authorized()`; GET+POST as booking-reminders; logs `err.name`, counts and card ids only (`reconcile-stamp-rewards.ts:50-62`) |
| 5 | R4 one `reward_redeem` per card, retry flag | Holds: event only after a winning insert (`issue-stamp-card-reward.ts:39-41`), `retry: true` on reconcile; see M1 for event ordering |
| 6 | R5 grace, batch, missing reward, starvation | Grace 10 min, 50/run oldest first, missing reward marked once: hold. "Missing" is mis-detected (C1). Starvation: M2 |
| 7 | Staff sends once after a fresh issue; POS and reconcile never | Holds: `complete-stamp-card.ts:51-53` (deliver only on `issued` and only when `deliver` is non-null; POS passes `null`; reconcile never calls deliver) |
| 8 | 108 idempotent, grants, no break of 107 / P1 | Holds: every DDL is `IF NOT EXISTS` / `OR REPLACE` / `DROP … IF EXISTS`. The only new function is the trigger function: SECURITY DEFINER, `search_path = public, pg_temp`, EXECUTE revoked from PUBLIC/anon/authenticated, granted to service_role. 107's `reverse_stamp` leaves completed cards and their rewards alone (107:129,158). No 108 on origin/develop or origin/main (both end at 103) |
| 9 | Restaurant filter not reachable from the route | Holds: the route calls `reconcileStampRewards(stampRewardDeps())` with no request data. `reconcile-stamp-rewards.ts:46` builds `{ completedBefore, limit }` itself; `restaurantIds` is only set by the DB test |

R1 interleavings checked:
- **Immediate vs reconcile:** the grace period keeps them apart in the normal case. If both run, the loser's insert blocks on the unique index until the winner commits, then gets 23505 on `uq_coupons_stamp_card`, which maps to `already_issued`.
- **Two concurrent reconcile runs:** same mechanism. The DB test `two concurrent first issues` exercises this through PostgREST: `[already_issued, issued]`, 1 coupon, 1 event.
- **A card already marked, or a backfilled card with no coupon:** the trigger raises 23505 with `stamp_card_reward: … already issued`, which the regex in `isStampCardRewardConflict` classifies as a conflict. The code-collision retry in `mintRewardCoupon` rethrows a card conflict instead of retrying it.
- **Client timeout after the server commits:** the coupon and the marker commit together, so the reconcile sees the card as issued (only the event is lost, as the dev noted).

## 🔴 Critical (Must Fix)

### C1. A transient reward read error permanently marks the card failed: the reward is never issued
- **Where:** `src/application/issue-stamp-card-reward.ts:33-37` together with `src/infrastructure/supabase/repositories/reward-repository.ts:77-81`.
- **Problem:** `getRewardById` returns `null` on any error (`if (error || !data) return null`): a statement timeout, a 5xx from PostgREST or a fetch failure as well as "no row". `issueStampCardReward` treats `null` as "reward no longer exists" and calls `markStampCardRewardFailed`. The pending scan excludes `reward_failed_at` cards, and the trigger refuses them, so the card is never retried.
- **Failure scenario:**
  - Immediate path: during a short database brownout, a staff scan or POS bill completes a card. `getStampCardById` succeeds, then the rewards SELECT times out. The card is marked failed, `completeCard` throws "reward not found", and the member never gets the coupon. Before this PR the same blip also lost the coupon, but this PR's reconcile was meant to repair it, and now it is excluded.
  - Reconcile path: a card left pending by an earlier blip hits a second blip on the reward read and is closed for good.
  - Breaks AC-1 for this failure class. R5 is applied to cards whose reward exists.
- **How to show it fails:** in `issue-stamp-card-reward.test.ts`, drive the real `getRewardById` with a Supabase client stub whose `rewards` select resolves `{ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }`. Expected: an error thrown and no mark. Actual: `markStampCardRewardFailed` called and `{ status: 'reward_missing' }` returned. A PostgREST-level variant: `vi.spyOn` the supabase client for one `rewards` call to return an error, run `reconcile()`, then a second `reconcile()`. The card stays `false::true` with 0 coupons.
- **Fix (small):** give the issue path a reward lookup that separates "absent" from "error". For example, add `findRewardById` with `.maybeSingle()` that throws on `error` and returns `null` only when `data` is null (or check `error.code === 'PGRST116'`). Use it in `issueStampCardReward` so only a real absence, or a reward of another restaurant, marks the card failed, and any other error propagates (the reconcile counts it as `errored` and retries next run). Add the unit test above.

## 🟡 Important (Should Fix)

### I1. Deploy-window double mint: a card completed by the old code after 108 and before the restart gets a second coupon from the reconcile
- **Where:** `supabase/migrations/108_stamp_card_reward_issue.sql:36-38` (the backfill runs once, at migrate time), `deploy/README.md:365-371` (the manual pre-check).
- **Problem:** `deploy.sh` runs install deps → **migrate** → seed → **restart** (`deploy/README.md:37`). Between migrate and restart, the old code completes cards and mints coupons without `stamp_card_id`. The trigger does not fire (`WHEN (NEW.stamp_card_id IS NOT NULL)`), so those cards stay `reward_issued_at IS NULL`. Once the Forge job exists, the reconcile mints each of them a second coupon. AC-2 ("never more than one … enforced by the database, not by timing") does not hold for these cards.
- **Rating:** should-fix, not critical.
  - The window is seed + restart (seconds to about a minute).
  - In the release that ships 108, the old code is `main`'s, where only the staff-scan completion exists (origin/main migrations end at 103, so the EATS-004 POS path is not live).
  - A second coupon needs the Forge job to be created before the manual SQL runs, which the owner's ruling places at release time.
  - Impact: one extra reward coupon per affected card (money, small count).
  - The README step closes the gap only if a human runs it, in order, on prod.
- **Recommended fix (code, about 15 lines, closes it without the manual step):**
  - In `issueStampCardReward`, for `retry: true` only, before minting, look for a reward coupon the old code already minted for this card: `coupons` where `member_id = card.memberId AND restaurant_id = card.restaurantId AND type = 'reward' AND stamp_card_id IS NULL AND description = reward.name AND created_at >= card.completed_at AND created_at < card.completed_at + interval '10 minutes'` (the grace period bounds it).
  - If one is found, mark the card issued with a conditional update `SET reward_issued_at = now(), reward_coupon_id = <that id> WHERE id = card AND reward_issued_at IS NULL AND reward_failed_at IS NULL`, and return `already_issued` with no event.
  - Two reconciles racing on the same card both write the same marker, so it stays idempotent.
  - Residual false positive: the member redeems points for the same reward within 10 minutes of completing the card. The card is then marked issued from the points coupon, which is the same outcome the README's manual step gives a card whose old-code mint failed (OR-1).
  - An event-based variant (an old-code `reward_redeem` event with this `campaign_id`/`reward_id`, at or after `completed_at`, without `card_id`) also works, but misses a crash between the old mint and its event, so the coupon check is preferred.
  - The check can be removed one release later.
- **If the README step is kept instead (acceptable for POC):** make it a gate in the EATS-005 release checklist (kanban / release runbook), not only prose under the job row. Name the restart time source (the deploy log's supervisor restart line).

## 🟢 Minor (Optional)

### M1. Event before delivery: an `events` insert failure now suppresses the staff WhatsApp and the next-card open
- **Where:** `issue-stamp-card-reward.ts:41` with `complete-stamp-card.ts:51-55`.
- **Problem:** `createEvent` (the first line of `emitEvent`) can throw. Old order: mint → deliver → event → open. New order: mint → event → deliver → open. If the events insert fails after a successful mint, `issueStampCardReward` throws, so the staff completion sends no celebration and skips `openNextStampCard`. The coupon and marker are kept, so the reconcile treats the card as issued, and the reconcile tallies it as `errored` although it issued.
- **Show it:** mock `createEvent` to reject once on a staff completion. `sendTextMessage` gets 0 calls (1 before this PR).
- **Fix:** make `logIssue` best-effort (try/catch, `console.warn` with the card id) so `issued` is returned. The coupon and marker are the source of truth.

### M2. Starvation by permanently erroring cards (dev's noted case)
- **Where:** `reconcile-stamp-rewards.ts:46`, `stamp-card-repository.ts:94-106`.
- **Problem:** oldest-first with a global limit of 50 means 50 cards that throw on every run hold the batch for all tenants. I found no realistic deterministic cause:
  - rewards' `discount_type` is validated at the API to match the coupons CHECK (`src/app/api/dashboard/rewards/route.ts:10`);
  - after C1 is fixed, transient errors clear themselves.
- **Second source:** a card whose unique slot is taken by a coupon without the marker returns `already_issued` every run and never leaves the scan. That needs a coupon UPDATE that sets `stamp_card_id` (see M3).
- **Fix if wanted:** a `reward_attempts` counter, scanned `ORDER BY reward_attempts, completed_at`, or a failed mark after N errors. The reconcile could also mark the card issued when the index conflict fires on an unmarked card. Not needed for this release.

### M3. Tenant users can write `coupons.stamp_card_id` through the existing RLS policies
- **Where:** `supabase/migrations/011_multi_tenant_platform_admin.sql:112-118` (`coupons_insert` / `coupons_update` for `authenticated` on their restaurants), new column at `108:23-24`.
- **Problem:**
  - An authenticated restaurant user calling PostgREST directly can INSERT a coupon linked to one of their own completed, unissued cards. The trigger accepts it if the member matches and marks the card issued with an arbitrary coupon.
  - Or they can UPDATE a coupon's `stamp_card_id`; the trigger is insert-only, so this takes the card's unique slot and the card's reward is then never minted (M2's stuck card).
  - Cross-tenant use needs another tenant's card UUID before its mint, so this is self-harm within a tenant, not a cross-tenant hole.
- **Fix if wanted:** `REVOKE UPDATE (stamp_card_id), INSERT (stamp_card_id) ON coupons FROM authenticated`. Column privileges apply on top of RLS. Only the service role sets the link.

## ✅ Strengths
- The link lives on the coupon, and the marker is written in the same statement by the trigger. No "linked but unmarked" state exists, and an ambiguous client-side failure (server committed) is reconciled correctly.
- The trigger reuses SQLSTATE 23505 for an already-issued or failed card, so one classifier covers the index and the trigger. Wrong member, restaurant or status raises P0001 and propagates as a bug.
- The code-collision retry no longer retries a card conflict (`mint-and-deliver-reward.ts:77`).
- A retried coupon gets a full validity window from the retry time, with the reward's current till terms.
- The DB tests are real: concurrency goes through PostgREST, the listing query is the real one scoped to the test's restaurants, and messaging is the only fake. The AC-4 test counts every messaging export.
- The README row, the wrapper (mode 755, 240 s timeout under the 5-min tick) and the "six jobs" count match the six routes under `src/app/api/cron/`.

## Open Questions
- The brief's mode is `re-review`, but there was no prior review of PR #267. This is a full review, so a fix round should be dispatched as a re-review of these findings (round 1 of 2).
- I1: does the owner prefer the code check (no manual prod SQL) or the README gate? Both close the gap; the code check removes the human step.
- `files_allowed` lists only this file, so no `INDEX.md` / `active/reviews.md` line was written. The main thread can add it.

## Verdict: BLOCKED

C1 must be fixed: the reward lookup must separate "absent" from "error", with a test. I1 should be fixed by the code check, or else gated in the release checklist. M1–M3 are optional.

## Next Steps
1. dev: fix C1 (`findRewardById` with `maybeSingle` + throw on error) and add its test. Fix I1 with the retry-only adoption check plus a DB test (an old-style coupon without `stamp_card_id`, created after `completed_at`, then reconcile → 0 new coupons and the card is marked). Optionally M1 (best-effort event) and M3 (column REVOKE in 108).
2. verifier: re-review round 1 on C1 and I1 only, plus regressions those fixes cause.
