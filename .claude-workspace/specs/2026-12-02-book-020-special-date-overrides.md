---
id: specs/2026-12-02-book-020-special-date-overrides
type: spec
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-020, kanban:BOOK-019, kanban:BOOK-009, kanban:BOOK-010, kanban:BOOK-014, specs/2026-12-02-book-019-seated-slot-limit, specs/2026-11-27-book-014-booking-deposits]
---

# PRD: Special dates with their own booking settings (BOOK-020)

## Problem Statement

A special date (特別日子, `bookingHours.special`, `{date, label?, periods}`) today can only close a day
or replace its periods. Everything else is the same every day: slot interval, limits, dining time,
largest party, terms and deposit.

Owner 2026-12-02: "for the special date can overwrite these config as well? such as velentine's day
or xmas etc, has special pricing, menu and arrange". Ruling "1" was option A plus "add special
deposit in scope".

Depends on BOOK-019, which gives seat counting for the overrides. The deposit override depends on
BOOK-014, which is built on develop and not released (owner 2026-11-30).

## User Stories

**Story 1** ("special date can overwrite these config … velentine's day or xmas … pricing, menu
and arrange"): as a restaurant, I want a special date to carry its own booking settings and a note
for guests, so an event night books the way it actually runs.

- **AC-1 (overrides, blank = normal):**
  - A special date that is open (not closed) may set any of:
    - fixed seating times;
    - dining time;
    - per-time-slot limit;
    - per-meal limit;
    - largest party;
    - a guest note;
    - a deposit rule.
  - Each one left blank uses the normal setting.
  - Every channel and staff view uses the date's resolved settings for bookings on that date: the
    booking page, the WhatsApp AI assistant, personal-agent availability/create/poppy.json, staff
    create and confirm, and the staff calendar.
- **AC-2 (fixed seatings):**
  - Given a special date lists seating times (e.g. 18:00, 20:30).
  - Then only those times are bookable that day.
  - Each time must fall inside one of the date's periods, else it is refused at save with an inline error.
  - Seat counting (BOOK-019) and the per-meal limit apply to them as to any slot.
- **AC-3 (limits and dining time):** a date's dining time and limits replace the normal ones for that
  date only, with BOOK-019's rules: seated counting when a dining time is set, arrivals when 不限.
- **AC-4 (largest party):**
  - A date's largest party replaces the normal one that day, on every channel.
  - A bigger request gets today's "超過 N 位？請在 WhatsApp 聯絡我們" message with that date's N.
- **AC-5 (guest note):**
  - A date's note, zh-HK and en, at most 500 characters each, is shown:
    - on the booking page when that date is picked;
    - in the WhatsApp AI assistant's reply when it offers or confirms a time that day;
    - in personal-agent availability for that date.
  - It is plain text: no links, no prices computed.
- **AC-6 (deposit override):**
  - When deposits are available for the restaurant (BOOK-014 live and a connected account active), a
    date may set its own deposit rule: on/off, per guest or per booking, amount and from-party-size,
    within BOOK-014's limits.
  - That rule decides the deposit for bookings on that date on every channel. The booking page shows
    the deposit for the date picked, not one amount for all dates.
  - A deposit already taken keeps its amount if the date's rule changes later.
  - When deposits are unavailable, the field is hidden and has no effect.

## UI Feedback States

- **Settings, adding or editing a special date:**
  - Success: the date row shows a short summary of its overrides (e.g. "18:00 / 20:30 · 2 小時 ·
    最多 6 位 · 訂金 $200/位").
  - Rejected: an inline error on the field. Cases: a seating time outside the date's periods, a limit
    out of range, per-slot above per-meal, or a deposit outside BOOK-014's limits.
- **Booking page, special date picked:**
  - the note is shown above the time list;
  - only that date's seating times are listed;
  - the deposit line shows that date's amount;
  - a full seating shows 已滿 (full) and suggests other times.
- **Booking page, party above the date's largest party:** today's too-large message with that date's number.
- **WhatsApp AI assistant / personal agent:** the date's note in the reply. Refusals and suggestions
  use the date's settings.
- **Staff create on a special date:** the form shows the date's deposit rule as the default. The
  over-limit warning uses the date's limits. Staff can override as today.

## Scope

- **In:** per-special-date overrides listed in AC-1, the guest note, and the deposit override (AC-6),
  on every channel and the staff views.
- **Out:**
  - menus or prices as data (items, set prices, totals);
  - payment of a set-menu price;
  - per-period overrides within a normal weekday;
  - recurring yearly special dates.
- **Future:** set-menu pricing (own spec, if asked).

## Explicitly Not Handled

- Changing a special date's settings does not move, cancel or re-check existing bookings on that date.
- The guest note is not added to the WhatsApp confirmation and reminder messages. They are
  Meta-approved templates with fixed bodies (R21); adding it would need new templates and approval.
- A deposit override on a date when the restaurant has no active connected account.
- Weekly (non-special) days with different settings per weekday.
- Copying one special date's settings to another.

## Dependencies & Risks

- BOOK-019 first: the seated count is what a date's dining time feeds.
- The deposit override touches the money path:
  - it needs a threat-model addendum to BOOK-014 (R47–R66) and `/code-review`;
  - the booking page's deposit plan becomes per-date (today one plan for all dates, booking-page-deposit.ts:27);
  - every `depositFor` call site must resolve the rule by booking date.
- Deposit code is not on production; AC-6 ships only when BOOK-014 is released.

## Open Questions

- Should the guest note also go into the booking confirmation message? Default: no (see Explicitly
  Not Handled). It would need new Meta templates.
- Should a date's terms (訂座條款) also be overridable? Default: no; the note carries event-specific wording.
