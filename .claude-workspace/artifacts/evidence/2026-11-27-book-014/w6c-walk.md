# BOOK-014 W6c: real Stripe test-mode walk, a refund that fails after it succeeded (2026-11-28)

Result: PASS (runs 2 and 3). Run 1 found that Stripe reports this failure only as `refund.failed`, which the
adapter did not map; the adapter now maps it (stripe-events.ts) and run 2 flips the deposit. Run 3 repeats it
on the final code (ruling r3: plus the ordering guard) and replays the real `refund.updated` (succeeded) after
the failure: the deposit stays refund_failed.

## How it ran
- Tree `feature/book-014-core` (base eccc548c plus the W6c working-tree changes).
- Isolated local Supabase `whatsapp-crm-w4` (W6b volume, `supabase start` in `~/.cache/book014-w4-stack`).
  The changed `finish_booking_deposit_refund` from 097 was applied to it with `CREATE OR REPLACE`
  (the stack already had 097; no other object changed).
- Redis `book014-w6b-redis`; `next dev -p 3080` with W6b's `dev-run.sh` env (the Kapso fake logged to the
  session scratchpad, not to this folder, so no /b or /p token lands here). No BullMQ worker: nothing on this
  path needs it.
- Stripe: platform `acct_1NvaUiBOrstacydg` (Agent CLI login), connected account `acct_1UgkeeBsmWz9nN6A`.
  `stripe listen --events checkout.session.completed,checkout.session.expired,charge.refunded,refund.created,refund.updated,refund.failed,account.updated,account.application.deauthorized --forward-connect-to … --forward-to …`
  (CLI 1.55.15 needs `--events`). Its signing secret equals the tree's STRIPE_WEBHOOK_SECRET (compared, not printed).
- Diner: W6b's `diner.mjs` (Playwright, cached Chromium) for /b and Checkout, paying through the stored
  session URL. Staff: a Playwright script logged in as the fake `walk-admin@example.test` (password reset
  through the local GoTrue admin API) and pressed Decline on the row.
- Wait: a foreground until-loop on `booking_deposits.status`, 10 s poll.

## Run 1: deposit 9257c6ab-c974-4ce6-8607-4b15b49e58ff (booking 8369e8be, "W6c Reversal Ho"). Adapter gap found
| time (UTC) | what | ids | deposit |
|---|---|---|---|
| 14:57:38 | /b 2 guests 2026-11-30 19:00 | Checkout session cs_test_a0kodp… | awaiting |
| 15:00:00 | paid with 4000000000005126 (NT$ presentment, settles 20000 hkd; W6b Finding B) | pi_3Ugn6XBsmWz9nN6A1fjrAb7h, evt_1Ugn6ZBsmWz9nN6AY1J2FM3m 200 | paid |
| 15:00:50 | staff Decline -> refund | re_3Ugn6XBsmWz9nN6A1IUYuqGs succeeded; refund.created, charge.refunded 200 | refunded |
| 15:02:56 | refund.updated | evt_3Ugn6XBsmWz9nN6A1jWTPGDU: refund **status succeeded**, previous_attributes only `destination_details` | refunded (duplicate, correct) |
| 15:02:58 | refund.failed | evt_3Ugn6XBsmWz9nN6A1mYtlMS0: status failed, expired_or_canceled_card | **refunded: event type not mapped, ignored** |
| 15:10:35 | until-loop gave up (9.5 min) | Stripe API: refund status failed | refunded |

- The finish RPC itself flipped the row correctly when called by hand in a rolled-back transaction
  (`refund_failed|re_3Ugn6XBsmWz9nN6A1IUYuqGs`, then ROLLBACK).
- W6b's two events (evt_3UgmOuBsmWz9nN6A1nIpjC1t refund.updated, evt_3UgmOuBsmWz9nN6A1mUnsEJE refund.failed)
  read back from the Stripe API have the same shape: refund.updated succeeded (destination_details),
  refund.failed failed. The failure was never in refund.updated.
- Stripe also sends charge.refund.updated (status failed) at the same moment; not subscribed, not needed.
- This deposit stays `refunded` in the local DB (its refund.failed was already claimed; Stripe does not
  resend connected-account events). Local test data only.
- Screenshots: `w6c-b-form.png`, `w6c-checkout.png`, `w6c-checkout-filled.png`, `w6c-p-return.png`.

## Fix between runs
`src/infrastructure/payments/stripe/stripe-events.ts`: `refund.failed` (status failed) -> `refund_failed`
by refund id. The dev server hot-reloaded it.

