---
id: artifacts/evidence/2026-12-02-book-022/walk-log
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-022-calendar-day-view-table, artifacts/2026-12-02-book-022-day-view-table-impl, artifacts/2026-12-02-book-022-handoff]
---
# BOOK-022 local walk (2026-12-02): calendar Day view and the staff-only Table

## Environment
- Tree `whatsapp-crm--book-022`, branch `feature/book-022-day-view-table`, final code (after the /code-review fixes and
  the walk's layout fixes). `next dev -p 3220` via `dev-run.sh <locale>`; every external key a dummy, WhatsApp faked by
  BOOK-013's `fake-kapso.cjs` (log `kapso-fake.jsonl`: never written during the walk). The owner's :3170 server, the
  book-017 tree and other devs' stacks were not touched.
- Isolated local Supabase: project `whatsapp-crm-b22`, a scratch copy of `supabase/config.toml` outside the repo
  (`~/.cache/wt-scratch/book022-supabase/`), ports 543xx → 559xx (API 55921, DB 55922), fresh volume, migrations
  001..099 + 102 applied by the CLI. Excluded: realtime, studio, imgproxy, edge-runtime, logflare, vector, mailpit,
  postgres-meta, supavisor, storage-api. Local-only grants (in `seed-walk.sql`), never a migration.
- Seed (`seed-walk.sh` + `seed-walk.sql`, rerun before each run, fake data only): "Walk Table Kitchen", dining time
  120, 每個時段最多 20, 每餐最多 60, 午市 12:00–14:30 + 晚市 18:00–21:00 every day; Fri 2026-12-04: 12:00 陳生 4 (T1),
  12:30 Ms Wong 2 (pending), 13:00 李太 6, 16:10 Walk-in Lau 3 (staff, off-grid), 19:00 陳生 4 (T3), 19:00 Mr Ho 2,
  19:30 黃小姐 5, 20:30 Kim 3 (pending), 19:00 Cancelled Chan; Sat 12-05: 300 staff bookings; Mon 12-07: special date
  closed + one staff booking; Wed 12-02 (today): two bookings.
- Driver `walk.mjs` (raw CDP, headless Chromium, ui-layout-audit on every `shot`): zh-HK and en, 1280x900 and
  390x844 DPR 2.

## Result (final code: after the develop merge and main's review rulings, round 2)
The stack was rebuilt from migrations 001–102 (develop's 100, 101 included; 102 with the redefined
`confirm_booking_change`). The seed gained a diner's deposit hold (Hold Ng, 6, awaiting_deposit) on Fri 4 Dec.

| run | checks | console errors | blocking | 300-booking render (last response → 300 blocks in the DOM, dev build) |
|---|---|---|---|---|
| zh-1280 (`walk-zh-1280.log`, `walk-steps-zh-1280.json`) | 21/21 | 0 | 0 | 108 ms |
| zh-390 (`walk-zh-390.log`, `walk-steps-zh-390.json`) | 21/21 | 0 | 1 (see below) | 118 ms |
| en-1280 (`walk-en-1280.log`, `walk-steps-en-1280.json`) | 21/21 | 0 | 0 | 113 ms |
| en-390 (`walk-en-390.log`, `walk-steps-en-390.json`) | 21/21 | 0 | 1 (see below) | 110 ms |

Round 1 (before the merge) was 18/18 on each run; round 2 adds the three review checks marked R below.

Checks per run (AC-4 unless noted):
1. Month date number (desktop) / week strip + day panel "Day view" (phone) → `?view=day` on Fri 4 Dec.
1a. R (finding 5): the Day view summary equals the Calendar day panel's for Fri 4 Dec, deposit hold included
   ("9 bookings · 35 guests · 2 need a reply").
2. AC-7: 午市 / 晚市 headers show the capacity API's numbers (12 / 60, 14 / 60) and every slot's `guests / limit`
   under its time equals the API's (BOOK-019 seated counts).
3. AC-6: 19:00 陳生 and Mr Ho side by side (same top, different left).
4. AC-5: the off-grid 16:10 block sits between lunch and dinner; one collapsed gap (14:30 → 16:10).
4a. R (finding 4): the 16:10 block crosses 晚市's header strip and is drawn over it; a click there hits the block.
5. AC-6: block shows name, party, status, table ("19:00 陳生 4 位 已確認 枱 T3").
6. AC-6: Cancelled Chan hidden, shown with Show cancelled, hidden again.
7. Block click opens the detail row with its actions.
8. AC-1: 21 characters → inline 20-character error, Save disabled, nothing stored.
9. AC-3: " t3 " on 黃小姐 19:30 → "T3 is also booked 19:00 for 陳生 (4)" / 「T3 已有 19:00 陳生（4 位）的訂座」; nothing stored.
10. Save anyway → stored "t3" (trimmed), toast "Table saved" / 「已儲存枱號」, block shows it.
11. AC-1: clearing T1 (empty) stores NULL.
12. AC-1: no WhatsApp message for any table save.
13. Next → Sat 5 Dec, 300 blocks in < 200 ms after the last response (plan budget).
14. Prev → Fri 4 Dec; Today → Wed 2 Dec.
14a. R (finding 3): the capacity read for Thu 3 Dec forced to fail (CDP Fetch): error + Retry, no blocks, no
   timeline; Retry draws the day. The forced request's own network error is left out of the console count.
15. Closed special date (Mon 7 Dec): "Closed today" / 「今日休息」, the staff booking still drawn, no bands.
16. AC-1: Today view: "Bar 2" set inline, shown on the row, stored.
17. AC-2: Table view row shows the table.
18. No WhatsApp message during the whole walk.

Screenshots: `01-month-*` (desktop), `02-day-view-*`, `02-day-show-cancelled-*`, `03-table-too-long-*`,
`04-table-clash-*`, `05-table-saved-*`, `06-day-300-*`, `07-day-closed-*`, `08-today-table-*`, `09-table-view-*`,
`10-day-capacity-error-*`.
Seen in `02-day-view-*`: with the headers under the blocks, the 16:10 block (one column, full width) hides 晚市's
header on that day (review finding 4 trade-off, reported to main).

## Layout audit
- The one blocking finding at 390 (both locales) is `03-table-too-long`: the audit counts the input's own value (21
  characters, deliberately one over the limit) as clipped content because the field is narrower than the text in the
  phone detail row. A text input scrolls its value; accepted, not a layout defect. 0 blocking on every other screen.
