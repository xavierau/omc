---
id: reviews/2026-12-02-book-022-code-review
type: review
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-022-calendar-day-view-table, plans/2026-12-02-book-022-calendar-day-view-table, artifacts/2026-12-02-book-022-day-view-table-impl]
---
# BOOK-022 /code-review high (c2e6907c..35f468f0)

Run: `/code-review high c2e6907c..HEAD` from the BOOK-022 dev (its report also reached main, whose rulings decide 1, 3, 4, 6, 7), forked execution (agent `a119cc88e49015dbe`, finished),
on the backend + UI commits (85265e35, 35f468f0). 8 candidate findings, 1 important + 7 nits. Each was checked by
hand against the code before acting. Fixes are in cfc108bb and, after main's rulings (2026-12-02), the round-2 commit after the develop merge f26a53ed.

| # | finding (short) | sev | verified? | disposition |
|---|---|---|---|---|
| 1 | Confirming a change request loses the Table: the new row is inserted without it and `confirm_booking_change` (085) cancels the original that holds it | important | yes: 085:76-91 confirms the change row and cancels the original; nothing copies `table_label` | **fixed per main's ruling**: migration 102 redefines `confirm_booking_change` (085's signature, grants and behaviour kept; one added line) so the confirmed row gets `COALESCE(change.table_label, original.table_label)`. A first fix used a BEFORE INSERT trigger copying the table onto the change row (`evidence/…/trigger-check.sql` / `.log`, superseded); main ruled for the function, so the trigger is gone. DB test `src/infrastructure/supabase/__tests__/book022-table-change.db.test.ts` on the isolated stack built from migrations 001–102: original T3 → confirmed change has T3, original cancelled; a change's own table kept; another restaurant can't confirm; grants service_role only (`evidence/…/table-change-db.log`, with 085's `agent-booking-changes.db.test.ts` green) |
| 2 | False clash between a booking and its own change request | nit | yes: `tableClash` excluded only `b.id === booking.id` | **fixed**: the pair is one party both ways (`samePartyAs`); `listTablesOn` selects `replaces_booking_id`; domain test "a booking and its change request are one party" |
| 3 | Blocks one slot tall while the capacity read is loading or after it failed (dining time came from it) | nit | yes: `tableMinutes` fell back to null | **fixed** (ruling's fallback): the bookings payload carries no dining time or interval (only the capacity day does, and the bands need it anyway), so the Day view holds the timeline until the capacity day for that date has loaded ("Loading…", `bookings-day-loading`) and a failed read shows "Couldn't load bookings" + Retry (`bookings-day-error`). Render tests; walk check "capacity read failed" forces the Thu 3 Dec read to fail (CDP Fetch): no blocks, error + Retry, Retry draws the day (`10-day-capacity-error-*`) |
| 4 | A period header covers the middle of a block whose stay crosses the period start and catches its clicks | nit | yes (the walk's off-grid 16:10 block under 晚市's header) | **fixed per main's ruling**: the headers render under the blocks (before them in the DOM, no z-index, no pointer-events trick), so a block crossing a period start is whole and takes the click there. Render test; walk check "a block crossing a period start…" (elementFromPoint inside 晚市's header strip hits the 16:10 block). Trade-off seen in `02-day-view-*`: when such a block is the only column, it hides that period's header (name and total) for that day |
| 5 | Day view summary leaves out diners' deposit holds, so its guest total can be lower than the Calendar's | nit | yes: `DaySummaryLine` got no `heldGuests` | **fixed**: the screen passes `holds[date]`; render test (4 + 6 held = 10 guests) |
| 6 | A month-day click selects the day for the side panel; only the date number opens the Day view (spec AC-4: "Clicking a day in the month view opens it") | nit | yes, deliberate | **kept, as main ruled**: the date number opens the Day view, the cell body selects the day, the day panel has the "Day view" button (`booking-day-open-day-view`); spec AC-4 copied from the main checkout |
| 7 | Saving a table on a booking that is gone closes the editor silently | nit | yes: `not_found` only refetched | **fixed**: toast `table_gone` in the staff-action pattern, en "This booking changed or no longer exists. The table was not saved.", zh-HK「這個訂座已更改或已不存在，枱號未儲存。」, warning style, then the list reloads |
| 8 | No BOOK-022 entry in `.claude/kanban.json` | nit | yes | **fixed**: BOOK-022 added under review with its artifacts and the PR |

Also found by the walk (not the review) and fixed in the UI commit before the review ran: a 409 clash answer logged a
failed request in the console (clash now answers 200 `{saved: false, clashes}`); the 4-view toggle clipped "Calendar"
in English at 1280 and 390 (desktop toggle sizes to its labels, phone drops the icons); the phone date label truncated.
