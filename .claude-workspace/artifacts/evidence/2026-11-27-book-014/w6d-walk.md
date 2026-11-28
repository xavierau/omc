# BOOK-014 W6d: real Stripe test-mode walk, staff Retry racing a late "succeeded" for the failed first refund (2026-11-29 HKT / 2026-11-28 UTC)

Result: PASS on the race the owner rejected. With the deposit refund_pending at attempt 2 (staff Retry), the
real refund.updated (succeeded) payload for the first refund A was processed in that state: the app read A
from Stripe as `failed`, settled nothing (`duplicate`, no deposit_events row), and the deposit never became
refunded through A. Deviation from the brief: refund B never existed. Stripe refused the Retry's refund call
(400 invalid_request_error) on a payment whose only refund had failed with `expired_or_canceled_card`, so
attempt 2 ended refund_failed (actor system), not refund_pending with B (finding F-W6d-1 below).

## How it ran
- Tree `feature/book-014-core` at base d83557d3 plus the W6d working-tree changes (no commit yet during the walk).
- Isolated local Supabase `whatsapp-crm-w4` (W6b/W6c volume, `supabase start -x realtime,storage-api,imgproxy,inbucket,postgres-meta,studio,edge-runtime,logflare,vector,supavisor` in `~/.cache/book014-w4-stack`).
  The W6d `finish_booking_deposit_refund` (097) applied with `CREATE OR REPLACE`; checked: the guard is
  `IF EXISTS (` with no `v_deposit.status = 'refund_failed' AND`.
- Redis `book014-w6b-redis`; `next dev -p 3080` with the W6c dev-run env (Kapso faked, log in the session scratchpad).
- Stripe: connected account `acct_1UgkeeBsmWz9nN6A`; `stripe listen --events checkout.session.completed,checkout.session.expired,charge.refunded,refund.created,refund.updated,refund.failed,account.updated,account.application.deauthorized --forward-connect-to …/api/webhooks/payments/stripe --forward-to …`.
  The listener's signing secret equals the tree's STRIPE_WEBHOOK_SECRET (compared, not printed).
- The W6b /b link was used up (booking_requests.token unique, W6c run 3 holds it), so a new local booking
  token was inserted as a copy of it (local DB only).
- Diner: the W6c Playwright driver (pays through the stored `session_url`). Staff: the W6c staff driver plus a
  `retry` command that loads the bookings table, waits for a go file, then presses 重試退款.

## Booking 74de5b31-eec7-4303-ae0f-6276d0a5bcee ("W6d Race Wong"), deposit 1f302679-aa53-435a-a393-10c238082911
| time (UTC) | what | ids | deposit |
|---|---|---|---|
| 16:31:30 | /b 2 guests 2026-11-30 20:30 | session cs_test_a0IxB0Fc7ninjabq7h2dXhkNDAKw6bspZxVT8119YIADoaAY7ziJ4O07nJ | awaiting |
| 16:33:56 | paid with 4000000000005126 (NT$ presentment; settles 20000 hkd, W6b Finding B) | pi_3UgoZSBsmWz9nN6A3OA2aqlb; checkout.session.completed evt_1UgoZUBsmWz9nN6AFV8PVQEQ 200 | paid |
| 16:34:25 | staff Decline -> refund A | re_3UgoZSBsmWz9nN6A3qrwYRPW succeeded; refund.created evt_3UgoZSBsmWz9nN6A3IZXMc9i, charge.refunded evt_3UgoZSBsmWz9nN6A32scHwza, 200 | refunded, attempt 1 |
| 16:38:57 | refund.updated for A | evt_3UgoZSBsmWz9nN6A3navBCAD (payload status succeeded), 200; Stripe still said succeeded, no stale line | refunded (duplicate) |
| 16:38:59 | refund.failed for A | evt_3UgoZSBsmWz9nN6A3xADAwvY, 200; warn `deposit.refund_reversed` attempt 1 | **refund_failed**, attempt 1 |
| 16:40:08 | race set-up (below): deposit row lock held 5.5 s; staff presses 重試退款; replay of A's refund.updated (succeeded) posted | | |
| 16:40:09-13 | both requests queue on the deposit row lock, Retry first | pg_stat_activity: 2 `Lock` waiters, `begin_booking_deposit_refund` then `finish_booking_deposit_refund` | refund_failed (lock held) |
| ~16:40:13 | lock released: Retry claims attempt 2 | refund_requested:user | **refund_pending, attempt 2** |
| ~16:40:13 | the replay's finish runs next (it queued before the Retry's refund call could) | app read A from Stripe = failed; outcome `duplicate`; no deposit_events row | **stays refund_pending, attempt 2** |
| 16:40:13 | the Retry's Stripe refund call for attempt 2 | `deposit.refund_call_failed` code rejected, `stripe refunds.create StripeInvalidRequestError` (no Stripe code) | refund_failed (actor system), attempt 2, no refund id |
| 16:41:42 | second replay of the same payload (new event id), after the log-key fix | 200 `{"received":true,"outcomes":["duplicate"]}` | stays refund_failed |

