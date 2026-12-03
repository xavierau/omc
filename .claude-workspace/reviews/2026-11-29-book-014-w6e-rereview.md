---
id: reviews/2026-11-29-book-014-w6e-rereview
type: review
author: verifier
mode: re-review
created: 2026-11-29
status: active
supersedes: reviews/2026-11-29-book-014-w6cd-refund-review
item: BOOK-014-W6e-rereview
range: 7a52effbb400ae4bc0d898b498bf66d48ff6c655..a70246579ab78539c4b7d2524ce2b2e7c7a50ff6
tree: /Users/xavierau/Code/js/whatsapp-crm--book-014-core
refs: [reviews/2026-11-29-book-014-w6cd-refund-review, artifacts/2026-11-29-book-014-w6e-handoff, artifacts/2026-11-29-book-014-w6d-handoff]
---

# Code Review: BOOK-014 W6e refund review fixes (re-review, money path, PR #237)

## Summary

- **Tree:** clean at HEAD `a7024657` when the review started.
- **Tests I ran:** the 10 refund test files, touched-file mode: 144/144 pass. The files: `w6e-refund-review-fixes`, `w6-fix-refund-states`, `w6d-refund-provider-state`, `w6d-r2-no-duplicate-refund`, `refund-redrive`, `w6c-refund-reversal`, `stripe-gateway`, `payment-infrastructure`, `bookings-deposit` (route) and `booking-deposit-repository`.
- **Tests I did not run:**
  - the full gate. `w6e-gate.log` records TSC 0 and vitest 777 files green, run under the heavy lock.
  - the real-Postgres 097 suite, which needs the scratch DB. `w6e-db-tests.log` records 53/53 and 7/7.
- **Red runs:** the "fails without the fix" claims rest on the dev's red runs in `w6e-unit.log`. Run A changed no source and had 14 red. Run B, with only N-2 fixed, turned the I-2 main sequence red. I checked by reading the code that each named test asserts the state the old code got wrong. I did not mutate the source myself, because this role never edits code.

| Prior finding | Result | Proving test(s) | Why it fails without the fix |
|---|---|---|---|
| I-1 list refusal stuck `refund_pending` | **fixed** | `w6e-refund-review-fixes` "listRefunds rejected … not swept again", "listRefunds not_found … Retry lists again"; control "listRefunds unavailable …" | Old `issue-refund.ts` returned the deposit unchanged on any list error, so `refund_pending` ≠ the expected `refund_failed` (red in run A). |
| I-2 replay settles a failed refund `refunded` | **fixed** | "a timeout hides R1 … NOT refunded: refund_failed, R1 recorded failed"; "call answers succeeded / provider pending", "pending / succeeded", "succeeded / failed", "getRefundStatus unavailable after the call …" | Old code settled from `result.status`. With the N-2 gateway, the replay answers `succeeded` → `refunded` (red in run B). Either guard alone, the `listedFailed` shortcut or `getRefundStatus`, keeps the main test green. Removing both turns it red. |
| I-3 partial dashboard refund adopted | **partially fixed** | "HK$100 of HK$400 …", "a pending partial …", "failed full + succeeded partial …", the store refusal; DB `W6e I-3: adopt refuses a partial total …` | Old adopt took any non-failed refund. These are red in run A, and the DB case is red on the old 097. **But a total split over two or more provider refunds is adopted with only one of them recorded: new finding I-4.** |
| N-1 concurrent same-key call → app-side `failed` | **fixed as far as it was real** | `stripe-gateway` "N-1: an idempotency_error (StripeIdempotencyError) -> unavailable" | A 400 `idempotency_error` mapped to `rejected` before (red in run A). **My prior N-1 mechanism was wrong for stripe-node 23.1.0.** `generateV1Error` has no 409 branch, so a 409 `idempotency_key_in_use` was already a `StripeAPIError` → `unavailable` at base. The three 409 tests, including the use-case one, were green before the fix and prove nothing new. The `CONFLICT_CODES` line is unreachable, because the `StripeAPIError` branch returns first. It is harmless. |
| N-2 test gateway replays current status | **fixed** | `payment-infrastructure` "W6e N-2: a repeated refund key replays the ORIGINAL answer" | The old fake returned `r.status` (`failed`) (red in run A). |
| Lost decline-route coverage (provider *rejects*) | **fixed** | `bookings-deposit` "the provider refuses the refund: the decline stands, … refund_failed …, the message still says it will be refunded" (also checks it is not swept) | Restores the exact route-level case that W6d switched to `unavailable`. |
| Lost `refund-redrive` "rejected re-drive ends refund_failed, not swept again" (nit) | **partially** | No re-drive-create-rejected test. The I-1 "listRefunds rejected … not swept again" test and the route test above check the "not swept again" half. | It is still a nit. |

### Specific checks from the brief

