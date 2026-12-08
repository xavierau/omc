---
id: reviews/2026-12-07-stamp-reward-retry-r2-rereview
type: review
author: verifier
mode: re-review
created: 2026-12-07
status: active
supersedes: reviews/2026-12-07-stamp-reward-retry-review
superseded_by: null
related: [reviews/2026-12-07-stamp-reward-retry-review, artifacts/2026-12-07-stamp-reward-retry-r2-dev-handoff, specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, kanban:EATS-005]
---

# Code Review: EATS-005 stamp card reward retry, r2 re-review (PR #267, round 1 of 2)

## Summary

Range `f9dc16f4..e7542121`. I checked origin `refs/heads/feature/eats365-stamp-reward-retry` with `git ls-remote`: it is `e7542121`, so the escalation condition is not met. The code change is commit `ceafe029`. The other two commits hold records only.

Scope is the round-1 findings C1, I1, M1 and M3, plus regressions those fixes cause. M2 is out of scope (main ruling 2026-12-07).

All four findings are closed. I found no regression. Two new minor findings concern the I1 adoption heuristic and the M3 grant model. Neither blocks the merge.

What I ran:
- **Unit tests:** `issue-stamp-card-reward.test.ts`, `issue-stamp-card-reward.reward-read.test.ts` and `complete-stamp-card.test.ts`. 3 files, 25 tests, all passed.
- **DB tests:** `stamp-reward-retry.db.test.ts` and `stamp-reward-retry.postgrest.db.test.ts` against local Supabase 127.0.0.1:55622, under `resource-lock.py supabase-whatsapp-crm`. 23 tests passed, none skipped (15 in round 1, 8 added).
- **Grant probes:** two psql probes inside transactions that were rolled back (results under M3).

I did not touch integration 5db591fd… or member cf793669…. I did not stop the :3130 app or the tunnel.

## Prior findings

| id | Round-1 finding | Status | Evidence at HEAD |
|---|---|---|---|
| C1 | A reward read error marks the card failed for good | **Closed** | See C1 below |
| I1 | Deploy-window double mint (a card the old code completed between migrate and restart) | **Closed** (main ruling: closed in code) | See I1 below; two new minor residuals N1 and N2 |
| M1 | An event write failure suppresses the staff WhatsApp and the opening of the next card | **Closed** | See M1 below |
| M3 | Tenant users can write `coupons.stamp_card_id` | **Closed** (this departs from the literal fix; the departure is correct) | See M3 below; side effect rated N3 |

### C1: absent vs error (closed)

- **The new lookup separates "absent" from "error".**
  - `reward-repository.ts:88-95`: `findRewardById` uses `.maybeSingle()`, throws on any `error`, and returns `null` only when `data` is null.
  - supabase-js reports a fetch failure as `{ error }` and does not reject, so network failures also land in the throw branch.
  - `id` is the primary key, so the more-than-one-row error of `maybeSingle` cannot happen.
- **Only a real absence marks the card failed.**
  - `issue-stamp-card-reward.ts:37-41`: only `null`, or a reward of another restaurant, calls `markStampCardRewardFailed`.
  - A thrown error propagates. The reconcile's `issueOne` counts it as `errored`, and the card stays in the pending scan.
- **Other callers of `getRewardById` are unchanged.**
  - `getRewardById` (`reward-repository.ts:73-81`) is untouched.
  - Its only production caller is `redeem-reward.ts:29`, also untouched. `test-utils/mocks.ts:64` is untouched too.
  - The only caller switched to the new lookup is `issue-stamp-card-reward.ts:37`.
- **Tests:**
  - Unit: `reward-read.test.ts` drives the real repository with a recording client (timeout → throws, no row → null, `maybeSingle` used). In `issueStampCardReward`, a timeout makes no mark and no mint, and a real absence still marks the card.
  - PostgREST: a one-shot fault on the `rewards` read. The first reconcile reports errored 1, failed 0, card `false::false`, 0 coupons. The second reconcile issues the coupon.
  - I re-ran both: green.

### I1: legacy coupon adoption (closed)