Why the order is certain: the Retry's `begin_booking_deposit_refund` and the replay's
`finish_booking_deposit_refund` were both seen waiting on the lock before it was released
(Retry first). The Retry's own finish (attempt 2, system) can only be requested after its begin returned
and its Stripe call came back, so the replay's finish ran while the deposit was refund_pending at attempt 2.
At base (d83557d3) that state plus a "refunded" for attempt 1's ref settles refunded (the older-attempt edge,
W6c open risk); here the app asked Stripe first and got `failed`.

## App log (`[Payments]`, payment lines only)
```
{"event":"deposit.paid","depositId":"1f302679-aa53-435a-a393-10c238082911","bookingId":"74de5b31-eec7-4303-ae0f-6276d0a5bcee","bookingStatus":"pending"}
{"event":"payment.refund_event_not_ours","eventId":"evt_3UgoZSBsmWz9nN6A32scHwza","depositId":"1f302679-…","status":"refunded","attempts":1}
{"event":"deposit.refund_reversed","depositId":"1f302679-…","refundRef":"re_3UgoZSBsmWz9nN6A3qrwYRPW","attempt":1}
{"event":"refund_succeeded","eventId":"evt_w6d_late_replay_of_3UgoZSBsmWz9nN6A3navBCAD","depositId":"1f302679-…","refundRef":"re_3UgoZSBsmWz9nN6A3qrwYRPW","provider":"failed"}
{"event":"deposit.refund_call_failed","depositId":"1f302679-…","attempt":2,"code":"rejected","error":"stripe refunds.create StripeInvalidRequestError"}
{"event":"deposit.refund_failed","depositId":"1f302679-…","attempt":2,"code":"rejected"}
{"event":"payment.refund_event_stale","eventId":"evt_w6d_late_replay2_of_3UgoZSBsmWz9nN6A3navBCAD","depositId":"1f302679-…","refundRef":"re_3UgoZSBsmWz9nN6A3qrwYRPW","eventType":"refund_succeeded","provider":"failed"}
```
The fourth line is the first replay's stale line: its data key `event` (the payload type) overwrote the
log name, because the payment logger spreads data after `event`. Renamed to `eventType` in the code; the
second replay shows the intended `payment.refund_event_stale` line. Both say the app read A as `failed`.

## Stripe and DB afterwards
- Stripe: refunds on pi_3UgoZSBsmWz9nN6A3OA2aqlb = only re_3UgoZSBsmWz9nN6A3qrwYRPW, status failed,
  failure_reason expired_or_canceled_card; charge ch_3UgoZSBsmWz9nN6A3x3zlMpv refunded false, amount_refunded 0.
- deposit_events (append-only): created:system, session_created:system, paid:provider (pi_3UgoZS…),
  refund_requested:user 16:34:24, refund_succeeded:provider (re_3UgoZS…) 16:34:25, refund_failed:provider
  (re_3UgoZS…) 16:38:59, refund_requested:user 16:40:09 (Retry), refund_failed:system 16:40:13. No
  refund_succeeded after the failure. booking_deposit_refund_attempts: 1 = re_3UgoZSBsmWz9nN6A3qrwYRPW, 2 = none.
- Staff row after the replays (zh-HK, 1440): 退款失敗 HK$200 with 重試退款, badge data-state refund_failed,
  Retry count 1: `w6d-staff-row-after-replay-zh.png`. Before the failure: `w6d-staff-row-refunded-zh.png`
  (已退款 HK$200). Diner: `w6d-b-form.png`, `w6d-checkout.png`, `w6d-checkout-filled.png`, `w6d-p-return.png`.

## Finding F-W6d-1 (FYI, not fixed)
Stripe refused a second refund on a payment whose refund failed with `expired_or_canceled_card`
(test card 4000000000005126): `refunds.create` answered 400 invalid_request_error with no error code in our
message. So for this failure, staff Retry cannot return the money through Stripe; it ends refund_failed
again (attempt 2, actor system), and Retry stays offered. Stripe's message text is not logged (R64), so the
exact reason is unverified; Stripe's dashboard request log for acct_1UgkeeBsmWz9nN6A at 16:40:13Z has it.

## Teardown
stripe listen and next dev stopped; `supabase stop` (volume `supabase_db_whatsapp-crm-w4` kept); Redis
`book014-w6b-redis` stopped; scratch DB containers removed; `AGENTS.md` written by next dev removed. Stripe
test objects left in place (this payment and its failed refund). The local booking token added for this walk
stays in the walk DB.
