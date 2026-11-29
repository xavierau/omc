---
id: reviews/2026-11-30-book-017-code-review
type: review
author: main (code-review on PR #245), recorded by dev (BOOK-017-R1)
mode: code-review
created: 2026-11-30
status: active
supersedes: null
item: BOOK-017
range: 1934855b..96c26255d74c7f32c5de070ca6174c0dc06bdbde
tree: /Users/xavierau/Code/js/whatsapp-crm--book-017
refs: [artifacts/2026-11-29-book-017-handoff, plans/2026-11-29-book-017-refunded-another-way, threats/2026-11-29-book-017-refunded-another-way]
---

# Code review: BOOK-017 "Refunded another way" (PR #245)

Money path: who still owes a guest a deposit. Findings from the `/code-review` of PR #245 and the
main thread's rulings (brief BOOK-017-R1, 2026-11-30). Fixed in round R1 on the same branch.

## Findings

### F1 (important): the closed-card reason is written by a separate RPC after the state move
The refund webhook settle (`handle-payment-event.ts` onRefundEvent), the sweep pending re-read
(`redrive-stalled-refunds.ts` reread) and the create path status read (`issue-refund.ts`) call
`finishRefund` and then `noteRefundFailure` as two RPCs in two transactions. If the note fails after
the move commits, the deposit is refund_failed with no reason: staff are offered Retry on a closed
card (a refund call that cannot succeed), and a redelivery cannot repair it on every path.
**Ruling:** when a refund attempt is settled as failed from a provider read, its failure reason and
the deposit's card-unavailable flag are written in the SAME transaction as the move (098; 097 is
merged and never edited). REVOKE/GRANT service_role.

### F2 (important): the late-refund sweep retries a deposit whose card is closed
`claim_late_booking_deposit_refund_retries` (097) re-claims every late-payment refund_failed deposit
under the cap, including one whose refund failed with card_unavailable. The provider refuses every
new refund of that charge, so each retry is a refund call that cannot succeed.
**Ruling:** redefine the claim in 098 (CREATE OR REPLACE, same signature, rest of the body verbatim)
to skip deposits whose card is unavailable; log once at warn `deposit.late_refund_card_unavailable`
with depositId when the failure is settled for a late_payment deposit. Staff closing a lapsed
late-payment deposit stays out of scope (owner question raised separately); no button there.

### F3 (important, no code change): 098 columns read by the app code
STAFF_COLUMNS and DEPOSIT_COLUMNS select `refund_card_unavailable`; app code deployed before 098 breaks
the staff bookings list and the deposit webhooks.
**Ruling:** no code change. 097 and 098 ship in the same release and the staff list already embeds
booking_deposits from 097, so the coupling is unchanged. Record in the PR body and the handoff:
"Release order: apply 097 then 098 BEFORE deploying the app code; the staff bookings list and the
deposit webhooks read 098 columns." Remove the `?` optional on the row type field where the column
is always selected (types say what PostgREST returns).

### F4 (important): a failing note blocks or fails the refund
The note for EARLIER failed refunds seen in `listRefunds` runs before the create (`issue-refund.ts`
~line 119) and after adopt (~line 112) and throws on error, so a note failure stops the provider
refund call (the guest is not refunded) or fails the staff response after the money moved.
**Ruling:** those two notes become best effort: catch, log warn `deposit.refund_failure_note_failed`,
never block or fail the refund call or the staff response.

### F5 (important): the returned deposit is stale
`finishRefund` returns the row from before the note, so the deposit a caller gets back (staff
response, late-refund log check) says refundFailure 'other' on a closed card.
**Ruling:** the returned deposit is the row AFTER the reason is set (follows from F1).

### F6 (nit): refundFailure outlives refund_failed
`refundFailureOf` returns card_unavailable for any status once the flag is set (e.g. refunded_elsewhere,
or refunded after a later success).
**Ruling:** refundFailure is non-null only while status = refund_failed; update the BookingDepositView
doc and tests.

### F7 (nit): saving one dialog clears another
The Refunded another way save sets `elsewhere` to null unconditionally; a dialog opened for another
booking while the save was in flight is closed.
**Ruling:** `setElsewhere((cur) => (cur?.booking.id === booking.id ? null : cur))`; test it.

### F8 (nit): the server accepts Retry on a closed card
The UI hides Retry for card_unavailable but `retryDepositRefund` begins a new attempt and calls the
provider anyway; the UI comment "The server re-checks every move" is not true for this.
**Ruling:** the server refuses Retry when refundFailure is card_unavailable: conflict with the current
status, no beginRefund, no provider call; the route answers 409.

### L1 (layout): the action cell clips at 1280 px
At 1280 px the desktop bookings table (`bookings-table.tsx`, container `overflow-hidden`) clips the
action column: in `artifacts/evidence/2026-11-29-book-017/walk017-2-failed-en-1280.png` the reason line
and the "Refunded another way" button are cut at the right edge, also on pre-existing refund_failed
rows. The page-overflow audit reported 0 because the container hides it.
**Ruling:** every action and the reason line fully visible at 1280 and 1440 px with the app sidebar
open, nothing hidden; verify with the ui-layout-audit script including clipping/occlusion checks on
`[data-testid]` elements, screenshots at 1280 / 1440 (en + zh-HK) and 390.

## Outcomes
Filled by round R1: see `artifacts/2026-11-30-book-017-r1-handoff` and the PR #245 comment.