- **StripeIdempotencyError → `unavailable`: can a re-drive loop forever? No.** Each key is `refund:<depositId>:<attempt>` (`booking-deposit.ts:95`), and the create sends only `payment_intent` and `amount` (`stripe-gateway.ts:175-177`). Neither can change between two calls for the same deposit and attempt:
  - `amount_minor` is never updated in 097.
  - `provider_payment_ref` is written once, only while it is NULL (097 `mark_booking_deposit_paid` :679, and :692 under `provider_payment_ref IS NULL`).
  - `Stripe-Account` scopes the key per account.

  So a "same key, different parameters" error is not reachable from this code. Even if it were, Stripe prunes keys after about 24 h. The next re-drive would then list first and, with nothing live, create once, so the loop is time-bounded, not endless.
  - The stalled re-drive itself has no cap and no backoff for `unavailable` rows: 097 `stalled_booking_deposit_refunds`, every 5 min, `ORDER BY updated_at` with LIMIT 50, and the row's `updated_at` is unchanged. This is the W6d r2 design, not a W6e change: FYI F1.
  - The `codeFor` change is global. I checked the other caller with an idempotency key, `createHostedPayment` (`start-deposit.ts:120-142`): it does not branch on the code, so it is unaffected.
- **Adopt RPC vs TS: the same rule on both sides.** TS (`issue-refund.ts:81-89`) sums the non-failed refunds whose currency equals the deposit's and fails when the sum is below `deposit.amount.amountMinor`. 097 (:1001-1010) sums `pending` and `succeeded` refunds in `v_deposit.currency` and raises when the sum is below `amount_minor`. The fake (`fake-booking-deposit.ts:409-413`) matches.
  - 097 also validates the format: `amount_minor` `^[0-9]{1,15}$`, currency `^[A-Z]{3}$`. The TS side always sends upper case, because `money()` upper-cases Stripe's `hkd`.
  - The one difference is that 097 also raises on an empty list. TS never calls adopt with no live refund, so it is unreachable.
  - Both sides run the check after the "not refund_pending" early return.
- **The 5 changed existing tests lost no assertion:**
  - `w6-fix-refund-states` F4 adds `failNext('getRefundStatus')` so that the app's new status read does not settle first. Every assertion is unchanged, and the race it guards (503 → redelivery settles) still holds.
  - The two `w6d-refund-provider-state` tests changed absolute counts (`1`, `0`) to counts from a baseline (`reads + 1`, `reads`). They still pin the webhook's reads exactly.
  - The `stripe-gateway` listRefunds mapping test, the repository adopt payload and the DB adopt helper only add amount and currency fields. Their expectations are the same.
- **getRefundStatus unavailable after the create:** the attempt stays `pending` with its ref recorded, and the deposit's `refund_ref` is set. So the stalled sweep (which filters `refund_ref IS NULL`) skips it, and the refund webhook finds the recorded ref and settles from `getRefundStatus`. The F4 503 path no longer loops: an id that is recorded is never `retry_later` again. Test: "getRefundStatus unavailable after the call …". For a refund that succeeds at once, this path now depends on `refund.updated` arriving: FYI F2.

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

### I-4 (remainder of I-3, new in W6e's sum rule). A refund total split over two or more provider refunds is adopted with only one refund recorded. If an unrecorded part fails, the deposit stays `refunded`.

- **Where:**
  - `issue-refund.ts:81-93`: the check is on the sum, then adopt;
  - 097 `adopt_booking_deposit_provider_refunds` :1011-1023: in its loop, only the first unrecorded live refund (succeeded first) is noted on the current attempt, because the `refund_ref IS NULL` guard skips the rest;
  - the fake :414-421 does the same;
  - `handle-payment-event.ts` `onRefundEvent`: an unrecorded ref on a deposit that is not `refund_pending` → `duplicate`, and the provider is never asked.
- **Sequence:**
  1. A deposit of HK$400 is paid. Restaurant staff refund it in the Stripe dashboard in two parts: R_a HK$250 (succeeded) and R_b HK$150 (pending, or succeeded).
  2. Staff press Refund or Decline in the app. `listRefunds` returns `[R_a, R_b]`, and the sum is 40000, which is not partial. Adopt records R_a on attempt 1 as `succeeded`. R_b is recorded nowhere. The deposit is `refunded`, with one `refund_succeeded` event.
  3. R_b fails at the bank (`refund.failed`, or succeeded → failed as W6c saw for a closed card). `refundAttemptOf(R_b)` is null and the deposit is not `refund_pending`, so the outcome is `duplicate` and nothing changes.
  4. A variant: R_a and R_b are both pending. R_a is recorded and the deposit is `refund_pending`. R_a succeeds → `refunded`, and R_b failing is ignored the same way.
