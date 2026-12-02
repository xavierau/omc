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

Run: `/code-review high c2e6907c..HEAD` from the BOOK-022 dev, forked execution (agent `a119cc88e49015dbe`, finished),
on the backend + UI commits (85265e35, 35f468f0). 8 candidate findings, 1 important + 7 nits. Each was checked by
hand against the code before acting. Fixes are in the review-fix commit after 3caaec83.

| # | finding (short) | sev | verified? | disposition |
|---|---|---|---|---|
| 1 | Confirming a change request loses the Table: the new row is inserted without it and `confirm_booking_change` (085) cancels the original that holds it | important | yes: 085:76-91 confirms the change row and cancels the original; nothing copies `table_label` | **fixed**: migration 102 adds a BEFORE INSERT trigger `booking_change_inherits_table` (a row with `replaces_booking_id` and no table takes its original's, same restaurant). Proven on the isolated stack: `evidence/2026-12-02-book-022/trigger-check.sql` / `.log` (change row inserted with T3; after `confirm_booking_change` the confirmed 20:00 row has T3; a change row given its own table keeps it; rolled back) |
| 2 | False clash between a booking and its own change request | nit | yes: `tableClash` excluded only `b.id === booking.id` | **fixed**: the pair is one party both ways (`samePartyAs`); `listTablesOn` selects `replaces_booking_id`; domain test "a booking and its change request are one party" |
| 3 | Blocks one slot tall while the capacity read is loading or after it failed (dining time came from it) | nit | yes: `tableMinutes` fell back to null | **fixed**: the Day view draws nothing until the capacity day for that date has loaded ("Loading…", `bookings-day-loading`); a failed read shows "Couldn't load bookings" + Retry (`bookings-day-error`, reloads the capacity). `useCapacityDay` now records a failed read per date (`loadFailed`). Render tests |
| 4 | A period header covers the middle of a block whose stay crosses the period start and catches its clicks | nit | yes (the walk's off-grid 16:10 block under 晚市's header) | **fixed in part**: the header is `pointer-events-none`, so clicks reach the block. It stays drawn above the block so the period name and total stay readable (with blocks on top, a full-width block hid the whole header in the walk). Only a block starting under ~40 px before a period start loses its text lines; accepted |
| 5 | Day view summary leaves out diners' deposit holds, so its guest total can be lower than the Calendar's | nit | yes: `DaySummaryLine` got no `heldGuests` | **fixed**: the screen passes `holds[date]`; render test (4 + 6 held = 10 guests) |
| 6 | A month-day click selects the day for the side panel; only the date number opens the Day view (spec AC-4: "Clicking a day in the month view opens it") | nit | yes, deliberate | **kept, escalated**: a whole-cell click would make the day panel (its Capacity stop switches and Add) unreachable on desktop. The date number opens the Day view (Google-Calendar style) and the day panel gains a "Day view" button (also the phone path). Raised to team-lead as a decision |
| 7 | Saving a table on a booking that is gone closes the editor silently | nit | yes: `not_found` only refetched | **fixed**: toast `table_gone` ("This booking changed or was removed. The table was not saved." / 「這個訂座已更改或已移除，枱號未儲存。」), warning style, then the list reloads |
| 8 | No BOOK-022 entry in `.claude/kanban.json` | nit | yes | **fixed**: BOOK-022 added under review with its artifacts and the PR |

Also found by the walk (not the review) and fixed in the UI commit before the review ran: a 409 clash answer logged a
failed request in the console (clash now answers 200 `{saved: false, clashes}`); the 4-view toggle clipped "Calendar"
in English at 1280 and 390 (desktop toggle sizes to its labels, phone drops the icons); the phone date label truncated.
