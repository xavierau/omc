---
id: plans/2026-12-02-book-022-calendar-day-view-table
type: plan
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-022, specs/2026-12-02-book-022-calendar-day-view-table]
---

# Plan: Calendar day view and table field (BOOK-022)

Learn-question: do testers run a service from the day view with tables written on it, or still use
paper? We learn it from the testers on a preview or local walk.

Base: the BOOK-019 branch head, for the seated counts in AC-7. The PR goes into develop after BOOK-019
merges, or is retargeted. Migration **102** (099–101 are in flight).

1. Migration 102: `booking_requests.table_label text NULL CHECK (char_length <= 20)`. The staff update
   path or RPC sets it. Read models carry it; it is never in any guest-facing DTO (booking page,
   agent, PAP, poppy, message builders): a test asserts it's absent.
2. Domain: `tableClash(bookings, booking, tableMinutes, interval)`. Same stay rule as BOOK-019,
   trimmed and case-insensitive. Unit tests.
3. Dashboard route: PATCH the table (same auth as edit, restaurant-scoped query), returning the clash
   list. Warn, then save with confirm.
4. UI: Table input in the edit form, Today and the table-view row. Day view component in the calendar:
   period bands from `periodsOn`, slot lines, collapsed gaps, duration blocks with a side-by-side
   overlap layout, "Show cancelled" toggle, period totals from the capacity service. Month-day click
   opens it. zh-HK/en, test ids and registry.
5. Real walk on the local stack with screenshots at 1280 and 390 px: a day with lunch and dinner,
   overlapping bookings, a table clash warning, and an off-grid staff booking.

Wiring: calendar view switcher + month click, booking detail actions, Today row, i18n, testid registry,
kanban BOOK-022.
Budget: the day view is one query per date, rendering ≤ 300 bookings in < 200 ms.