- Warnings (none blocking): `row-misaligned` on the timeline (axis column vs scroller by design) and booking rows,
  `column-indent` / `column-misaligned` on the detail row's stacked controls (BOOK-008 Link member and the Table control
  share the `-ml-1.5` ghost-button offset), `text-truncated` on month-cell guest counts (pre-existing), one
  `layout-shift` in en at the month → day hop.
- Fixed because of the walk: the 4-view toggle clipped "Calendar" in English (desktop now sizes to labels; phone drops
  the icons); the phone date label truncated (shorter format); blocks narrower than their text (minimum 72 px, the
  timeline scrolls sideways past that, the axis stays); the period total moved next to the name so it stays visible
  when the timeline scrolls; block status / party truncate; a 409 for a clash logged a failed request (now 200
  `saved: false`).
- At 390 the Fri 4 Dec dinner needs 4 columns (4 × 72 px > the visible width), so the timeline scrolls sideways there.

## Other evidence in this folder
- `table-change-db.log`: `book022-table-change.db.test.ts` (102's redefined `confirm_booking_change` keeps the
  original's table) and 085's `agent-booking-changes.db.test.ts`, green on the rebuilt isolated stack.
- `trigger-check.sql` / `.log` (superseded: the first fix, a trigger, replaced per main's ruling): migration 102's change-request trigger on the isolated DB (rolled back): the change row
  inherits T3, `confirm_booking_change` leaves T3 on the confirmed row, a change row's own table is kept.
- `gate-r1.log` (typecheck + 9310 tests green, before review), `gate-r2.log` (typecheck + 9313 tests green, after the
  review fixes at cfc108bb). The later walk fixes are class / constant changes only; touched-file tests and eslint
  green on them.
- `gate-r3.log`: typecheck + 9427 tests green on f26a53ed, the merge of develop (BOOK-019 round 2, BOOK-016,
  BOOK-018). The walk above was rerun after that merge and the round-2 fixes.
- `gate-r4.log`: typecheck + 9428 tests green after the round-2 fixes (main's rulings).
- `gate-r5.log`: typecheck + 9591 tests green after merging BOOK-021 (#254) and BOOK-020 (#256). The walk was not
  repeated after these two merges.
- One en-390 run in between hit a transient local Kong/PostgREST "invalid response from upstream" (500) on the
  12-06 capacity read while the machine was under another repo's test load; re-run clean. Not code: the same route
  answered 200 for every other date.
