---
id: specs/2026-12-02-book-019-seated-slot-limit
type: spec
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-019, kanban:BOOK-010, kanban:BOOK-009, kanban:BOOK-020]
---

# PRD: Per-time-slot limit counts guests still seated (BOOK-019)

## Problem Statement

The per-time-slot limit (每個時段最多, `bookingHours.limits.perSlot`) counts only guests whose booking
starts at exactly that time (`booking_room_refusal`, 097:261-264; `slotGuests`, booking-room.ts:95).
A 12:00 table of 4 never counts at 12:15 or 13:00, so a restaurant can be sold more seats than it has.
Dining time (每枱用餐時間, `bookingHours.tableMinutes`) exists but is display-only.

Owner rulings 2026-12-02:
- "1a that will make it more realistic": count guests still seated.
- "per time slot. use this time slot. so that in each for this slot we should has max ppl": reuse
  每個時段最多 as the seat limit, checked at every slot time. No new field.
- Defaults accepted:
  - 不限 (no dining time) keeps today's arrival counting.
  - One dining time for every party.
  - Booked times only: no check-in or departure tracking.
  - Overlap is counted by clock time across meals.

Production 2026-12-02 (read-only): one restaurant (Bicho) has limits (perSlot 100, perMeal 100) and
no dining time, so no live restaurant changes behaviour on release.

## User Stories

**Story 1** ("count guests still seated … in each for this slot we should has max ppl"): as a
restaurant with a dining time and a per-time-slot limit, I want each slot to count everyone still at
a table, so online bookings never exceed my seats.

- **AC-1 (occupancy):**
  - Given dining time d is set and a counted booking at time T for p guests on date D.
  - Then p counts as seated at every slot time S on D with T ≤ S < T + d.
  - "Counted" means the statuses the limits count today: pending, confirmed, awaiting_deposit.
  - This applies whether T is on the slot grid or not.
  - It applies across meals: a 14:30 booking with d = 120 counts at a 16:00 dinner slot.
- **AC-2 (a booking must fit its whole stay):**
  - Given dining time d and per-slot limit L.
  - When a guest on the booking page, WhatsApp AI assistant or personal-agent API asks for time T with p guests.
  - Then it is refused as full unless seated + p ≤ L at every moment of its stay [T, T + d) on D.
    Seats only change when a booking starts or ends, so this means checking at T and at the start of
    every counted booking inside (T, T + d). It is the same as checking each slot time when every
    booking is on the grid; staff can create off-grid bookings, and those count at their own times.
  - The check runs in the same atomic step as today's insert, so two requests for the last seats
    cannot both succeed.
- **AC-3 (no dining time = unchanged):**
  - Given dining time is 不限.
  - Then the per-time-slot limit counts arrivals at exactly that time, as today.
  - Every channel's result is identical to the current release.
- **AC-4 (per-meal unchanged):**
  - The per-meal limit (每餐最多) still sums guests whose booking time falls in that meal's period, whatever the dining time.
  - A request must pass both limits.
- **AC-5 (every channel agrees):** for the same date, time and party size, all of these give the same
  fits/full answer under AC-1 to AC-4:
  - the booking page's slot list and largest party per slot;
  - the WhatsApp AI assistant's proposal check;
  - personal-agent availability and create;
  - suggested alternative times, which only offer times that fit their whole stay;
  - the staff over-limit warning;
  - the staff calendar's per-slot guest count.
  - Staff can still confirm or add bookings over the limit, as today.
- **AC-6 (settings copy):**
  - The 每枱用餐時間 hint no longer says "只作顯示，不會影響其他訂座". It says that, when a per-time-slot
    limit is set, a table counts as taken for this long.
  - The 每個時段最多 hint says it counts guests seated at that time when a dining time is set, and
    guests arriving at that time when it is 不限.
  - Both in zh-HK and en.

## UI Feedback States

- **Booking page, slot full because earlier tables are still seated:** the same 已滿 (full) state and
  suggested times as today's full slot. No new wording.
- **Booking page, party too big for a slot's remaining seats:** the same largest-party behaviour as
  today, using the seated count.
- **WhatsApp AI assistant / personal agent asks for a full time:** today's full reply or refusal, with
  suggestions that fit the whole stay.
- **Staff creates or confirms a booking over the seat limit:** today's over-limit warning. The number it
  shows is the seated count. Staff can continue.
- **Settings save:** unchanged. The new hints are visible beside both fields.

## Scope

- **In:**
  - Seated counting for the per-time-slot limit when a dining time is set (AC-1, AC-2).
  - Identical behaviour across every channel and the staff views (AC-5).
  - The two hint texts (AC-6).
  - Atomicity under concurrent requests.
- **Out:** a separate arrivals-pacing limit, table assignment, per-party dining times.
- **Future:** special-date overrides of dining time and limits (BOOK-020).

## Explicitly Not Handled

- A stay that runs past midnight does not count on the next date.
- Actual check-in ("Arrived") or early departure does not free seats; only booked time plus dining time counts.
- Bigger parties staying longer.
- Seats wasted by table size (a party of 2 at a 4-seat table counts as 2).
- No notice to restaurants: none on production combines a limit with a dining time (checked 2026-12-02).
- Bookings already over the limit when a restaurant sets a dining time stay as they are; only new requests are checked.

## Open Questions

- Exact zh-HK / en wording of the two hints. Default: the plain sentences in AC-6, settled in UX copy.
