---
id: reviews/2026-12-04-eats365-p2-pos-terms-review
type: review
author: verifier
mode: re-review
created: 2026-12-04
status: superseded
supersedes: null
superseded_by: reviews/2026-12-04-eats365-p2-pos-terms-r2-rereview
related: [specs/2026-12-04-eats365-pos-terms-forms, threats/2026-12-04-eats365-pos-terms-forms, plans/2026-12-04-eats365-pos-terms-forms, artifacts/2026-12-04-eats365-p2-pos-terms-impl, artifacts/2026-12-04-eats365-p2-pos-terms-dev-handoff, kanban:EATS-003]
---

# Code Review: EATS-003 Eats365 till terms on the reward and coupon forms (PR #264)

## Summary

- Range `ae010f43..93180dfb` (2 commits, `460b2155` feat + `93180dfb` docs). It matches the PR #264 head on origin (`headRefOid` 93180dfb, base `feature/eats365-p2-dashboard-connect`), and the tree HEAD is the same commit.
- Mode `re-review` was dispatched, but no earlier review of this slice exists. Following the brief's objective, this is a full correctness and security review of the range against spec AC-1..AC-5 and threats R1..R3.
- **Result: no critical findings. 2 should-fix, 4 minor.**
  - Threats R1, R2 and R3 are all implemented and tested, and the tests pass on a local Supabase.
  - The more important should-fix is not in the till-terms code. The PR adds the coupon row's **Edit** action, which makes the coupon form's old edit mode reachable for the first time. That form re-sends the expiry as a bare date, so every save shortens the coupon's expiry to 00:00 UTC of the shown day.
- Checked independently in this review:
  - Touched unit tests: 5 files, 61 passed.
  - The three DB tests, run under `resource-lock supabase-whatsapp-crm` against local Supabase (db :55622): 3 files, 37 passed, 0 skipped.
  - Migration 106: applied twice inside a rolled-back transaction, with no errors. The `rewards` CHECKs on the local DB match 105 byte for byte (apart from the names).
  - i18n: `posTerms` has 36 keys in both en and zh-HK, with none missing either way. Every key the components use exists, and `common.edit` is present.

### Brief focus items

| # | Focus | Result | Evidence |
|---|---|---|---|
| 1 | Write paths filter by `restaurant_id` in the query; 0 rows → 404 | PASS | `reward-repository.ts` `updateRewardForRestaurant` (`.eq('id').eq('restaurant_id')…maybeSingle()` → null) → `rewards/route.ts` PUT 404. `coupon-repository.ts` `updateCouponForRestaurant`, same shape → `update-coupon.ts` `reason:'not_found'` → `coupons/[id]/route.ts` PATCH 404. Reward POST and coupon POST take `restaurantId` from `getTenantContext()`. DB tests: A PUT/PATCH of B's row → 404, B's row byte-identical. |
| 2 | Server validation uses `CouponPosTermsWrite` / `PosOfferList` / `PosConditionList`, strict | PASS (see 🟡 2, 🟢 2) | `pos-terms.ts:64` is now `z.strictObject`; offers and conditions were already `strictObject` discriminated unions. `parsePosTermsInput` is called before any write in all four handlers. DB tests cover 7 invalid inputs × POST/PUT/PATCH → 400 with the row unchanged. |
| 3 | Mint copies the stored terms exactly on the points and stamp paths; a reward without terms mints as before | PASS | `mint-and-deliver-reward.ts` `buildCouponParams` spreads `posTerms` only when it is present. `redeem-reward.ts` and `complete-stamp-card.ts` both load the reward with `getRewardById` → `select('*')` → `mapRowToReward` → `posTermsOfRow`. With no pos columns set, `posTerms` is undefined and the insert is unchanged (unit test "a reward without terms mints a coupon without them"). The DB test covers the points path and the stamp path through to `/member/query`. |
| 4 | Migration 106 mirrors 105's CHECKs, is idempotent, and changes nothing else | PASS | 3 `ADD COLUMN IF NOT EXISTS` plus 3 `DROP IF EXISTS`/`ADD` CHECKs, all on `rewards` and nothing else. Double apply in a transaction: OK. Local `pg_constraint` defs are identical to 105's. |
| 5 | `/member/query` output with and without terms | PASS | `coupon-offer.ts`/`query-member.ts` are unchanged by this PR. With no terms, the offer list is derived from the coupon's own discount, as before. With a code: `discount_code`, `is_referring_store_defined_discount: true`, `offer_list: []`. With an item offer: the stored `offer_list` replaces the derived one, and `condition_list` is passed through. DB tests assert all three. |
| 6 | No regression in existing reward/coupon create and edit for restaurants without Eats365 | PASS for the till-terms code; see 🟡 1 for the newly reachable coupon edit | Without the integration, `till = null` and no `posTerms` key is sent, so the server leaves the columns alone. The reward PUT keeps today's fields. The coupon PATCH drops the `findCouponById` pre-read and returns 404 instead of 400 for a missing row. |
| 7 | UI section hidden without an eats365 integration; i18n in zh-HK and en | PASS | `{hasEats365 && <PosTermsFields …/>}` in both forms. `useHasEats365Integration` defaults to false and a failed read leaves it false, so a save made before the list loads sends no `posTerms` (no accidental wipe). The 36 keys match between the two locales. |

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