- **Matching.** `legacy-stamp-reward-coupon-repository.ts:15-31` filters on:
  - the card's restaurant and member (from the card row);
  - `type = 'reward'` and `stamp_card_id IS NULL`, so a coupon linked to any card is never adopted;
  - `description = reward.name`;
  - `created_at >= completed_at` and `created_at < completed_at + 10 min`;
  - oldest first, limit 1.
- **The filter matches the old code's coupon.**
  - On `origin/main`, the mint writes `type: 'reward'` and `description: params.reward.name` (`mint-and-deliver-reward.ts:76,83`).
  - `complete-stamp-card.ts` on main mints after `apply_stamp` has committed. `apply_stamp` sets `completed_at = now()` (050:231), and the coupon's `created_at` defaults to the database `now()` in a later transaction. Both timestamps come from the database clock, so the lower bound `created_at >= completed_at` always holds for the old code's coupon.
  - The window is measured per card from its own completion, so a slow build between migrate and restart does not shrink it.
- **Retry only, after the reward check, no event.**
  - `issue-stamp-card-reward.ts:42` runs the adoption only when `options.retry` is set, and only after the missing-reward branch.
  - It returns `already_issued` before `mintOnce` and `logIssue`.
  - Tests cover this: unit "the immediate path never looks", and PostgREST `rewardEvents(mid) === ''`.
- **The marker write is conditional and idempotent.**
  - `adoptStampCardRewardCoupon` (`:34-44`) updates only `WHERE id = card AND reward_issued_at IS NULL AND reward_failed_at IS NULL`.
  - Two concurrent reconciles both find the same (long-committed) coupon. One update wins and the other changes 0 rows without error. Both return `already_issued`, so the result is one coupon and one marker.
  - The adoption cannot race a mint for the same card: every reconcile runs the adoption first, and the immediate path never reaches an old-code card.
  - A second run finds the card marked, so it is out of the scan (PostgREST test: the second run mints 0).
- **A coupon linked to a different card is never adopted**, because of `stamp_card_id IS NULL`.
- **A points redemption outside the window is never adopted.** The it.each tests cover +11 min, -1 min and a different member: each is not adopted, and the card gets its own linked coupon.
- **Inside the window, a same-named points redemption can still be adopted.** This is the residual the round-1 review accepted. See N1 for its post-deploy reach.
- **README:** the manual SQL step is gone and replaced by the description of the code check (`deploy/README.md:365-370`).

### M1: best-effort event (closed)

- `logIssue` (`issue-stamp-card-reward.ts:61-67`) wraps `emitEvent` in try/catch and logs `console.warn` with the card id and `err.name`. It logs no PII, which matches the R3 logging rule.
- `issueStampCardReward` therefore returns `issued`. In `completeCard` (`complete-stamp-card.ts`), `deliver` and `openNextStampCard` then run as normal.
- PostgREST test: `createEvent` rejects once during the completing staff scan. The card ends `true:true:false`, `sendTextMessage` is called once, `sendImageMessage` once, and one `in_progress` card exists. Unit test: the result is `issued` and the warning contains `card=card-1`.
- `emitEvent` → `createEvent` throws before listener dispatch, so a swallowed failure also means no listener jobs for that event. That is the intended "the coupon and marker are the record" trade-off.

### M3: column privileges (closed; the departure is correct)

- **Why the literal fix was a no-op.** Round 1 proposed a column REVOKE. That does nothing, because Postgres does not narrow a table-wide grant with a column REVOKE, and `anon` and `authenticated` held table-wide `INSERT`/`UPDATE` (Supabase default). The dev's alternative is right.
  - `108:76-85` revokes table-level `INSERT, UPDATE` from `anon, authenticated`.
  - It then grants both on every `coupons` column except `stamp_card_id`. The column list is built from `information_schema.columns` at apply time.
- **The column list matches the table at 108.**
  - Local `coupons` has 23 columns, including `pos_discount_code` (104:19) and `pos_offer_list` / `pos_condition_list` (105:11-13). Excluding `stamp_card_id` leaves 22 columns, so 22 × 2 privileges × 2 roles = 88 column grants, and 88 are present.
  - The dev's test checks `unwritable=0` for every column except `stamp_card_id`.
  - 104 and 105 are the only migrations after 090 that add coupons columns, and both sort before 108.
