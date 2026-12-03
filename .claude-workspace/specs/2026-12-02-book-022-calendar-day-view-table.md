---
id: specs/2026-12-02-book-022-calendar-day-view-table
type: spec
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-022, kanban:BOOK-004, kanban:BOOK-005, kanban:BOOK-013, kanban:BOOK-019]
---

# PRD: Calendar day view and a table on each booking (BOOK-022)

## Problem Statement

Tester feedback (via owner 2026-12-02): "they wanna a 'day' view in calendar so they can see who book
what time in the day. also they wanna a assign table field. we don't have layout but they still want
to assigning a table to those booking. so they can have a holistic view".

The calendar has month and table views (BOOK-004/005), and Today is a sorted list (BOOK-013). There
is no table on a booking.

Owner rulings 2026-12-02:
- 1b: free-text table field, "since tables can always combine and split when needed".
- 2: "just like normal calendar day view but need to the meal timeslot into account".
- The other points take the defaults: a clash warns but doesn't block, any staff member can assign,
  and the table is never shown to guests.

## User Stories

**Story 1** ("assign table field"): as staff, I want to write a table on a booking, so the team
knows where each party sits.

- **AC-1:**
  - Every booking (any channel) gets an optional **Table** field: free text, trimmed, at most 20
    characters, for example "T1", "T1+T2", "Bar 2".
  - Any staff member who can edit a booking can set, change or clear it from:
    - the booking's detail or edit form;
    - the day view;
    - Today.
  - It is saved with no message to the guest.
- **AC-2:**
  - The table shows on the booking row (table view), in Today, and in the day view.
  - It is never shown to the guest on any channel: booking page, WhatsApp messages, the AI
    assistant, personal agents or poppy.json.
- **AC-3:**
  - When saving a table that another counted booking on the same date already has, and their stays
    overlap, staff see a clash warning naming that booking's time and guest. They can still save.
  - "Same table" compares after trimming, ignoring case.
  - "Stay" is booking time to time + dining time, or that one slot when dining time is 不限.
  - Combined tables ("T1+T2") are compared as written, with no splitting.

**Story 2** ("a 'day' view in calendar so they can see who book what time in the day … holistic
view"): as staff, I want a day view of the calendar, so I can see the whole service at a glance.

- **AC-4:**
  - The calendar gets a **Day** view next to the existing views, with previous / next / today
    navigation. In the month view, clicking a day's date number opens it, and the selected
    day's side panel has an "Open day view" action. Clicking the rest of the cell still selects
    the day for the side panel, as today (main 2026-12-02, after code review).
  - The time axis runs down the side, like a normal calendar day view.
- **AC-5:**
  - The axis shows the day's meal periods (from that day's booking hours, special dates included)
    as labelled bands, for example 午市 12:00–15:00 and 晚市 18:00–22:00, with a line at each slot
    time.
  - Hours outside any period are collapsed to a thin gap, unless a booking falls there; staff can
    create off-grid bookings.
- **AC-6:**
  - Each counted booking is a block from its time to time + dining time, or one slot tall when
    dining time is 不限.
  - The block shows guest name, party size, status and table.
  - Overlapping blocks sit side by side.
  - Clicking a block opens the existing booking detail with its actions.
  - Cancelled, declined and no-show bookings are hidden by default behind a "Show cancelled" toggle;
    lapsed bookings are never shown.
- **AC-7:**
  - Each period band shows its guest total. Where per-slot or per-meal limits are set, it shows the
    same numbers as the existing capacity view (BOOK-019's seated count when a dining time is set).

## UI Feedback States

- **Table saved:** the value appears on the row or block, and the toast reads "Table saved".
- **Table clash:** an inline warning "T3 is also booked 19:00 for 陳生 (4)", then Save anyway / Cancel.
- **Table too long:** an inline error showing the 20-character limit.
- **Day view, no periods that day (closed):** an empty state "Closed today", plus any staff bookings that exist.
- **Day view, no bookings:** the period bands with "No bookings yet".
- **Loading or error:** the same patterns as the other calendar views.

## Scope

- **In:**
  - the Table field;
  - showing it in the table view, Today and the day view;
  - the clash warning;
  - the Day view;
  - zh-HK / en copy;
  - test ids;
  - the staff API (dashboard routes) carrying the table.
- **Out:**
  - a table list or floor plan in settings;
  - drag and drop to move bookings or tables;
  - seat counts per table;
  - automatic table suggestions.
- **Future:** a table list with seats and a grid by table (owner chose the free-text field for now).

## Explicitly Not Handled

- Table history: who changed it and when.
- Splitting "T1+T2" into separate tables for the clash check.
- A table on a booking created by the guest is set by staff afterwards; guests never choose one.
- Week view.

## Open Questions

- none
