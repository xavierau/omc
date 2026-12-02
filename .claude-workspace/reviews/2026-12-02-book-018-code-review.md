---
id: reviews/2026-12-02-book-018-code-review
type: review
author: /code-review high (fork launched by dev book018-dev; its result went to main, which relayed it), recorded by dev
mode: code-review
created: 2026-12-02
status: active
supersedes: null
item: BOOK-018
range: 8d771f4a..b00db61c
fixed_in: 895279ae
---

# BOOK-018 /code-review (money path) — findings and fixes

8 findings on b00db61c, as relayed by main 2026-12-02; main ruled "fix all of them". All fixed in 895279ae.

| # | Severity | Finding | Fix | Test / evidence |
|---|---|---|---|---|
| 1 | important | bookings-screen.tsx: the notice and list lived inside BookingsOn, so with bookings off nobody saw money owed | `useHandRefunds`, the notice and the list mount in `BookingsScreen` above the mode branch; BookingsOff shows the notice above its panel | walk `walk018-r1-4-off-zh-*`, `walk018-r1-6-off-zh-390-close-*` |
| 2 | important (scope ruling) | late_payment refund_failed deposits the sweep gave up on (attempts >= LATE_REFUND_MAX_ATTEMPTS) stayed invisible and unclosable | `LATE_REFUND_MAX_ATTEMPTS` moved to the domain with `handRefundReasonOf` (card_unavailable / gave_up); list query `.or(card_unavailable, attempts >= cap)`; 101 adds `booking_deposit_late_refund_max_attempts()` (= 5) and widens the move to those rows only; partial index on refund_failed late payments; reason line "automatic refund gave up"; spec AC-4 copied from main | app: gave-up listed + closable, below cap refused, further sweep claims nothing; DB: 'other' below cap refused + claimed, at cap moves + never claimed, sweep vs move disjoint for attempts 1..6, SQL cap = TS cap (also a static contract test) |
| 3 | minor | list not reloaded with the page | `reload` joins `refetchAll`; reload on window focus | code; focus not walked (headless) |
| 4 | minor | double-click on confirm could POST twice | `runOnce` with a ref guard | `book018-hand-refunds-ui` runOnce test |
| 5 | minor | `fetchHandRefunds` cast the payload | `parseHandRefund` validates each element (status/reason by exhaustive Records), drops invalid ones | parse test (8 malformed shapes) |
| 6 | minor | a 404 read "Already closed" | 404 and errors read "Couldn't save, try again"; only 409 is "Already closed" | mapper test |
| 7 | minor | new test ids not in the registry | row added to `.claude-workspace/ui-map/testid-registry.md` | — |
| 8 | minor | no kanban entry | BOOK-018 added to review (expect a merge conflict with BOOK-019's branch; keep one entry) | — |

Also from main's ruling on the escalation (same round): the list selects by deposit whatever the booking
status, each row shows the booking status (`bookings-hand-refund-row-<id>-booking-status`), spec note under AC-1.

Found by the walk, not the review: the page toast rendered under the list's backdrop; the answer is now a
status line inside the list (`bookings-hand-refund-status`, done / closed / failed).