### 1. The new coupon Edit action makes every edit save truncate the coupon's expiry to midnight UTC

- **Where:**
  - `src/components/dashboard/coupon-table.tsx:125-126`: the new Edit entry point.
  - `src/components/dashboard/coupon-form-dialog.tsx:61`: `expiresAt: coupon.expiresAt?.slice(0, 10)`.
  - `coupon-form-dialog.tsx:168`: `expiresAt: form.expiresAt || null`, sent on every PATCH.
  - `src/application/update-coupon.ts` passes the value straight to `expires_at`.
- **Problem:**
  - Before this PR the coupons page never set `editCoupon` to a coupon (base `ae010f43` `coupons/page.tsx`: only `handleCreate` → `setEditCoupon(null)`), so the edit mode was dead code. This PR wires it up.
  - The form loads the expiry as a date string and sends it back on every save, whether or not the admin touched the date. PostgREST then casts `'YYYY-MM-DD'` to `timestamptz` at 00:00 in the DB timezone (local DB: `TimeZone=UTC`; `'2026-12-31'::timestamptz` → `2026-12-31 00:00:00+00`).
- **Risk:**
  - Coupons a member already holds lose up to 24 h of validity whenever an admin edits them, including to add till terms, which is AC-3's own flow.
  - Example: a points-minted coupon expires `now + 30 d`, say `2027-01-03T08:09Z`. After an edit it is `2027-01-03T00:00Z`, which is 08:00 HKT. `eats365_member_coupons` (`expires_at >= now()`) stops offering it at the till that morning instead of that afternoon.
  - Another example: a coupon expiring `2026-12-31T16:00Z` (midnight HKT) is shown as 2026-12-31 and saved as 16 h earlier.
- **How to show it fails:** create a coupon with `expires_at = '2026-12-31T15:59:59Z'`. Open it with the row's Edit button, choose "Item offer → free item, ICE01" and save. `SELECT expires_at` now returns `2026-12-31 00:00:00+00`.
  - DB-test form: PATCH `{ expiresAt: '2026-12-31', posTerms: … }` and assert that `expires_at` is unchanged when the date was not edited. Today that assertion fails.
- **Fix:** pick one.
  - Send `expiresAt` only when the date field differs from its loaded value.
  - Or keep the time when the date part is unchanged: send the original ISO value back.
  - A related fix in the same place: the edit dialog shows `type` and `code` as editable (`:131`, `:164`), but PATCH ignores both, so a changed code "saves" with no effect. Make them read-only in edit mode (see 🟢 4).

### 2. `posDiscountCode` has no length or format cap (threat R2 "size caps")

- **Where:** `src/application/eats365-crm/pos-terms.ts:65`: `posDiscountCode: z.string().nullable()`.
- **Problem:**
  - R2 caps the offer list (10), the conditions (10) and the product codes (100 × ≤64 chars). The one free-text field that the till receives verbatim (`discount_code` in `/member/query`) is unbounded.
  - This slice is the first to let a browser user write it; before, only the setup script did. App Router route handlers apply no body-size limit by default.
- **Risk:** a signed-in user of a restaurant can store a multi-megabyte or control-character "code" on a reward. Every coupon minted from that reward copies it, and every `/member/query` for those members returns it to the Eats365 till.
  - The impact stays within the user's own restaurant, because R1 holds. Hence should-fix, not critical.
- **How to show it fails:** `PUT /api/dashboard/rewards {id, posTerms:{posDiscountCode:'A'.repeat(1_000_000), offers:null, conditions:null}}` returns 200 and the column holds 1 MB. Today there is no test that expects a 400.
- **Fix:** `z.string().trim().min(1).max(64)` (or the limit in docs.eats365pos.net api.yaml for `discount_code`; not checked here, the spec was not available offline), optionally restricted to printable characters. Add one AC-4 row to both `INVALID` tables. The form check `codeRequired` stays as it is.