- **Idempotent on a double apply.**
  - Probe: inside a transaction, I first restored the pre-108 grant (`GRANT INSERT, UPDATE ON coupons TO anon, authenticated`), then applied 108 twice.
  - After the first apply, the ACL is `anon=rdDxtm`, `authenticated=rdDxtm` and the `stamp_card_id` UPDATE privilege is false. After the second apply the ACL is identical and the column grants are still 88. A table-level REVOKE also clears the column grants of the same privilege, so a re-run rebuilds the same set.
  - The dev's AC-5 "applies twice" test and the r2 M3 test, which applies the file twice, pass.
- **Grantor.** The ACL grantor is `postgres` (`…/postgres`). `supabase db push --linked` (`deploy/README.md:113`) runs as `postgres`, the same non-superuser role as local, so the REVOKE is not a silent cross-grantor no-op on prod. Prod grants were not read (see Open Questions).
- **Every write path to coupons still works.**
  - Every `.from('coupons')` in `src/` uses `createServerSupabaseClient()`, which is the service role: `coupon-repository.ts`, `coupon-campaign-queries.ts`, `member-detail-repository.ts`, `get-dashboard-overview.ts` and the new legacy repository.
  - The user-session clients (`auth-client.ts`, `createBrowserSupabaseClient`) are used only by the auth guards, `/api/me/tenants`, the login pages and the broadcast channel. None of them touch `coupons`.
  - The SQL writers of `coupons` are the 004 use counters (`current_uses`), the 104/105 eats365 RPCs (EXECUTE `service_role` only) and the data migrations. None of them writes `stamp_card_id`, and every column they write is still granted.
  - `service_role` keeps its table-level `arwdDxtm`.
