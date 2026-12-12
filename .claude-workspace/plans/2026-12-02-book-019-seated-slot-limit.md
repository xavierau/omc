---
id: plans/2026-12-02-book-019-seated-slot-limit
type: plan
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-019, specs/2026-12-02-book-019-seated-slot-limit]
---

# Plan: Per-time-slot limit counts guests still seated (BOOK-019)

## Objective
Spec AC-1..AC-6. Learn-question: does a seat-based slot limit stop over-booking without refusing
bookings a restaurant would take? We learn it from the owner's walk, and later from Bicho if they set a dining time.

## Context
- Stage POC. Base `origin/develop` 8d771f4a, which already has BOOK-014/017; migrations 097 and 098 are merged and are never edited. Next migration: **099**.
- Rule today, in two copies that must stay equal:
  - SQL `booking_room_refusal` (097:230-283; exact `booking_time = p_time`);
  - TS `roomFor` / `slotGuests` (`domain/services/booking-room.ts:95-130`).
- Callers:
  - SQL: `insert_booking_request_if_room`, `promote_agent_booking_with_room`, `promote_agent_booking_to_deposit`, all through `roomCheckFor` (`booking-room.ts:133`).
  - TS views: `resolve-booking-link.ts:130-150`, `agent-booking-rules.ts:132-164`, `get-agent-availability.ts:96-143`, `create-agent-booking.ts:273-282`, `recheck-agent-bookings.ts:61-70`, `staff-booking-rules.ts:56-81` (also fix the stale `OwnSlot` comment at :36), `booking-capacity.ts:126`, `booking-over-limit.ts:41`, `booking-hours.ts:95 suggestTimes`.
- Dining time: `bookingHours.tableMinutes` 90|120|150|180|null (`booking-hours.ts:29`).

## Domain model
- Pure function `seatedAt(bookings, at, tableMinutes)`: the sum of party sizes with `time ≤ at < time + d`.
- When `tableMinutes` is set, the slot check for a request [T, T+d) is the maximum of `seatedAt` over T and every counted booking start in (T, T+d). When it is null, it is today's exact-time sum.
- Minutes are counted from 00:00 and the stay is capped at 24:00, so nothing wraps past midnight. Postgres `time + interval` wraps, so don't use it.
- The SQL mirrors the same rule: 099 redefines `booking_room_refusal` with a `p_table_minutes` argument, plus `booking_guest_counts` if the calendar needs it. Keep the same lock and status list. REVOKE/GRANT service_role.

## Tasks
1. `seatedAt` / `slotRoom` domain + property tests (fast-check: max-overlap equals a brute-force minute scan; midnight cap; null = exact-time).
2. Wire `roomFor` / `fitsFor` / `suggestTimes` and every caller listed above to pass `tableMinutes`.
3. Migration 099 + an SQL/TS parity test on the scratch DB (the same fixtures give the same refusal).
4. Staff calendar per-slot count = `seatedAt` at each slot when d is set.
5. Settings hints (AC-6), zh-HK and en; the test ids stay.
6. Kanban: BOOK-018 (late-payment closed card, planned), BOOK-019 (this), BOOK-020 (spec only).
7. Real walk on the local stack: set d = 90 and perSlot = 8, book 12:00 for 4 and 12:30 for 4, then:
   - /b at 13:00 for 2 is full and suggests 13:30;
   - the agent availability agrees;
   - the staff calendar shows 8 at 12:30.
   Evidence and a PR into develop.

## Wiring
Migration 099 · every caller in Context · i18n hints · kanban · testid registry (unchanged ids, verify only).

## Acceptance
Spec AC-1..AC-6 reachable on /b, PAP availability and the staff calendar per task 7; the parity test is green; `/code-review` on the RPC diff (capacity = data-loss-adjacent: over-selling seats).

## Performance budgets
- The refusal check stays one RPC under the existing lock: p95 ≤ 50 ms for ≤ 300 bookings per date.
- /b slot list: no extra query (reuses the bookings already loaded per date).

## Out of scope
Spec Explicitly Not Handled; BOOK-020.

## Risks & open questions
- Release coupling: develop carries the unreleased deposits (097/098), so BOOK-019 can only reach production together with them, or with a separate decision. Owner question raised at dispatch.
