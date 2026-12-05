---
id: reviews/2026-12-04-eats365-p2-pos-terms-r2-rereview
type: review
author: verifier
mode: re-review
created: 2026-12-04
status: active
supersedes: reviews/2026-12-04-eats365-p2-pos-terms-review
superseded_by: null
related: [reviews/2026-12-04-eats365-p2-pos-terms-review, artifacts/2026-12-04-eats365-p2-pos-terms-r2-dev-handoff, tests/evidence/2026-12-04-eats365-p2-pos-terms-r2, kanban:EATS-003]
---

# Code Review: EATS-003 r2, Eats365 till terms on the forms (PR #264, re-review)

## Summary

- **Range** `93180dfb..435a13a8`: 2 commits. `3d939ed4` is the fix and `435a13a8` adds docs and evidence.
  - It matches the PR #264 head on origin: `gh pr view` headRefOid and `git ls-remote` both give 435a13a8, and the tree HEAD is the same commit. No escalation.
- **Scope:** should-fix 1 and 2 and minors 1, 3 and 4 from `reviews/2026-12-04-eats365-p2-pos-terms-review`, plus regressions those fixes caused. Minor 2 (% off > 0 at the API) was ruled by main and is not reopened.
- **Result:** all five prior items are closed. No new critical or should-fix finding. 2 new minors, both optional.
- **Checks run independently in this review:**
  - Unit tests: 6 files and 101 tests passed. They cover `pos-terms-input`, `pos-terms`, `coupon-form-model`, `scripts/eats365-crm-setup-coupons` and `src/domain/eats365`.
  - DB tests: 3 files and 54 tests passed, 0 skipped. They ran under `resource-lock supabase-whatsapp-crm` against local Supabase `whatsapp-crm-w4` (:55622). The files are the coupons and rewards `pos-terms.postgrest.db` tests and `reward-mint-pos-terms.postgrest.db`.
  - The owner's :3130 app was not touched.

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

None open.

### Prior should-fix items

| Prior item | Status | Evidence (HEAD 435a13a8) |
|---|---|---|
| **S1:** an edit save cut the coupon expiry to 00:00 UTC | **CLOSED** | See the notes below this table. |
| **S2:** `posDiscountCode` had no cap | **CLOSED** | See the notes below this table. |

**S1 evidence**

- **Form model.**
  - `src/components/dashboard/coupon-form-model.ts:561-571`: `couponRequestBody(form, loaded)` compares `form.expiresAt` with `couponFormOf(loaded).expiresAt` and leaves `expiresAt` out when the two are equal.
  - A cleared date sends `null`. A changed date sends the new date.
  - The edit body has no `type` or `code`; create still sends every field.
- **Wiring.**
  - `coupon-form-dialog.tsx:51` builds the body with `couponRequestBody(form, coupon)`, where `coupon` is the same prop that `couponFormOf` seeded the form from (`:41`).
- **API.**
  - `coupons/[id]/route.ts` passes `body.expiresAt` through.
  - `update-coupon.ts:37` drops `undefined` keys before `updateCouponForRestaurant`, so a missing `expiresAt` leaves `expires_at` untouched.
- **Read-only fields.**
  - The type select is `disabled={isEdit}`, the code input is `readOnly={isEdit}`, and Generate is hidden in edit mode (`coupon-form-dialog.tsx:92-101`).
  - Screenshot 07 (en, 390) shows both fields read-only.
- **Tests.**
  - DB test `coupons/__tests__/pos-terms.postgrest.db.test.ts:82-93` drives the bug end to end. It runs the real list GET, then `couponFormOf`, then `couponRequestBody`, then the real PATCH. `expires_at` stays `2026-12-31 15:59:59+00`.
  - That test was red before the fix: `red-db.log:36`.
  - The changed-date case (`:95-103`) saves `2027-01-15T00:00Z`.
  - 5 unit cases are in `coupon-form-model.test.ts`.
  - The live walk (`ac3-walk.log`) made 3 UI edits and the expiry was unchanged afterwards.