- **Wrong end state:** *Refunded*, while the diner got HK$250 of HK$400. Staff get no signal. This breaks the owner rules "a provider-failed refund never counts as refunded" and "a refund that may still come back has a recorded state updated from the provider" (R_b's state is never recorded).
- **Tests:** the range adds this case as intended behaviour. The unit test "two partial refunds that add up to the deposit -> adopted" and the DB case "Two partials that add up … refunded with one event" both assert `refunded` and never fail a part.
- **Likelihood:** low. It needs a split refund in the dashboard followed by an in-app Refund press.
- **Fix (smallest):** adopt only when a single non-failed refund in the deposit's currency covers the full amount, in TS, 097 and the fake together. A total split over several refunds takes the existing `partial_refund_outside_app` path (`refund_failed`, the warn line, and staff go to the dashboard). This matches the pending owner decision on remainders.
  - The alternative is to record every adopted refund and derive the deposit from all of them, which is a larger change to the attempt model.

## 🟢 Minor (Optional)

### M-1. The 409 conflict mapping and its three tests are dead.

- **Where:** `stripe-gateway.ts:44-45`, `:55`.
- **Problem:** in stripe-node 23.1.0 a 409 is a `StripeAPIError`, which the first branch already maps to `unavailable`. So `CONFLICT_CODES` never decides anything, and the three 409 tests pass with or without it. The handoff's evidence note (`w6e-unit.log:80`) says so.
- **Fix:** drop the line, or keep it as documentation with a comment that it guards a future SDK change. No behaviour risk either way.

### M-2. An app-side `failed` is still terminal, and W6e adds two more ways to write one.

- **Where:** `issue-refund.ts:79` (I-1, a definitive list refusal) and `:88` (`partial_refund_outside_app`).
- **Sequence:**
  1. Attempt 1's create reaches Stripe, but the answer is lost: R1 exists and the attempt is `unknown`.
  2. The account is deauthorized.
  3. The sweep's list gets a 403 → `rejected` → attempt 1 `failed` with no ref → `refund_failed`.
  4. R1's later webhooks are `duplicate`, because the ref is unrecorded and the deposit is not `refund_pending`.
- **Effect:** staff see *Refund failed* although R1 refunded the money.
- **It self-corrects on Retry once the list works again:** attempt 2 lists `[R1 succeeded]` and adopt records R1 on attempt 2 → `refunded`. With the account still disconnected, staff are sent to the dashboard, which shows R1.
- **Likelihood:** low, and no duplicate refund can come of it. Only the pending owner decision F-W6d-1 ("refund another way") could turn this into a second payment.

## ✅ Strengths

- I-2 is closed at the root. The create answer is never used for status: the ref is recorded first, then the status is read from the provider, the same rule as the webhooks. The failed-in-the-list shortcut also covers a provider outage on that read. The port doc (`payment-gateway.ts:46-50`) states the rule.
- I-1 matches the create path's rule exactly: only `unavailable` is unknown. `has_more` now ends visibly instead of stalling.
- I-3's single-partial cases fail visibly with a non-PII warn line `{depositId, refundedMinor}`. There is one rule on all three sides: TS, 097 and the fake. 097 validates the format and raises 22023 without changing anything, and REVOKE/GRANT are unchanged.
- The N-2 fake now replays the first answer per key, which is what exposed I-2 in run B.
- The real Stripe probe (`w6e-i3-probe.log`) confirms that the adapter maps amounts from a live partial refund, and that `issueRefundOnce` creates nothing.

## Open Questions

- I-4: should a full total split over several dashboard refunds count as refunded? If yes, every part needs recording so that a failed part can reverse it. If no, use `partial_refund_outside_app`. Both sides of the open I-3 decision seem compatible with "no".

## FYI

- **F1:** the stalled re-drive has no cap and no backoff for rows that stay `unavailable`. They stay at the head of `ORDER BY updated_at LIMIT 50`, so 50 or more such rows would starve newer ones. This is the W6d r2 design, not changed by W6e, and the idempotency mapping does not make it reachable (see above).
- **F2:** a refund that succeeds at once, followed by a failed `getRefundStatus`, now waits for `refund.updated`. `refund.created` is not handled, and `charge.refunded` is ignored once attempts exist.
  - The real test-mode walks saw `refund.updated` (destination_details) about 2 minutes after every succeeded refund: 3 of 3 in `w6c-walk.md`.
  - Stripe does not guarantee that event, and rows with a ref have no sweep. A `pending` create answer had the same dependency before W6e.
  - A later hardening could sweep `refund_pending` rows that have a ref and are older than N hours via `getRefundStatus`.

## Verdict: CONDITIONAL

AC-2 verdict line: **FAIL**. Important:
- I-4 (remainder of I-3): a refund total split over several provider refunds is adopted with one of them recorded, so a failed part leaves the deposit `refunded`.

I-1, I-2, N-2 and the decline-route coverage are fixed and each proven by a named test. N-1 is fixed for the error that was real (`idempotency_error`).
