# 2026-12-10 — Eats365 till shows a reward coupon as "10% off" instead of the reward's name (EATS-007)

## Problem
When the Eats365 till looked a member up (`POST /member/query`), a reward
coupon (for example a stamp-card "Free coffee") was listed under its derived
discount name, such as `10% off`. Staff and diners read it as a discount, not
as the free item the member earned. Owner decision 3, 2026-12-10.

## Root cause
`toEats365Coupon` builds `name.default` with `couponName` in
`src/domain/eats365/coupon-offer.ts`: the coupon's `title`, else a
store-code / discount / code fallback. Reward coupons are minted by
`mintRewardCoupon` (`src/application/mint-and-deliver-reward.ts`,
`buildCouponParams`) with no title and the reward's name in `description`.
`couponName` never read `description`, so every reward coupon fell through to
the discount fallback.

## Fix
`couponName` now reads, in order:
1. `title` (non-blank);
2. for a coupon of type `reward` only, its non-blank `description` (the reward name);
3. the existing fallbacks, unchanged: `Store discount <code>`, `N% off`, `$N off`, `Coupon <code>`.

The fix is at read time, so reward coupons already minted (title null) show
the right name too. No migration, and minting is unchanged. Non-reward coupons
keep today's name: their `description` is ignored.

Tests: `src/domain/eats365/__tests__/coupon-offer.test.ts` (EATS-007 block,
five cases) and one route case in
`src/app/api/integrations/eats365/__tests__/member-query.test.ts`. Both failed
on the old mapper.

## Prevention
- A mapper that names something for another system should be checked against
  every way the record is created. Here the reward mint path stores its name
  in a different field from the campaign path, and the mapper read only one.
- When a new coupon type or mint path is added, add a `couponName` case for it
  in `coupon-offer.test.ts`.
