---
id: plans/2026-11-29-book-017-refunded-another-way
type: plan
author: main
created: 2026-11-29
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-017, kanban:BOOK-014, specs/2026-11-27-book-014-booking-deposits, threats/2026-11-29-book-017-refunded-another-way]
---

# Plan: "Refunded another way" for a deposit the provider can't refund (BOOK-017)

## Objective

Owner 2026-11-29 (option A, before go-live): when the provider refuses a deposit refund because the
guest's card is closed, staff see why, refund the guest another way, then press **Refunded another way**,
which records who and when. Same ruling: a deposit refunded in parts in the provider's dashboard stays
refund_failed and staff finish it there; the same button then closes it in the app.
Learn-question: can staff close every failed refund without leaving the app's records wrong?

## Context

- Stage POC (repo has no mature import). Payments: threat addendum written; `/code-review` on the diff.
- Base `origin/develop` 1934855b (BOOK-014 merged). Next migration **098**; 097 is merged, never edit it.
- Today: deposit `refund_failed` shows Retry (`retryDepositRefund`, `deposit-decisions.ts:82`). No failure
  reason is stored anywhere; `getRefundStatus` / `listRefunds` return a status only.
- Stripe: the refund object carries `failure_reason` (`expired_or_canceled_card`, `lost_or_stolen_card`,
  `declined`, `insufficient_funds`, `merchant_request`, `unknown`, ...). After a closed-card failure Stripe
  refuses any new refund (docs.stripe.com/refunds#failed-refunds). Test card 4000000000005126: refund
  succeeds, then fails with `expired_or_canceled_card`.

## Domain model

- `ProviderRefundFailure` (port, provider-neutral): `'card_unavailable' | 'other'`. Stripe maps
  `expired_or_canceled_card` and `lost_or_stolen_card` to `card_unavailable`, every other reason to `other`.
- Refund attempt gains `failure_reason` (null unless provider_status = failed). Deposit read model exposes
  `refundFailure: 'card_unavailable' | 'other' | null` (card_unavailable when any attempt has it).
- Deposit status gains **`refunded_elsewhere`** (terminal; provider-neutral name). Only move:
  `refund_failed -> refunded_elsewhere`, CAS, staff only, one `deposit_events` row (actor user id, time).
  No provider call. No diner message.

## Tasks (one dev work item)

1. Port + Stripe adapter + test adapter: `getRefundStatus` and `listRefunds` also return the failure (refunds.retrieve / list already return `failure_reason`).
2. Migration 098: attempt `failure_reason` column + CHECK; `booking_deposits.status` CHECK gains `refunded_elsewhere`; the finish/set-status RPCs record the failure; new RPC `mark_booking_deposit_refunded_elsewhere(deposit, restaurant, actor, at)` (CAS from refund_failed, event row, REVOKE/GRANT service_role); fake store mirrors it.
3. Use case `markDepositRefundedElsewhere` in `deposit-decisions.ts` (scoped lookup, conflict on any other status) + route `POST /api/dashboard/bookings/[id]/deposit/refunded-elsewhere` with the same auth as `/deposit/keep`.
4. Webhook / sweep / create paths store the failure from the provider read (never from the payload).
5. Staff UI on a refund_failed deposit (booking row, Today, calendar detail, wherever Retry shows): reason line; `card_unavailable` hides Retry; **Refunded another way** with a confirm step; badge for the new status. zh-HK / en strings, test ids, testid registry.
6. Every typed DepositStatus map (TS exhaustiveness) + PAP status/OpenAPI/poppy deposit enum (`refunded_elsewhere` as its own value) + agent booking text.
7. Real Stripe walk with 4000000000005126 (decline -> refund fails -> reason + no Retry -> press -> badge, event row); evidence log + screenshots; PR into develop.

## Integration wiring

Route + auth (task 3) · deposit badge/actions in booking row, Today, calendar (task 5) · DepositStatus
type + every status map, PAP OpenAPI/poppy enum (task 6) · i18n zh-HK/en · test ids + registry · migration 098
note in the PR ("apply 098 after 097 before deploy").

## Acceptance

- Reachable: a staff user declines a paid 5126 booking in the dashboard; the deposit shows Refund failed
  with "the guest's card is closed" and no Retry; pressing Refunded another way (and confirming) shows the
  new badge; `deposit_events` has the row with that user and time. Evidence: log + screenshots.
- Threat addendum R67-R70 each have a test.

## Performance budgets

Button: one indexed lookup + one RPC, p95 ≤ 500 ms. No new provider call on any path.

## Out of scope

Diner message about the failure or the manual refund; recording how or how much was refunded
another way; partial refunds in the app; a staff note field; late-payment (lapsed) refunds, which staff
never see and the sweep keeps re-driving.

## Risks & open questions

- A staff user can press it without refunding: accepted, it is an attestation with an audit row (threat
  addendum Open Risks). Default.
- The PAP `deposit.status` gains a value; agents that switch on it see an unknown value. Default: add it to
  the OpenAPI enum and the docs; no version bump.
