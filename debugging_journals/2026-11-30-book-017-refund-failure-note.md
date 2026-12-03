# 2026-11-30 BOOK-017: the refund failure reason could split from its state move

Review: `.claude-workspace/reviews/2026-11-30-book-017-code-review.md` (PR #245). Fixed in round R1 on
`feature/book-017-refunded-elsewhere`.

## Problems

- **F1/F5.** When the provider's read said a refund failed, the app made two separate database calls:
  `finishRefund` (the move to `refund_failed`), then `noteRefundFailure` (the closed-card reason). This
  happened in three places: the refund webhook settle, the sweep's re-read of a pending refund, and the
  create path's status read.
  - If the second call failed after the first committed, the deposit stayed `refund_failed` with no
    reason. Staff were then offered Retry on a closed card, and every Retry was a refund call that could
    not succeed.
  - The deposit returned to the caller was the row from before the note, so it said `other`. The staff
    answer and the late-refund log both read that stale row.
- **F4.** The note for EARLIER failed refunds seen in `listRefunds` ran before the refund call and after
  adopt, and it threw. A note error stopped the refund (the guest was not refunded) or failed the staff
  answer after the money had already moved.
- **F2.** The late-payment sweep's claim (097) re-claimed a deposit whose card was closed and called the
  provider again on every backoff step, up to the cap.
- **F8.** The UI hid Retry for a closed card, but the server still accepted it.
- **F6/F7 (nits).** `refundFailure` stayed set after the deposit left `refund_failed`. A finished
  Refunded-another-way save closed any open dialog, even one opened for another booking.
- **L1 (layout).** At 1280 px with the sidebar open, the desktop table needed 1083 px of minimum width
  but had 974 px. The actions column was cut off inside the card's `overflow-hidden`.
  - It hid the reason line and Refunded another way, and on other rows also Decline and the ⋯ menu.
  - The page-overflow audit reported 0, because the clipping happened inside a container.

## Root causes

- F1/F4/F5: the reason was added as a separate RPC so that no 097 function had to change. That turned
  one fact ("this attempt failed because the card is closed") into two writes. The second write was
  also made mandatory on paths where it should never gate money movement.
- F2: 097's claim predates the card flag; nothing told the sweep a retry is pointless.
- F8: the rule lived only in `depositRowActions` (the UI), not in the use case.
- L1: in a table using automatic layout, each column is at least as wide as its widest unbreakable
  content. Three things set the minimum width:
  - the new "Refunded another way HK$200" badge (215 px);
  - Confirm + Decline + ⋯ on one line, with no wrapping (187 px);
  - the 24 px horizontal padding on each of the 8 cells.

## Fix

- 098 `finish_booking_deposit_refund_with_failure`:
  - It runs the 097 finish (outcome `refund_failed`) and the 098 note in ONE transaction.
  - It returns the row after the reason, and it still stores a missing reason on a redelivery.
  - REVOKE from PUBLIC, anon and authenticated; GRANT to service_role. 097 is untouched.
  - `FinishRefundArgs.failure` routes the repository to it. The webhook, sweep and create paths pass the
    reason from their provider read.
- The note for earlier listed failures is best effort: a failure logs a warn line,
  `deposit.refund_failure_note_failed`.
- 098 redefines `claim_late_booking_deposit_refund_retries` (same signature, body verbatim plus
  `NOT refund_card_unavailable`). `noteLateRefundFailure` logs `deposit.late_refund_card_unavailable`
  once, at warn.
- `retryDepositRefund` returns conflict on `card_unavailable`: no attempt is started and no provider
  call is made. The route answers 409.
- `refundFailureOf` returns null outside `refund_failed`. `closeElsewhereFor(id)` closes only the dialog
  of the booking that was saved.
- L1, in the desktop table:
  - The deposit badge may wrap, and the status cell keeps an 11 rem floor so short badges stay on one line.
  - The actions cell has a bounded width (13 rem), and its buttons wrap.
  - Cells use px-2.
  - At 1280 px the minimum width is now about 929 px, inside the 974 px card.

## Prevention

- A fact read from the provider is written in the same transaction as the state move it explains. A
  write that only decorates other refunds never blocks a refund call.
- A UI-only guard on a money move is a finding: put the rule in the use case and test it at the route.
- A sweep that retries provider calls must exclude every state the provider has told us is permanent.
- Layout checks must include clipping inside containers (`overflow-hidden` / `overflow-x-auto`), not only
  page overflow. The R1 probe intersects each `[data-testid]` box with every overflow ancestor:
  `.claude-workspace/artifacts/evidence/2026-11-29-book-017/r1layout.mjs`.

Evidence: `.claude-workspace/artifacts/evidence/2026-11-29-book-017/`
- `r1-unit.log`, `r1-db-tests.log`: red then green;
- `r1-layout.jsonl` with screenshots before and after;
- `r1-gate.log`.