**S2 evidence**

- **Schema.**
  - `src/application/eats365-crm/pos-terms.ts:62`: `z.string().trim().min(1).max(64).regex(/^\P{Cc}+$/u)`.
  - The checks run in order after the trim. A padded 64-character code is accepted and stored trimmed (`pos-terms-input.test.ts:244`).
- **Every write path.**
  - All four dashboard handlers reach the schema through `parsePosTermsInput`: reward POST `rewards/route.ts:57`, reward PUT `:88`, coupon POST `create-coupon.ts:39`, coupon PATCH `update-coupon.ts:34`.
  - The only other writer is `scripts/eats365-crm-setup-coupons.ts:92`, which uses the same `CouponPosTermsWrite`. Its codes (`null`, `'ref_id'`) pass, and its test is green.
  - Minting copies the reward's stored columns without re-validating them, so rewards stored before r2 still mint. No regression there.
- **Refine.**
  - It now tests `posDiscountCode === null` (`:74`). This is the same rule as before, because a blank code can no longer reach it.
- **Tests.**
  - 3 rows were added to both DB `INVALID` tables (blank after trim, 65 characters, a control character). They run on POST and PUT/PATCH, and each was red before the fix (`red-db.log:13-35`).
  - A 64-character code is accepted on POST (`rewards db test:138-143`).
  - Unit tests also cover 1 MB, `\n` and DEL.

### The two changed older tests (brief check)

These changes follow from the new rule. Neither one weakens an assertion.

- **`pos-terms-input.test.ts:240-246`.**
  - The old assertion "a blank one is none" (`'   '` → ok with no code) was removed from the accepted block.
  - The same input is now asserted in the refused table (`:253`), which is a stronger assertion.
  - The accepted block gained the 64-character upper bound and a CJK code.
- **`pos-terms.test.ts:270-280`.**
  - The `'  '` + offers line moved out of "accepted as given" into its own case, which asserts `safeParse(...).success === false`.
  - The other three accepted assertions are unchanged.
- **No test was removed.**
  - The gate log shows 9936 passed against 9923 in r1, and 831 files against 830.
- **The forms never send a blank code.**
  - `pos-terms-form.ts:44-46` trims the code and returns `codeRequired` when it is empty.
  - Every other mode sends `null` or nothing (`kept`).

## 🟢 Minor (Optional)

### Prior minors

| Prior item | Status | Evidence |
|---|---|---|
| **1:** no "Saved" toast | **CLOSED** | See the notes below this table. |
| **2:** % off accepts > 0 and < 1 at the API | **Ruled by main** (the API keeps > 0 and ≤ 100) | Not reopened. |
| **3:** a non-UUID id gave 500 | **CLOSED** | See the notes below this table. |
| **4:** edit fields that did nothing | **CLOSED** | Same change as S1: `type` and `code` are read-only and are not sent. |

**Minor 1 evidence**

- New file `src/components/dashboard/saved-toast.tsx`: it has `role="status"`, `aria-live="polite"`, `data-testid="saved-toast"` and closes after 6 s. The timer is cleared on unmount.
- It is wired on both pages, and it shows only from `onSaved`, which runs after `res.ok`:
  - `coupons/page.tsx:86-87`
  - `rewards/page.tsx:67-68` (`onSaved` at `:158`)
- The `common.saved` key exists in en ("Saved") and zh-HK ("已儲存").
- Screenshots 02, 03, 05 and 06 show the toast.

**Minor 3 evidence**

- `isValidUUID` returns 404 before any query:
  - coupon PATCH `coupons/[id]/route.ts:30-31`
  - reward PUT `rewards/route.ts:79-80`, after the existing 400 for a missing id
- A DB test covers each route.

### New findings

#### N1. A discount code longer than 64 characters gets only the server's English validation message

