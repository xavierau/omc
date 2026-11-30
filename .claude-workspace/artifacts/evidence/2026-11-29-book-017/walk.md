# BOOK-017: real Stripe test-mode walk, "Refunded another way" on a closed-card refund (2026-11-29 UTC)

Result: PASS. A /b booking paid with 4000000000005126 and declined by staff was refunded, then Stripe
failed the refund (`expired_or_canceled_card`). The app read that from Stripe, stored `card_unavailable`,
and the staff row showed the closed-card reason with NO Retry. Staff pressed Refunded another way,
confirmed in the in-app dialog, and the deposit became `refunded_elsewhere` with one `deposit_events` row
naming the signed-in staff user and the time. A second press answered 409 and changed nothing.
0 console errors on every staff page load; page overflow 0 at 390 and 1280.

## How it ran
- Tree `feature/book-017-refunded-elsewhere` at e4595b82 plus the layout fix below (in the next commit).
- Data: the BOOK-014 walk stack `whatsapp-crm-w4` (local Supabase, DB 127.0.0.1:55622, fake tenant
  "W6b Deposit Kitchen", admin walk-admin@example.test, Stripe account row `acct_1UgkeeBsmWz9nN6A` active).
  Its 097 matched the branch except two W6e/W6f functions; those two, the W6f index and 098 were applied in
  one transaction (`walk-stack.log`). The admin's local password was reset through the local GoTrue admin
  API (stored only in the session scratchpad). One `booking_tokens` row was inserted for the /b link (local only).
- App: `next dev -p 3170` with the W6b dev-run env (Kapso faked, so the decline message shows "not
  delivered"), Redis `book014-w6b-redis`. Restarted with `WALK_LOCALE=en` for the en shots, then zh-HK.
- Stripe: real test mode, platform key from `.env.local` (by name), connected test account
  `acct_1UgkeeBsmWz9nN6A`; `stripe listen --forward-connect-to localhost:3170/api/webhooks/payments/stripe`,
  its signing secret compared equal to STRIPE_WEBHOOK_SECRET by sha256 prefix (not printed). 5 events, all 200
  (`walk-stripe-listen.log`).
- Drivers: the W6b diner driver (`diner.mjs`, copied unchanged into the scratchpad) for /b and Checkout;
  `staff017.mjs` (this folder) for the dashboard (Playwright, cached Chromium, console errors captured).

## Booking 8b21c4cf-1c5e-4fec-b574-c5b764aea915 ("BOOK-017 Walk Chan"), deposit 26c50100-6a50-4b64-83e0-3d9ef920a7d9
| time (UTC) | what | ids / answer | deposit |
|---|---|---|---|
| 14:54:42 | /b 2 guests 2026-11-30 20:00 -> Checkout HK$200 | cs_test_a0U19yuE… | awaiting |
| 14:55:20 | paid with 4000000000005126 in HKD | pi_3Uh9VVBsmWz9nN6A38yBYnHp; checkout.session.completed 200 | paid |
| 14:56:20 | staff Decline + Send (table view) | refund re_3Uh9VVBsmWz9nN6A3Vh0WqpE succeeded (getRefundStatus); refund.created, charge.refunded 200 | refunded |
| 15:01:58 | refund.updated | 200 | refunded |
| 15:02:02 | refund.failed | 200; the app read the refund from Stripe: failed + expired_or_canceled_card -> attempt 1 failure_reason `card_unavailable`, deposit refund_card_unavailable true; warn `deposit.refund_reversed` | **refund_failed** |
| 15:02-15:04 | staff rows zh-HK and en, 1280 and 390 | badge 退款失敗 / Refund failed HK$200, reason line `data-reason="card_unavailable"` with the ruled copy, `retry: false`, `refundedElsewhere: true` (`walk-shots.jsonl`) | refund_failed |
| 15:05:06 | Refunded another way -> dialog -> Mark as refunded (en, 1280) | POST /deposit/refunded-elsewhere 200 (156 ms app code), toast "Deposit marked as refunded another way" | **refunded_elsewhere** |
| after 15:05:06 | the same POST again from the signed-in page | 409 `{"error":"conflict","status":"refunded_elsewhere"}` (86 ms app code); nothing changed | refunded_elsewhere |

Stripe afterwards: re_3Uh9VVBsmWz9nN6A3Vh0WqpE status failed, failure_reason expired_or_canceled_card, amount 20000 hkd.

## deposit_events and the attempt (`walk-sql.txt`)
```
created            system
session_created    system   cs_test_a0U19yuE…
paid               provider pi_3Uh9VVBsmWz9nN6A38yBYnHp
refund_requested   user     537c8971-7681-4d1a-a3bc-ee371e1ca4da   14:56:20Z
refund_succeeded   provider re_3Uh9VVBsmWz9nN6A3Vh0WqpE            14:56:22Z
refund_failed      provider re_3Uh9VVBsmWz9nN6A3Vh0WqpE            15:02:02Z
refunded_elsewhere user     537c8971-7681-4d1a-a3bc-ee371e1ca4da   15:05:06Z   (walk-admin@example.test, the signed-in user)
attempt 1: re_3Uh9VVBsmWz9nN6A3Vh0WqpE failed, failure_reason card_unavailable
```
decided_by / decided_at kept the Decline (same user, 14:56:20Z); the closing user and time are on the event row.

## Screenshots
- Refund failed, closed card, no Retry: `walk017-2-failed-zh-1280.png`, `walk017-2-failed-zh-390.png`,
  `walk017-2-failed-en-1280.png`, `walk017-2-failed-en-390.png`.
- Confirm step (en): `walk017-3-en-1280-confirm.png`; right after: `walk017-3-en-1280-badge.png`.
- Badge "Refunded another way" / 已用其他方式退款: `walk017-4-badge-{en,zh}-{1280,390}.png`.
- Before the failure: `walk017-1-refunded-zh-1280.png`. Diner: `walk017-b-form.png`, `walk017-checkout*.png`.
- zh-HK confirm step on an older 'other' failure (Back pressed, no POST sent): `walk017-5-other-zh-390-confirm.png`;
  that row shows the existing failed text with Retry and Refunded another way.

## Found and fixed during the walk
At 1280 the desktop table's action cell is `whitespace-nowrap`, so the new reason line ran out of the cell
(clipped). The line now has `basis-full whitespace-normal text-left`; re-shot at 1280 and 390, overflow 0.

## Console
0 console errors on every page load (`walk-shots.jsonl`, `walk-moves.jsonl`). The one error in the second-press
line is the 409 that request itself provoked ("Failed to load resource ... 409"), as intended.

## Not covered by the walk
- The Today view and the calendar day panel were not shot (the booking was not on today; the same
  `DepositActions` component renders there, covered by the render tests).
- The W6c/W6d deposits on this stack failed before 098, so they read 'other' and still offer Retry.
