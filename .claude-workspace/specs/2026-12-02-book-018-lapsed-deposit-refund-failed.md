---
id: specs/2026-12-02-book-018-lapsed-deposit-refund-failed
type: spec
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-018, kanban:BOOK-017, kanban:BOOK-014, specs/2026-11-27-book-014-booking-deposits, threats/2026-11-29-book-017-refunded-another-way]
---

# PRD: Close a late-payment deposit whose refund failed on a closed card (BOOK-018)

## Problem Statement

A diner who pays after their hold has lapsed is refunded automatically (BOOK-014 AC-8). If the guest's
card is closed, the refund fails as `card_unavailable`. Since BOOK-017 the late-payment sweep stops
retrying it, which is correct because Stripe will never refund it.

Lapsed bookings are hidden from staff, so nobody sees that this guest is owed money, and the
"Refunded another way" action (BOOK-017) can't be reached.

- The owner's default on 2026-11-30 was "build later".
- Owner 2026-12-02: "complete everything about deposit payment".

## User Stories

**Story 1** ("complete everything about deposit payment"): as restaurant staff, I want to see every
guest we owe a deposit to that we can't refund automatically, so we can pay them back another way
and close it.

- **AC-1:**
  - Given a lapsed booking whose deposit is `refund_failed` with reason `card_unavailable`.
  - Then the Bookings page shows a "Deposits to refund by hand" notice with a count.
  - It opens a list with, per deposit: guest name, phone, amount, booking date and time, when they
    paid, and the reason ("the guest's card is closed").
  - Note (main 2026-12-02): the list selects by deposit (refund_failed late payment), whatever the
    booking status: lapsed, or e.g. cancelled when the booking left awaiting_deposit another way
    before the payment came. Each row shows the booking status.
- **AC-2:**
  - From that list, staff can press **Refunded another way** with the same confirm step and the same
    result as BOOK-017: the status becomes `refunded_elsewhere`, a deposit_events row records who and
    when, there is no provider call, and the deposit leaves the list.
  - The booking stays lapsed and stays hidden everywhere else.
- **AC-3:**
  - The list is scoped to the signed-in user's restaurant, with the same permission as BOOK-017's action.
  - A lapsed deposit of another restaurant can't be listed or closed.
- **AC-4:**
  - When there are none, the notice is not shown.
  - Late-payment deposits in `refund_failed` with reason `other` are not listed while the sweep
    still retries them.
  - Once the sweep has given up (attempts ≥ LATE_REFUND_MAX_ATTEMPTS), they are listed with the
    reason "automatic refund gave up" and can be closed the same way (main 2026-12-02, after
    code review).

## UI Feedback States

- **Bookings page, one or more to refund:** a notice "N 位客人的訂金需要人手退款" with an Open action.
- **List, press Refunded another way → confirm:**
  - Success: the row disappears and a toast says "Marked as refunded".
  - Conflict (already closed by someone else): a toast "Already closed", and the row disappears on refresh.
  - Error: a toast "Couldn't save, try again", and the row stays.
- **None:** no notice.

## Scope

- **In:** the notice, the list, and the BOOK-017 action reachable from it for lapsed bookings; zh-HK / en; test ids.
- **Out:** messaging the guest; recording how the guest was repaid; showing lapsed bookings in the calendar or table.

## Explicitly Not Handled

- Lapsed deposits stuck in `refund_failed` with reason `other` that the sweep keeps failing for a long time (they stay automatic).
- A partial or split refund made in Stripe for a lapsed deposit: staff finish it in Stripe, as BOOK-014 rules.

## Open Questions

- none