## Run 2: deposit 71be8bec-d8ec-4f01-946d-e9802eacce56 (booking c4df0590-e47f-4ea3-97c8-de0057c31eb5, "W6c Reversal Lam"). PASS
| time (UTC) | what | ids | deposit |
|---|---|---|---|
| 15:13:05 | /b 2 guests 2026-11-30 19:30 | Checkout session cs_test_… (in DB) | awaiting |
| 15:13:57 | paid with 4000000000005126 | pi_3UgnK3BsmWz9nN6A28wZa2vu succeeded 20000 hkd; evt_1UgnK5BsmWz9nN6ARiYqEnbp 200 | paid |
| 15:14:15 | staff Decline -> refund | re_3UgnK3BsmWz9nN6A2ff5CQ3Y succeeded; evt_3UgnK3BsmWz9nN6A2Q48fbYz refund.created, evt_3UgnK3BsmWz9nN6A2b8DjPqG charge.refunded, both 200 | refunded, refund_reason declined, attempt 1 |
| 15:16:48 | refund.updated | evt_3UgnK3BsmWz9nN6A2EFE6DVX: status succeeded (destination_details), 200 | refunded (duplicate) |
| 15:16:51 | refund.failed | evt_3UgnK3BsmWz9nN6A24DfoyIa: status failed, expired_or_canceled_card, 200 | **refund_failed** |
| 15:16:54 | until-loop exits | | refund_failed, refund_ref re_3UgnK3BsmWz9nN6A2ff5CQ3Y, attempts 1 |

- App log line: `[Payments] {"event":"deposit.refund_reversed","depositId":"71be8bec-d8ec-4f01-946d-e9802eacce56","refundRef":"re_3UgnK3BsmWz9nN6A2ff5CQ3Y","attempt":1}` (warn).
- deposit_events (append-only): created:system, session_created:system, paid:provider (pi_3UgnK3…),
  refund_requested:user, refund_succeeded:provider (re_3UgnK3BsmWz9nN6A2ff5CQ3Y),
  refund_failed:provider (re_3UgnK3BsmWz9nN6A2ff5CQ3Y, 15:16:51.647).
- Staff row (zh-HK, 1440): before the failure 已退款 HK$200 (`w6c-staff-row-refunded-zh.png`,
  badge data-state refunded, no Retry); after it 退款失敗 HK$200 with 重試退款 (badge data-state refund_failed,
  `booking-row-<id>-refund-retry` count 1; the screenshot file was overwritten by run 3's identical state).
  Retry was not pressed (it would issue a real refund against the same failing card).
- Diner screenshots: `w6c2-b-form.png`, `w6c2-checkout.png`, `w6c2-checkout-filled.png`, `w6c2-p-return.png`.

## Run 3 (ruling r3, final code incl. the ordering guard): deposit 2b41523b-4751-417d-9526-c6e107841d33 (booking 740bad7d-21cf-4975-83fa-ebcd62f058e8, "W6c Reversal Chow"). PASS
- Stack restarted; the final `finish_booking_deposit_refund` from 097 re-applied (checked: has both the
  refund_ref match and the provider-failure guard). First `next dev` start fell into a Fast Refresh full-reload
  loop (69 navigations in 12 s, /b never interactive); `.next` removed and dev restarted, then 2 navigations.

| time (UTC) | what | ids | deposit |
|---|---|---|---|
| 15:33:27 | /b 2 guests 2026-11-30 20:00 | session in DB | awaiting |
| 15:34:22 | paid with 4000000000005126 | pi_3UgndoBsmWz9nN6A0RMY7N0T; evt_1UgndpBsmWz9nN6AjqrYrmEH 200 | paid |
| 15:34:42 | staff Decline -> refund | re_3UgndoBsmWz9nN6A0zRE0Ugs succeeded; evt_3UgndoBsmWz9nN6A0oYHQcMt refund.created, evt_3UgndoBsmWz9nN6A0OIvzBVC charge.refunded, 200 | refunded |
| 15:36:45 | refund.updated | evt_3UgndoBsmWz9nN6A0rJVyDqh: status succeeded, 200 | refunded (duplicate) |
| 15:36:49 | refund.failed | evt_3UgndoBsmWz9nN6A0d6R53uw: failed, expired_or_canceled_card, 200 | **refund_failed** |
| 15:36:50 | until-loop exits | | refund_failed, re_3UgndoBsmWz9nN6A0zRE0Ugs, attempt 1 |
| ~15:38 | local replay: the real refund.updated (succeeded) payload of evt_3UgndoBsmWz9nN6A0rJVyDqh under a new event id (`evt_w6c_late_replay_of_…`), signed with the tree's STRIPE_WEBHOOK_SECRET, POSTed to the app | 200 `{"received":true,"outcomes":["duplicate"]}` | **stays refund_failed**, 6 deposit_events (none added) |

- App log: `[Payments] {"event":"deposit.refund_reversed","depositId":"2b41523b-4751-417d-9526-c6e107841d33","refundRef":"re_3UgndoBsmWz9nN6A0zRE0Ugs","attempt":1}`.
- deposit_events: created, session_created, paid:provider, refund_requested:user, refund_succeeded:provider
  (re_3Ugndo…), refund_failed:provider (re_3Ugndo…, 15:36:49.148).
- Staff row: `w6c3-staff-row-refunded-zh.png` (before), `w6c-staff-row-refund-failed-zh.png` (after: 退款失敗
  HK$200 + 重試退款, Retry count 1). Diner: `w6c3-b-form.png`, `w6c3-checkout*.png`, `w6c3-p-return.png`.
- The replay is synthetic (local only, nothing sent to Stripe); it is the out-of-order case of ruling r3 on
  the real app and DB.

## Teardown
stripe listen and next dev stopped; Redis `book014-w6b-redis` stopped; `supabase stop` (volume
`supabase_db_whatsapp-crm-w4` kept). `AGENTS.md` written by next dev removed. Stripe test objects left in place.
