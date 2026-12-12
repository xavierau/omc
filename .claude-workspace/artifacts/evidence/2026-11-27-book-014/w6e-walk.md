# BOOK-014 W6e: real Stripe test-mode probe for I-3 (partial refund made outside the app), 2026-11-29 02:48Z

Result: PASS. On a real Stripe test payment with a real HK$100 partial refund, the app's real Stripe adapter reports the refund's amount. `issueRefundOnce` then:
- creates nothing;
- logs `deposit.partial_refund_outside_app` with `refundedMinor: 10000`;
- ends the deposit `refund_failed`.

Afterwards Stripe still holds exactly one refund on the payment.

## Not as the brief suggested
- The brief suggested a fresh 4242 payment through the local stack and a staff Decline in the browser. This run doesn't use that stack (`whatsapp-crm-w4` Supabase, Redis, `next dev`, `stripe listen`, the W6c Playwright drivers).
- Instead, a script (`w6e-i3-probe.ts.txt`, run with `tsx` from the tree at 2e330e94) does three things:
  - calls Stripe test mode directly on `acct_1UgkeeBsmWz9nN6A`;
  - runs the app's real `createStripeGateway` adapter;
  - runs `issueRefundOnce` over the in-memory ledger (`FakeDepositLedger`), seeded with a deposit on that payment in `refund_pending`, as `begin_booking_deposit_refund` leaves it on Decline.
- So the Stripe side is real (the API, the SDK, the adapter's `listRefunds` amount mapping). The DB side is the fake, whose adopt rule mirrors 097; 097 itself is proven on the scratch DB (`w6e-db-tests.log`). The UI is unchanged in W6e.
- The script's payment used `pm_card_visa` (the 4242 test card) with automatic payment methods: this account refuses `payment_method_types`.

## Steps (`w6e-i3-probe.log`)
| time (UTC) | what | ids |
|---|---|---|
| 02:48:31 | PaymentIntent HK$400, `pm_card_visa`, confirmed: `succeeded` | `pi_3UgyAEBsmWz9nN6A01oYJuUq` |
| 02:48:32 | partial refund via the API, HK$100, as staff would do in the dashboard: `succeeded` | `re_3UgyAEBsmWz9nN6A04PCFrue` |
| 02:48:32 | adapter `listRefunds` | `[{ re_3UgyAEBsmWz9nN6A04PCFrue, succeeded, amount {10000, HKD} }]` |
| 02:48:33 | `issueRefundOnce` on the HK$400 deposit | `refund_failed`, adopted false; events end `refund_requested:user, refund_failed:system` |
| 02:48:33 | app log | warn `deposit.partial_refund_outside_app` `{depositId, refundedMinor: 10000}`; warn `deposit.refund_failed` code `partial_refund_outside_app` |
| 02:48:33 | Stripe refunds on the payment afterwards | count 1 (only the partial); no `refunds.create` from the app |

Before W6e, the same list would have been adopted, and the deposit would have ended `refunded` with HK$300 still with the restaurant (review I-3).

## Secrets
The script read `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` from the tree's `.env.local` by name. The log was grepped for `sk_`, `rk_` and `whsec_` patterns: 0 hits.

## Left in Stripe test mode
- `pi_3UgyAEBsmWz9nN6A01oYJuUq`, partially refunded (HK$100 of HK$400), metadata `w6e: i3-probe`.
