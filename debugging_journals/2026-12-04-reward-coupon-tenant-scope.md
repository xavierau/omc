# 2026-12-04 — Reward and coupon dashboard routes not scoped by restaurant (SEC-006)

## Problem
Four dashboard handlers looked rows up by id without checking which
restaurant they belong to:
- `PUT /api/dashboard/rewards` and `DELETE /api/dashboard/rewards`
  (`updateReward(id, …)`);
- `GET /api/dashboard/coupons/[id]` (`getCouponDetailUseCase(id)` →
  `findCouponById(id)`);
- `PATCH /api/dashboard/coupons/[id]` (`updateCouponUseCase({ id, … })` →
  `findCouponById` + `updateCoupon`).

Given an id from another restaurant, these read or changed that row.

## Root cause
Each handler called `await getTenantContext()` and discarded the result, so
the restaurant id never reached the repository. The repository queries
filtered by `id` only. `createServerSupabaseClient()` uses the service-role
key, so RLS does not apply and the application filter is the only guard.
Calling `getTenantContext()` checked who the user was, not which rows they
may touch. This is the same pattern as SEC-001 and SEC-004.

## Fix
The handlers now pass the restaurant id down, and the repository filters on
it in the query itself:
- `updateReward(id, restaurantId, changes)` adds
  `.eq('restaurant_id', restaurantId)` and returns `null` when no row matches.
  `restaurantId` is no longer an accepted change, so a scoped update cannot
  move a reward to another restaurant;
- `findCouponByIdForRestaurant(id, restaurantId)` and
  `updateCouponForRestaurant(id, restaurantId, changes)` are new, and the two
  coupon use cases use them. The unscoped `findCouponById` and `updateCoupon`
  stay for their remaining callers;
- no match → 404 (`Reward not found` / `Coupon not found.`). PATCH on a coupon
  now tells "not found" (404) apart from invalid input (400) through
  `UpdateCouponResult.reason`. Response bodies are otherwise unchanged.

Tests: `rewards/__tests__/rewards-tenant-scope.route.test.ts` and
`coupons/[id]/__tests__/coupon-tenant-scope.route.test.ts` drive the real
handlers, use cases and repositories against an in-memory Supabase fake that
applies every `.eq` filter. Another restaurant's id gets 404 and its row stays
byte-equal; the caller's own rows behave as before. All four cross-restaurant
cases failed before the fix (200 instead of 404).

## Prevention
- Scope the lookup, don't compare after the fetch: a dashboard handler takes
  `restaurantId` from `getTenantContext()` and every id-based repository
  call receives it.
- `await getTenantContext()` with the result discarded, followed by an
  id-based lookup, is the signature of this bug. Three more handlers match it
  and are tracked under SEC-003, not changed here:
  `coupons/[id]/toggle` PATCH, `coupons/[id]/redemptions` GET,
  `receipts/flagged` PATCH.
- Route tests for id-based handlers include a second restaurant's row and
  assert it is unchanged, not only that a mock was called.
