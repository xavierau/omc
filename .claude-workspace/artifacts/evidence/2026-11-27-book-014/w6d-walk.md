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

---

# W6d r2: per-refund state and no duplicate refund requests, on real Stripe test mode (2026-11-29 UTC 02:04-02:13)

Result: PASS.
- On 5126, each staff Retry made exactly one refunds.create after listing the payment's refunds (all failed). Stripe refused each one, and Stripe's refund list stayed at 1 refund.
- On 7726, Retry while Stripe had the refund pending created nothing. Both presses answered 409, the refund was adopted, and the refund list stayed at 1. The deposit then settled refunded from the refund's webhook.

## How it ran
- Tree `feature/book-014-core` at c7457ad6 plus the r2 working tree.
- The same isolated stack `whatsapp-crm-w4`. The r2 schema was applied to it: the two `provider_status` columns, plus `booking_deposit_set_attempt_status`, `booking_deposit_settle_from_attempts`, `record_booking_deposit_refund_ref`, `finish_booking_deposit_refund` and `adopt_booking_deposit_provider_refunds` from 097.
- Redis, `next dev -p 3080`, `stripe listen` (secret = the tree's STRIPE_WEBHOOK_SECRET) and the W6c drivers, as before.
- After each press, `refunds.list?payment_intent=<pi>` was read on acct_1UgkeeBsmWz9nN6A.
- A fresh local /b token was minted per booking (local DB only).

## Run 1: card 4000000000005126
Booking 3738ccda-f738-4c07-a646-652c4473c52e, deposit 6be490b9-b956-485e-a3eb-c78b9bc360f5, payment pi_3UgxUtBsmWz9nN6A0cT5oiRf.

| time (UTC) | what | deposit (status, attempts, ref) | attempts (ref:provider_status) | Stripe refunds.list |
|---|---|---|---|---|
| 02:06:20 | staff Decline | refunded,1,re_3UgxUtBsmWz9nN6A0YuKzeaB | 1=re_3UgxUt…YuKzeaB:succeeded | 1: re_3UgxUt…YuKzeaB succeeded |
| 02:08:25 | refund.failed (evt_3UgxUtBsmWz9nN6A0NiED1SV); the earlier refund.updated evt_3UgxUtBsmWz9nN6A0IbnGtqQ was a duplicate | refund_failed,1,re_3UgxUt…YuKzeaB | 1=…:failed (succeeded -> failed, the W6c reversal) | 1: failed, expired_or_canceled_card |
| 02:09:11 | staff Retry press 1 | refund_failed,2,- | 1=…:failed 2=-:failed | 1: unchanged |
| 02:09:39 | staff Retry press 2 | refund_failed,3,- | 1=…:failed 2=-:failed 3=-:failed | 1: unchanged |

- What each press did: listRefunds showed every refund failed, so the app made exactly one refunds.create. Stripe refused it, the attempt ended failed with actor system, and the row shows 退款失敗 HK$200 with 重試退款 again.
- App log for presses 1 and 2: `deposit.refund_call_failed` with attempt 2 (then 3), code rejected, `"stripe refunds.create StripeInvalidRequestError http_400"`. Stripe sends this refusal with `code: null`, so the HTTP status stands in for the code.
- deposit_events: created, session_created, paid, refund_requested:user, refund_succeeded:provider (re_3UgxUt…), refund_failed:provider (re_3UgxUt…), then refund_requested:user followed by refund_failed:system for each press.
- Screenshots: `w6d-r2a-*` (diner), `w6d-r2-5126-refunded-zh.png`, `w6d-r2-5126-after-retry1-zh.png`, `w6d-r2-5126-after-retry2-zh.png`.

## Run 2: card 4000000000007726 (the refund stays pending, then succeeds)
Booking 7d0bbbac-0b27-48ad-9dc3-97e16d5b47f3, deposit ec0d4584-ba85-41a0-8fa0-3bde9843b25c, payment pi_3UgxZHBsmWz9nN6A0ghrda0V.

| time (UTC) | what | deposit | attempts | Stripe refunds.list |
|---|---|---|---|---|
| 02:10:52 | staff Decline | refund_pending,1,re_3UgxZHBsmWz9nN6A0gDYgTrG | 1=re_3UgxZH…gDYgTrG:pending | 1: pending |
| 02:11:04 | **local-DB setup step** (approved, ruling r3 point 5), shown below | refund_failed,1,- | 1=-:failed | 1: pending |
| 02:11:32 | staff Retry press 1 | **refund_pending,2,re_3UgxZH…gDYgTrG** | 1=-:failed 2=re_3UgxZH…:pending (adopted) | **1: unchanged, no new refund** |
| 02:12:45 | Retry press 2 (*) | refund_pending,2,re_3UgxZH… | unchanged | **1: unchanged** |
| 02:12:49 | refund.updated evt_3UgxZHBsmWz9nN6A0Up4WGhU (Stripe: succeeded) | **refunded,2,re_3UgxZH…** | 2=…:succeeded | 1: succeeded |

The setup step simulates the reachable case where the app heard a refusal although Stripe made refund A:

```
BEGIN;
UPDATE booking_deposit_refund_attempts
   SET refund_ref = NULL, ref_recorded_at = NULL, provider_status = 'failed', provider_status_at = now()
 WHERE deposit_id = 'ec0d4584-…' AND attempt = 1;
UPDATE booking_deposits SET status = 'refund_failed', refund_ref = NULL, updated_at = now() WHERE id = 'ec0d4584-…';
COMMIT;
```

- Press 1: `POST /api/dashboard/bookings/7d0bbbac-…/deposit/refund 409`, and the app logged `deposit.refund_adopted` (attempt 2, status refund_pending, refundRef re_3UgxZHBsmWz9nN6A0gDYgTrG). No refunds.create was made: the app logs `deposit.refund_call_failed` on every call failure and none appeared, and Stripe's list shows no new refund.
- Press 2 (*): while refund_pending, the row offers no 重試退款, so the press could not be made in the UI. The same POST the button sends was made from the signed-in staff page. It answered 409 `{"error":"conflict","status":"refund_pending"}` and nothing was created.
- 409 toast (read-only check): `depositMoveToast` maps a 409 to `deposit_conflict`, which shows `deposit.conflict`. No UI change.
- deposit_events: created, session_created, paid, refund_requested:user (Decline), refund_requested:user (press 1), refund_succeeded:provider (re_3UgxZH…). There is no refund_failed row, because the setup step wrote none.
- Screenshots: `w6d-r2b-*` (diner), `w6d-r2-7726-after-retry1-zh.png` (退款處理中 HK$200), `w6d-r2-7726-refunded-zh.png` (已退款 HK$200).

## F-W6d-1 answered
- Stripe's answer to a re-refund on the 5126 payment of the first W6d walk (probe 2026-11-29, nothing created): `invalid_request_error`, `code: null`, message "A previous attempt to refund charge ch_… to card card_… failed".
- Documented: "In the rare instance that a refund fails, Stripe notifies you using the refund.failed event … If this occurs, you need to arrange an alternative way to provide your customer with a refund." `expired_or_canceled_card` is listed as "Payment method is canceled by a customer or expired by the partner." Source: https://docs.stripe.com/refunds#failed-refunds (read with `stripe docs /refunds`).
- So after this failure Stripe will not re-refund the card. Staff Retry stays offered, and each press answers refund_failed with no duplicate refund. Behaviour unchanged, per r2 point 4.

## Teardown
stripe listen and next dev stopped; `supabase stop` (volume kept); Redis stopped; AGENTS.md removed. Stripe test objects left in place: these two payments and their refunds.