- **Where:** `src/components/dashboard/pos-terms-fields.tsx:60`. The code input has no `maxLength`, and `fromPosTermsForm` (`pos-terms-form.ts:44-46`) checks only that the code is not empty.
- **Problem:** the S2 cap exists only on the server. A 65-character code makes the save fail, and the sheet shows the raw message that `parsePosTermsInput` returns (`posTerms.posDiscountCode: …`, from `coupon-form-dialog.tsx:58` `setError(err.message)`). That message is in English in both locales and does not point to the field.
- **Risk:** low. The rejection is visible, not silent, and a real Eats365 code is short.
- **How to show it fails:** in zh-HK, choose "Eats365 discount code", type 65 characters and save. An English schema message appears at the top of the sheet, and the code field has no inline error.
- **Fix:** add `maxLength={64}` to the code `Input`. Optionally add a `codeTooLong` form error with its i18n keys.

#### N2. The control-character rule admits Unicode format characters

- **Where:** `pos-terms.ts:62` uses `\P{Cc}`, which refuses C0, DEL and C1 but accepts the `Cf` format characters: zero-width space U+200B and bidi override U+202E.
- **Risk:** low. The value is set by the restaurant's own users (R1 holds), and the till receives it verbatim as `discount_code`.
- **How to show it fails:** `parsePosTermsInput({posDiscountCode:'VIP‮01', offers:null, conditions:null})` returns `ok: true`.
- **Fix (optional):** use `/^[^\p{Cc}\p{Cf}]+$/u`.

## ✅ Strengths

- **S1 is tested where it broke.** The DB test feeds the real list GET output through the same pure functions the dialog uses, then into the real PATCH. A future change to either the list shape or the body builder fails that test.
- **The body builder is pure and separately unit-tested.** Five edit cases cover unchanged, changed, cleared, newly set, and type/code not sent.
- **The cap sits in the shared schema.** One schema serves the four handlers and the setup script, so no write path is missed.
- **Red-first evidence for every new assertion.** `red-unit.log` and `red-db.log` show the failures before the fix.

## Open Questions

- **Date shown and saved in UTC.** This is old behaviour, unchanged by r2, and dev recorded it as a decision.
  - The edit form shows the UTC date part (`couponFormOf`, `slice(0, 10)`), so an expiry at HKT midnight (16:00Z) shows the day before.
  - A date the admin changes is saved as 00:00 UTC, which is 08:00 HKT.
  - S1 removed the silent shortening. Whether an explicit date edit should save as end of day HKT is for the spec owner.
- **Stored codes that fail the new rule.**
  - A reward or coupon whose stored code is over 64 characters or holds a control character still opens in "code" mode. It cannot be re-saved until that code is changed (400).
  - Only the setup script wrote codes before this PR, and its codes pass. Whether any r1 dashboard write reached a shared DB is unconfirmed (looked in: the dev handoffs only; no DEV/PROD query run).
- **`testid-registry.md` not updated for `saved-toast`.** Dev noted this was outside its `files_allowed`. This is an addition, not a rename, so it is not a contract break. The registry should gain the row in the next workspace update.
- **Workspace records not updated by this review.** The brief's `files_allowed` covers only this file. So `INDEX.md` has no line for this review, and the prior review is still `status: active` with no `superseded_by`. The main thread should update both.

## Verdict: APPROVED

In the brief's terms: **APPROVED**. S1 and S2 and minors 1, 3 and 4 are closed with file:line and test evidence. Minor 2 is ruled. There is no regression in the range. N1 and N2 are optional.

## Next Steps

1. Main thread:
   - Add the INDEX line for this review.
   - Mark `reviews/2026-12-04-eats365-p2-pos-terms-review` as superseded by this review.
   - Add the `saved-toast` row to `ui-map/testid-registry.md`.
2. Optional, in any later round: N1 (`maxLength={64}`) and N2 (`\p{Cf}`).
3. Carried over from the prior review: add `coupons/[id]/toggle` to the `fix/scope-reward-coupon-by-restaurant` scope.
