---
id: artifacts/2026-12-02-book-022-day-view-table-impl
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-022-calendar-day-view-table, plans/2026-12-02-book-022-calendar-day-view-table, specs/2026-12-02-book-019-seated-slot-limit, reviews/2026-12-02-book-022-code-review, artifacts/evidence/2026-12-02-book-022/walk-log, artifacts/2026-12-02-book-022-handoff]
---
# BOOK-022 implementation: calendar Day view and the staff-only Table

Stage: POC (repo not mature; no `WT_STAGE`). Tree `whatsapp-crm--book-022`, branch `feature/book-022-day-view-table`,
base c2e6907c (BOOK-019 PR #252 head). Merges after BOOK-019; migration 102 applies after 099–101.

## Table (spec AC-1–AC-3)
- **Migration 102** `supabase/migrations/102_booking_table_label.sql`: `booking_requests.table_label text NULL CHECK (char_length(table_label) <= 20)`;
  `confirm_booking_change` redefined (085's signature, grants, behaviour) so the confirmed change request gets
  `COALESCE(change.table_label, original.table_label)` (review finding 1, main's ruling); DB test
  `src/infrastructure/supabase/__tests__/book022-table-change.db.test.ts`. Not in 095's edit_version list: a table change never
  makes an open edit form stale.
- **Domain** `src/domain/services/booking-table.ts`: `parseTableLabel` (trim, '' / null clears, ≤ 20 characters as
  Postgres counts them), `sameTable` (trimmed, case-insensitive, "T1+T2" as written), `tableClash` (other counted
  bookings — pending, confirmed, awaiting_deposit — on the same date with the same table whose stays overlap; a booking
  and its change request are one party). The stay is BOOK-019's: `stayOf` / `staysOverlap`, added to
  `src/domain/services/seated-guests.ts`, which `slotLoad` now uses too (one owner of "stay").
- **BOOK-020**: the clash and the capacity day's `tableMinutes` use `hoursOn(hours, date)`, so a special date's own dining
  time applies on that date.
- **Use case** `src/application/booking/set-booking-table.ts`, route `PATCH /api/dashboard/bookings/[id]/table`
  (`staffContext()` guard as the staff edit; restaurant only from the session; reads and the UPDATE scoped by it in
  `staff-booking-repository.ts` `listTablesOn` / `setTable`, staff-visible rows only). Answers: 200 `{saved: true, booking}`;
  200 `{saved: false, clashes}` (nothing saved; resend with `confirmClash: true` = Save anyway); 400 `fields.table`
  invalid / too_long; 404; 409 booking_off. No event row, no message.
- **Read model**: `table_label` in `STAFF_COLUMNS` only, mapped to `BookingRequest.tableLabel` (dashboard reads).
  Absence tests (`src/application/__tests__/booking-table-guest-absence.test.ts`): WhatsApp message builders and a
  staff decision's send, the AI assistant's `list_my_bookings` / `propose_booking_cancel` and the booking skill, the
  PAP status view, poppy.json and the OpenAPI document (no `table` property anywhere), the /b view and guest reads.
- **UI** `src/components/dashboard/bookings/booking-table-control.tsx`: `TableControl` (Set / Change inline: input,
  Save, Cancel, 20-character inline error, clash warning "T3 is also booked 19:00 for 陳生 (4)" with Save anyway /
  Cancel, "Table saved" toast, "gone" toast) on the booking detail row (`booking-row.tsx`, also the Day view's
  detail) and Today; `TableBadge` on the Table view (desktop party cell, phone card).
  `saveTable` joins `StaffBookingContext` (`use-staff-booking.ts`), `saveBookingTable` / `tableSaveOutcome` in
  `staff-booking-api.ts`.

## Day view (spec AC-4–AC-7)
- **View wiring**: `day` in `BOOKINGS_VIEWS` (Today | Calendar | Day | Table), `?view=day`, one query per date
  (`fetchRange`), `DayNav` prev / next day / Today (`bookings-toolbar.tsx`), `openDay` (`use-bookings-page.ts`). A
  month cell's date number opens the Day view (`calendar-month-grid.tsx`; the rest of the cell still selects the day
  for the panel), and the day panel has a "Day view" button (`calendar-day-panel.tsx`; the phone path). The header
  toggle sizes to its labels on desktop and drops icons below sm so four fit at 390.
- **Geometry** `day-view-layout.ts` (pure): visible ranges = each period (first booking time to the last slot's end)
  ∪ each booking's stay; the rest collapses to a 20 px gap; a 32 px header strip above each period; a slot line per
  slot time; hour marks outside periods; blocks laid out by overlap clusters (first free column), `columns` = most side
  by side. One slot ≥ 40 px.
- **Component** `bookings-day-view.tsx`: bands and headers (drawn under the blocks, review finding 4) from the capacity API's day (`periodsOn`, special dates
  included) with the capacity numbers (period guests or guests / meal limit; slot guests / slot limit under each time
  when a per-slot limit is set: BOOK-019's seated count, no new counting); blocks with time, name, party, status,
  table, coloured by status; blocks never narrower than 72 px (`MIN_BLOCK_PX`) (more scroll sideways, the axis stays); click → the
  booking's detail row with all its actions; "Show cancelled" (cancelled, declined, no-show; lapsed / unverified never
  listed); "Closed today" (special date or weekday without periods) with any staff bookings still drawn; "No bookings
  yet"; loading and error + Retry while the capacity read is pending or failed; summary line counts deposit holds.
  The capacity day body gains `tableMinutes` / `slotMinutes` (`application/booking/booking-capacity.ts`).

## Decisions taken here
- Clash is computed only when the booking itself is counted (a cancelled booking holds no table) and never when
  clearing.
- A clash answers 200 `saved: false` rather than 409: it is a warning, and a 4xx put a failed request in the console.
- Today edits the table inline (same control as the detail row), not via a popover.
- Month click: date number + day-panel button, not the whole cell (escalated to team-lead; reversible).

## Tests
- Domain: `booking-table.test.ts` (AC-1 parse, AC-3 clash incl. 不限 one slot, trim/case, "T1+T2", non-counted, other
  dates, change pair), `seated-guests.test.ts` unchanged and green.
- Route: `bookings-table.test.ts` (scope, roles, 20 chars, clear, clash + Save anyway, 不限, mode off, other tenant).
- UI: `book022-day-view-table-ui.test.tsx`, `day-view-layout.test.ts` (bands, gaps, off-grid, side by side, 不限,
  midnight cap, 300 bookings < 50 ms), `bookings-screen.test.tsx` (4 views).
- Gate: `evidence/2026-12-02-book-022/gate-r1.log`, `gate-r2.log`.
- Walk: `evidence/2026-12-02-book-022/walk-log.md`.
