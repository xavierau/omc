---
id: reviews/2026-12-04-sec-reward-coupon-scope-review
type: review
author: verifier
mode: re-review
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [artifacts/2026-12-04-sec-reward-coupon-scope-dev-handoff, threats/2026-12-04-eats365-pos-terms-forms, kanban:SEC-006, kanban:SEC-003, github:#263]
---
# Code Review: SEC-006, reward and coupon dashboard routes scoped by restaurant (PR #263)

## Summary

Range `966ae089..8f53e20f` (code in `1154e7ff`, docs in `b7df08e3` and `8f53e20f`). It equals the PR #263 head on origin (`gh pr view 263` headRefOid `8f53e20f…`, base `develop`, OPEN). This is the first review of this PR: the brief's mode is `re-review`, but no earlier review exists, so `supersedes: null`.

All four handlers now pass the caller's restaurant id into the query itself. Another restaurant's id answers 404 and nothing is written. Every caller of a changed signature compiles and passes the session's restaurant. Behaviour and response shapes for the caller's own rows are unchanged. The in-memory fake matches PostgREST on the paths these tests use, and a check against real PostgREST on local Supabase confirms the same filter semantics (below).

No blocking findings. The open items are the remaining same-pattern handlers (tracked under SEC-003, outside this PR's ruled scope) and minor notes.

### Focus checks

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Every id-based query in the four handlers carries the caller's `restaurant_id`, and 0 rows gives 404 with no write | PASS | `rewards/route.ts:86,98-99` (PUT) and `:108,113-114` (DELETE) → `reward-repository.ts:121` `.eq('id').eq('restaurant_id')`, then `maybeSingle()` returns null and the route returns 404. `coupons/[id]/route.ts:10-12` (GET) → `get-coupon-detail.ts` → `coupon-repository.ts:65`. `coupons/[id]/route.ts:27-43` (PATCH) → `update-coupon.ts:24` scoped find, `:36` scoped update (`coupon-repository.ts:218-230`), with `not_found` mapped to 404. `getRedemptionCount(id)` runs only after the scoped lookup succeeds. The PATCH body is mapped field by field, so a `restaurantId` in the body never reaches the update, and `toCouponUpdate` whitelists columns. |
| 2 | Every caller of a changed signature still compiles and passes the right restaurant (whole `src`) | PASS | `rtk proxy grep -rnE` over `src` and `scripts`. `updateReward` has one caller, `rewards/route.ts:98,113`, and both pass `getTenantContext().restaurantId`. `getCouponDetailUseCase` has one caller (`coupons/[id]/route.ts:12`) and `updateCouponUseCase` has one (`:31`). `findCouponByIdForRestaurant` and `updateCouponForRestaurant` are used only by the two use cases. The unscoped `findCouponById` and `updateCoupon` now have one caller, `coupons/[id]/toggle/route.ts:11,17`. The only test callers are the two updated use-case tests. The dev's `tsc --noEmit` passed (handoff AC-2); I did not re-run it (heavy step, brief limits me to touched tests). |
| 3 | Own-restaurant behaviour and response shapes unchanged | PASS | PUT still returns the mapped `Reward`, DELETE still returns `{success:true}`, coupon GET still returns `result.data`, PATCH still returns the `Coupon`, and error bodies are still `{error}`. Status changes apply only to ids outside the caller's restaurant, or ids that don't exist: reward PUT/DELETE went from 500 (thrown `.single()` error) to 404, and coupon PATCH went from 400 to 404. The frontend callers (`app/dashboard/rewards/page.tsx:143`, `coupon-form-dialog.tsx:73`) branch only on `res.ok`, so nothing depends on the old codes. |
| 4 | The in-memory fake applies filters the way PostgREST does | PASS | `__tests__/in-memory-supabase.ts`: `.eq` is a strict per-column equality and every filter is ANDed. The update patch is applied only to matched rows. `maybeSingle` returns `null`/no error on 0 rows and an error on more than 1. That matches the installed `@supabase/postgrest-js` 2.105.3 (`dist/index.cjs:359-370`): `maybeSingle` asks for a plain array and reduces it on the client, so on PostgREST too a >1-row update is applied before the client reports the error. Real PostgREST check (local Supabase stack `whatsapp-crm-w4`, run under `resource-lock.py supabase-whatsapp-crm`, writing the row's current value so nothing changed): `update().eq('id', X).eq('restaurant_id', <other tenant>).select('*').maybeSingle()` → `{data:null, error:null, status:200}`, row byte-equal before and after; the same chain with the owning tenant returns the row; the scoped `select…maybeSingle()` for the other tenant → `null`. Script: `/private/tmp/claude-501/-Users-xavierau-Code-js-whatsapp-crm/87c2eec4-f462-4ae0-86b2-f892dc7a7079/scratchpad/scope-check.cjs`. The local `rewards` table had 0 rows, so the run used `coupons`. The reward chain is identical. |
| 5 | Other same-pattern handlers: is the dev's list complete? | Complete for the discarded-context pattern, plus one more (coupon POST `memberId`) | See the next section |

Tests: the 4 touched files pass, 16/16 (`npx vitest run` on the two route tests and the two use-case tests). I did not re-run them RED at base. The reasoning: at base, the fake matches on `id` alone, so the cross-tenant cases would return 200.

### Remaining same-pattern handlers (complete list after this PR)

Swept all 88 `src/app/api/dashboard/**/route.ts` files plus their helpers (`bookings/staff-access.ts`, `campaigns/book-now-guard.ts`, `decision-response`, `deposit-response`), with three searches:

- (a) `await getTenantContext()` / `requireTenantAdmin()` whose result is discarded;
- (b) files where the tenant context is assigned but `restaurantId` is referenced fewer times than the context is obtained;
- (c) `await fn(…id…)` calls without `restaurantId`, plus body/query inputs named `*Id`/`*Ids`.

Each hit was then read by hand. Downstream repositories were traced only where noted.

| # | Handler | Shape | Kind |
|---|---|---|---|
| 1 | `coupons/[id]/toggle/route.ts:9-17` PATCH | discarded context; `findCouponById(id)` + `updateCoupon(id, {isActive})` filter on `id` only | write (coupon `is_active`) |
| 2 | `coupons/[id]/redemptions/route.ts:10-15` GET | discarded context; `getRedemptionsForCoupon({couponId})` filters on `coupon_id` only and joins `members(name)` (`coupon-redemption-repository.ts:72`) | read (redemptions + member names) |
| 3 | `receipts/flagged/route.ts:23-35` PATCH | discarded context; `updateReceipt(receiptId, {status})` (`receipt-repository.ts:43`) filters on id only | write (receipt status) |
| 4 | `coupons/route.ts:44-55` POST → `create-coupon.ts:40,48` | context used for `restaurantId`, but `body.memberId` goes into the insert without checking that the member belongs to the restaurant. `coupons.member_id` is a plain FK to `members(id)` (`001_create_tables.sql`), so the database accepts any member. | write (coupon row linked to a member outside the restaurant) |

All three items the dev listed are confirmed. Item 4 is the coupon POST case the brief asked about. It is not in the dev's list.

Swept and clear (restaurant id passed into the scoped call):

- `bookings/[id]/*` (all 12, through `staffContext`/`handleBookingDecision`/`handleDepositMove`), `campaigns/[id]` GET, `/execute`, `/rerun`, `members/[id]` and its `tags` routes, `pos-integrations/[id]/*` (all 8), `tags/[tagId]`, `wa-templates/[id]`, `agent/conversations/[threadKey]`;
- `campaigns/stamps` (POST checks `rewardExistsForRestaurant`, PATCH passes `restaurantId`), `members/bulk-tags`, `members?id=`, `scan/stamp/by-member`, `scan/stamp/reverse`, `campaigns` POST, `campaigns/audience-count` (tags asserted per tenant; members via `setCampaignMembers(…, restaurantId)`), `wa-templates/resubmit` and `resolve-waba` (ids come from tenant-scoped lists), and every `settings/*` route.

Adjacent pattern, not the same bug (guarded, but fetches first and compares afterwards, so the two cases answer differently):

- `campaigns/[id]/route.ts:90-95` PATCH: unscoped `getCampaignById` then 403 vs 404;
- `merchant-redeem-coupon.ts:20,41` (`scan/redeem`): unscoped `findCouponByCode` then `wrong_restaurant`.

No write crosses tenants in either. They are listed for SEC-003 completeness only.

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

Outside this PR's ruled scope (threat model OR-1 ruling: "covering all four handlers"). Track under SEC-003. They do not block this merge.

1. **`coupons/[id]/toggle/route.ts:9-17`**: an unscoped find and update on a coupon write path.
   - Problem: the handler discards the tenant context and toggles any coupon by id.
   - Risk: threat-model R1 says "coupon create/update are scoped by the caller's `restaurant_id`", and toggle is a coupon update that R1 does not yet cover.
   - Fix: use `findCouponByIdForRestaurant` + `updateCouponForRestaurant(id, restaurantId, {isActive})`, return 404 on null, then delete the unscoped `findCouponById`/`updateCoupon` (toggle is now their only caller).
   - How to show it fails: the same route test as `coupon-tenant-scope.route.test.ts` with a second restaurant's coupon; it answers 200 today.
2. **`coupons/[id]/redemptions/route.ts:10-15`**: an unscoped read that includes member names.
   - Fix: resolve the coupon with `findCouponByIdForRestaurant` first, and return 404 on null.
   - How to show it fails: a route test with a second restaurant's coupon id; it answers 200 with rows today.
3. **`receipts/flagged/route.ts:23-35`**: an unscoped receipt status write.
   - Fix: add `.eq('restaurant_id', restaurantId)` (a scoped variant of `updateReceipt`), and return 404 on 0 rows.
   - How to show it fails: a route test with a second restaurant's receipt; its status changes today.
4. **`coupons/route.ts:50` → `create-coupon.ts:40`**: `memberId` is not checked against the caller's restaurant.
   - Fix: reject (400/404) a `memberId` that is not a member of `restaurantId` before the insert (scoped member lookup).
   - How to show it fails: POST with another restaurant's member id; today it answers 201 with the coupon linked to that member.

## 🟢 Minor (Optional)

1. **`reward-repository.ts:124`**: a malformed (non-UUID) `id` still answers 500 on reward PUT/DELETE. PostgREST returns `22P02` (confirmed on local Supabase: `status 400, code 22P02` on the same chain), and the repository throws. The coupon GET/PATCH path answers 404 for the same input, because `findCouponByIdForRestaurant` maps any error to null. This 500 existed at base too, so it is not a regression. The only effect is that the two resources behave differently. Fix if you want consistency: validate the id as a UUID in the route (400 or 404).
2. **`__tests__/in-memory-supabase.ts`**: the fake models filters and patching but not column-type errors (`22P02`), and it supports no other operators (`in`, `order`, `limit`). The malformed-id paths are therefore untested. Reusing the fake for a handler that calls another operator fails with a TypeError, so the failure is loud, not silent. No change needed for this PR.
3. **`coupon-repository.ts:48,204`**: the unscoped `findCouponById`/`updateCoupon` are still exported. The comment and handoff say they stay for toggle. Remove them together with Important #1 so this kind of handler can't call them again.

## ✅ Strengths

- The scope is part of the query (`.eq('restaurant_id')`), not compared after the fetch, so a foreign id gets the same response as one that doesn't exist (404). There is no existence oracle.
- `restaurantId` was removed from `updateReward`'s accepted changes, which closes the "move a reward between restaurants" variant at the type level.
- `UpdateCouponResult.reason` keeps not-found apart from invalid input without changing the error body.
- The route tests drive the real handler, use case and repository, and assert on the foreign row's final state (`toEqual(before)`, `is_active` still true) instead of on mock calls.
- The fake's semantics match the installed postgrest-js `maybeSingle` (client-side reduce) on the paths it is used for.

## Open Questions

- The brief names `mode: re-review`, but there was no earlier verifier review of PR #263, so I treated this as a first review.
- `files_allowed` lists only this review, so `INDEX.md` was not updated (the dev's handoff notes the same constraint). The main thread should add the INDEX line when it commits this file.
- The journal, kanban note and handoff in this public repo describe the gap in neutral terms. I made no change to them (read-only).

## Verdict: APPROVED

No open 🔴. The four ruled handlers are scoped correctly and the real PostgREST check confirms it. The 🟡 items are separate handlers outside this PR's ruled scope; they belong in the SEC-003 follow-up and are not conditions on this merge.

## Next Steps

- Main thread: owner's call on merging PR #263 into develop.
- Open a SEC-003 work item for Important #1–#4 (toggle, redemptions, flagged receipts, coupon POST `memberId`). Same test shape: a second restaurant's row, with assertions on its final state.