- **RLS is unaffected.** In the probe, the `pg_policies` digest for `coupons` was identical before and after the double apply (`50dd77ac…`), and `relrowsecurity` was still true.
- **Refusal proven:** an authenticated INSERT with `stamp_card_id`, and an UPDATE that sets it, both fail with "permission denied for table coupons" (the dev's psql tests, re-run green).
- **Side effect** (a later migration that adds a coupons column also needs its own grant): rated 🟢 minor, see N3.

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

None.

## 🟢 Minor (Optional)

### N1. After deploy, the adoption can take a same-named points coupon in place of the stamp reward of a card whose immediate mint failed
- **Where:** `src/application/adopt-legacy-stamp-reward-coupon.ts:19-31`, called from `issue-stamp-card-reward.ts:42` on every retry, until the code is removed.
- **Problem:** the check exists for the deploy window only, but it runs on every reconcile retry. A coupon from `redeem-reward.ts` is indistinguishable by type, description and the missing card link.
- **Failure scenario:**
  1. After the release, a member completes a card and the immediate mint fails (the reason the reconcile exists).
  2. Within 10 minutes, the same member redeems points for a reward with the same name.
  3. The reconcile adopts the points coupon and marks the card issued. The member paid points for one coupon and gets no stamp reward, which breaks AC-1 for that card.
- **How to show it:** in the PostgREST test, complete a card with `failNextMint()`, insert an unlinked `type='reward'` coupon named `Free coffee` at `completed_at + 1 min` (the `legacyCoupon` helper), then run `reconcile()`. Result: issued 0, and the card's coupon is the points coupon.
- **Rating:** the round-1 review accepted this residual, and the dev listed it under `unverified`. It needs two rare events to coincide, and the cost is one coupon. It is kept minor because removal is tracked only in code comments, the dev handoff and the kanban `status_note`.
- **Fix (pick one):**
  - Add a kanban follow-up item to delete `adopt-legacy-stamp-reward-coupon.ts`, its repository and the call at `issue-stamp-card-reward.ts:42` one release after 108 is on prod.
  - Or bound the adoption to cards completed before a fixed cutoff, for example a `STAMP_REWARD_ADOPT_BEFORE` env value set to the release time, so it becomes inert by itself.

### N2. A coupon already adopted by one card can be adopted again by another
- **Where:** `legacy-stamp-reward-coupon-repository.ts:15-31`. The filter does not exclude coupons that another card's `reward_coupon_id` already points to.
- **Failure scenario:**
  1. Inside the deploy window, two of one member's cards for the same reward name, X and Y, complete within 10 minutes, and X's old-code mint failed.
  2. X's window contains Y's coupon, so both X and Y adopt it. Two cards are marked issued with one coupon.
- **Rating:** X's reward was already lost under the old code (OR-1), so the member is no worse off than before this change. The dev listed this.
- **Fix if wanted:** add `NOT EXISTS (SELECT 1 FROM member_stamp_cards WHERE reward_coupon_id = coupons.id)`. PostgREST cannot express this inline, so it would take a two-step read. Not worth it for code that will be deleted.

### N3. Side effect of M3: a coupons column added later is not writable by `anon`/`authenticated` without its own grant
- **Where:** `supabase/migrations/108_stamp_card_reward_issue.sql:76-85`.
- **What happens:**
  - `ALTER DEFAULT PRIVILEGES` covers new tables, not new columns.
  - After 108, `anon` and `authenticated` hold no table-level INSERT/UPDATE on `coupons`. A later `ALTER TABLE coupons ADD COLUMN x` gives them no privilege on `x`.
  - Probe: I added `zz_probe` in a rolled-back transaction. `has_column_privilege('authenticated', …, 'zz_probe', 'INSERT')` returned false, and the same check for `service_role` returned true.
- **Impact today:** none. No app code writes `coupons` with a user-session client, and every RPC that writes it is `service_role`-only.
- **Future risk:**
  - Loud: a future user-session write to the new column fails with "permission denied for table coupons". It does not fail silently.
  - Silent reversal: a later blanket `GRANT ALL ON coupons TO authenticated` (or a Supabase "reset grants") quietly restores `stamp_card_id` write access, and no test would notice. The r2 M3 test re-applies 108 before it checks, so it re-grants and always reads `unwritable=0`.
- **Fix if wanted:**
  - Add one line to the 108 header (or to `supabase/migrations/README`, if one exists): "coupons uses column grants for anon/authenticated since 108; a new column needs `GRANT INSERT (col), UPDATE (col) … TO anon, authenticated` if a user session must write it".
  - Optionally add a DB test that reads the live grants without re-applying 108: `has_column_privilege('authenticated', 'public.coupons', 'stamp_card_id', 'UPDATE') = false`.

## ✅ Strengths
- C1 fixes the root cause where it lives (a lookup that cannot confuse "gone" with "unreachable"). It leaves the other caller's semantics alone instead of changing `getRewardById` under `redeem-reward.ts`.
- The I1 code removes a manual prod SQL step. It is isolated in two files plus one line, so deleting it later is mechanical. The DB tests cover every edge of the window: inside, after, before, and another member.
- The M3 departure is correct. The dev noticed that the literal REVOKE would be a no-op and built the grant list from the live catalogue, so it cannot drift from the 104/105 columns. The tests assert both the privileges and the actual refusal.
- The PostgREST tests inject faults at the supabase-js boundary (a one-shot `rewards` timeout, a one-shot `createEvent` rejection) and keep everything below unmocked.

## Open Questions
- Prod `coupons` grants were not read (dev `unverified`). The local ACL and the grantor `postgres` match the hosted Supabase defaults. If prod `anon` lacked table INSERT before 108, the DO block would grant column INSERT to `anon`. The `coupons_insert` / `coupons_update` policies apply to every role (`{public}`), but their check is `restaurant_id IN (SELECT user_restaurant_ids()) OR is_platform_admin()`. An anon session has no user, so no restaurant passes that check, and `anon` still could not write rows (unconfirmed for prod; looked in: local `pg_policies`). Reading `relacl` on prod before the release would settle it.
- `files_allowed` lists only this artifact. So I did not mark `reviews/2026-12-07-stamp-reward-retry-review` superseded, and I did not add the INDEX / `active/reviews.md` line. The main thread can do both.

## Verdict: APPROVED

C1, I1, M1 and M3 are closed, with evidence at HEAD and green tests re-run here. There are no open 🔴 or 🟡 findings. N1–N3 are optional. N1's removal of the adoption code is worth a kanban item.

## Next Steps
1. Main thread: mark the round-1 review superseded and add the INDEX line for this review.
2. Optional: add a kanban follow-up to remove the I1 adoption one release after 108 reaches prod (N1), and add the column-grant note to 108's header (N3).
3. At release: read prod `coupons` `relacl` before `supabase db push`, then create the Forge job after 108 is live (no manual SQL).