## 🟢 Minor (Optional)

1. **No "Saved" toast** (`src/app/dashboard/rewards/page.tsx:155`, `coupon-form-dialog.tsx` save path).
   - The spec's UI feedback table says "Saved toast; the list row shows a small tag". On save the sheet closes and the list refetches, so the tag is the only success signal.
   - This deviation is not recorded in the impl note. Either add the toast or record it.
2. **% off accepts 0 < x < 1 at the API** (`pos-terms.ts:12` `percentage = gt(0).max(100)`).
   - Spec AC-4 says "% outside 1–100" is refused. The form enforces it; the server, using the existing schema as AC-4 also requires, accepts 0.5.
   - The deviation is recorded in the impl note. One consequence: a stored 0.5 % (setup script) opens in "Item offer" mode and cannot be re-saved until the admin changes the value. The spec owner should rule on whether this is acceptable.
3. **Malformed `id` gives 500, not 404.** The reward PUT and coupon PATCH return 500 instead of 404 for an `id` that is not a UUID (PostgREST 22P02 → thrown → `handleError`).
   - No data risk. A `z.string().uuid()` check on `id` would make the not-found answer uniform.
4. **Edit dialog fields that do nothing.** In edit mode `type` and `code` are editable but ignored by PATCH (`coupon-form-dialog.tsx:131,164`). This is old code made reachable by the new Edit action; see 🟡 1.

## ✅ Strengths

- **R1 is done the right way:** the lookup is scoped by tenant in the query itself (`.eq('restaurant_id')` + `maybeSingle()` → null → 404), not by comparing ownership after an unscoped fetch. The DB tests prove that the other restaurant's row stays byte-identical.
- **Whole-object replacement:** `posTermsColumns` always writes all three columns, so a switch from code to offer can never trip the code-or-offer CHECK with a partial update. `undefined` means unchanged and `null` means clear, applied the same way in all four handlers.
- **Data-safe "kept" mode:** terms the form cannot show (setup-script certification coupons) are never wiped by an unrelated edit.
- **Fails closed:** the integration flag defaults to hidden, so a slow integrations read cannot send an empty till-terms object.
- **Pure form model:** the form logic (`domain/eats365/pos-terms-form.ts`) is pure and unit-tested. Server and form share one schema source, and the mint path takes no client input (R3).
- **Real-stack evidence:** the tests run real PostgREST against migrations, not fakes, which avoids the INT-001 fakes-hid-schema problem.

## Open Questions

- **Known scoping gaps (noted, out of scope).**
  - `src/app/api/dashboard/coupons/[id]/toggle/route.ts:11,17` still reads and updates a coupon by id without the restaurant filter. This review only notes it; per the brief, the separate `fix/scope-reward-coupon-by-restaurant` branch covers reward DELETE (`rewards/route.ts:106`, `updateReward` unscoped) and the coupon detail GET, and the toggle should be added to that branch's list.
  - Old code, not changed by this PR: coupon POST accepts a `memberId` without checking that the member belongs to the caller's restaurant. The dashboard form never sends one, and the Eats365 RPCs filter by restaurant, so the till is not affected. The owner may want to add it to the same fix branch.
- **Deploy order.** The code needs migration 106 before any reward write that carries `posTerms` (otherwise PostgREST returns an unknown-column error → 500). Reads and mints without terms stay safe, because `select('*')` without the columns maps to "no terms". Applying 106 to DEV/PROD is not verified (dev's `unverified`).
- **Eats365 `discount_code` limit.** The maximum length and character set are not confirmed (looked in: the repo only; api.yaml was not fetched). This affects the cap chosen for 🟡 2.

## Verdict: CONDITIONAL

Brief vocabulary: **CHANGES_REQUESTED**. No critical findings. Acceptance waits on 🟡 1 (expiry kept on edit) and 🟡 2 (code cap). I re-review each of them; both are small, contained changes. The 🟢 items can be deferred.

## Next Steps

1. One cold `dev` round on this branch:
   - 🟡 1: send `expiresAt` only when the date changed, plus a DB test asserting that an edit without a date change keeps `expires_at`. Make `code`/`type` read-only in edit mode.
   - 🟡 2: cap `posDiscountCode`, plus one `INVALID` row in each DB test.
   - Optionally 🟢 1 and 🟢 3.
2. Then a `verifier` re-review of `reviews/2026-12-04-eats365-p2-pos-terms-review` (r2) on 🟡 1 and 🟡 2 only.
3. Main thread: add the coupon toggle route to the `fix/scope-reward-coupon-by-restaurant` scope.
