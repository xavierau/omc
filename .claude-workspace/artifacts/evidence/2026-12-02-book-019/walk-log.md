---
id: artifacts/evidence/2026-12-02-book-019/walk-log
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-019-seated-slot-limit, plans/2026-12-02-book-019-seated-slot-limit, artifacts/2026-12-02-book-019-handoff]
---
# BOOK-019 local walk (2026-12-02): per-slot limit counts guests still seated

## Environment
- Tree `whatsapp-crm--book-019`, branch `feature/book-019-seated-slot-limit`. `next dev -p 3130` (slot 13) via `dev-run.sh zh-HK`; every external key a dummy, WhatsApp faked by BOOK-013's `fake-kapso.cjs`. The owner's :3170 server and the book-017 tree were not touched.
- Isolated local Supabase: project `whatsapp-crm-b19`, a scratch copy of `supabase/config.toml` (outside the repo, `~/.cache/wt-scratch/book019-supabase/`) with ports 543xx shifted to 557xx (API 55721, DB 55722), fresh volume, so the CLI applied migrations 001..099. Excluded: realtime, studio, imgproxy, edge-runtime, logflare, vector, mailpit, postgres-meta, supavisor, storage-api. Local-only grants on public tables (memory incident_no_browser_env_for_db_features), never a migration.
- Seed (`seed-walk.sh` + `seed-walk.sql`, rerun before each run, fake data only): "Walk Seated Kitchen", admin walk-book019@example.test, dining time 90 min, 每個時段最多 8, no meal limit, lunch 12:00-14:30 and dinner 18:00-21:00 every day, PAP on; Sat 2026-12-05 12:00 × 4 and 12:30 × 4 (confirmed); one /b chat link.
- Driver: `walk.mjs` (raw CDP, headless Chromium, ui-layout-audit on every `shot`). Runs on the final code (after both /code-review fix rounds and the re-applied 099): zh-HK 1200x900, zh-HK 390x844 DPR 2, en 1200x900 (server restarted with `dev-run.sh en`).

## Result
| run | checks | page console errors | blocking |
|---|---|---|---|
| zh-1200 (`walk-zh-1200.log`, `walk-steps-zh-1200.json`) | 14/14 PASS | 0 | 0 |
| zh-390 (`walk-zh-390.log`, `walk-steps-zh-390.json`) | 14/14 PASS | 0 | 0 |
| en-1200 (`walk-en-1200.log`, `walk-steps-en-1200.json`) | 14/14 PASS | 0 | 0 |

### A. Dining time 90, 每個時段最多 8
| check | result |
|---|---|
| /b party 2: lunch slot states | 12:00 full, 12:30 full, **13:00 full**, **13:30 open**, 14:00 open, 14:30 open (`01-diner-seated-party2-*.jpeg`) |
| /b POST 13:00 for 2 | 400 `fields.time = full`, `suggestedTimes` 13:30, 14:00, 14:30; nothing stored |
| PAP `GET /availability?from=2026-12-05&days=1&party_size=2` | lunch times 13:30, 14:00, 14:30 (same as /b) |
| PAP `POST /bookings` 13:00 for 2 | 400 `fields.time = full`, `suggested_times` 13:30, 14:00, 14:30 |
| Staff calendar, Lunch slots (number = the load a new booking is checked against, team-lead ruling on review finding 3) | 12:00 "8 / 8 已滿", **12:30 "8 / 8 已滿"**, 13:00 "8 / 8 已滿", 13:30 "4 / 8", 14:00 "0 / 8", 14:30 "0 / 8" (`02-staff-seated-*.jpeg`); Full on exactly the slots /b marks full |
| Settings hints (zh-HK; en run: "With a guests-per-time-slot limit, a table counts as taken for this long" / "With a table time: guests still seated at that time. With None: guests arriving at that time") | 每枱用餐時間: "有設定「每個時段最多」時，每枱客人會在這段時間內計作佔用座位"; 每個時段最多: "有設定每枱用餐時間：計算該時間仍在座的客人；不限：計算同一時間入座的客人" (`03-settings-hints-table-time-*.jpeg`, `03-settings-hints-per-slot-*.jpeg`, `03-settings-*.jpeg`) |

### B. Dining time 不限 (set and saved through the settings UI)
| check | result |
|---|---|
| stored | `bookingHours.tableMinutes` null |
| Staff calendar | 12:00 "4 / 8", 12:30 "4 / 8", 13:00 "0 / 8", no slot Full (`04-staff-no-table-time-*.jpeg`) |
| /b party 2 | every lunch slot open |
| /b party 5 | only 12:00 and 12:30 full (4 + 5 > 8), as exact-time counting gives (`05-diner-no-table-time-party5-*.jpeg`) |
| PAP availability party 2 | 12:00 .. 14:30 all listed |

## Layout audit
- 0 blocking on all 15 audited screens.
- Warnings, none on an element this diff changed:
  - staff calendar (1200: 6, 390: 5): `column-indent` on booking rows (BOOK-008 Link member), `row-misaligned` on the day header and rows, `text-truncated` on "8 位客人";
  - settings (1200: 3, 390: 25): `row-misaligned` app shell / settings nav; at 390 `content-spill` ×14 and `touch-target-small` ×11, none on the two hints or their fields.

## Not walked
- The WhatsApp AI assistant's proposal check in a live chat (needs Gemini + Kapso). Same `fitsFor` / `roomFor` path as /b and PAP; covered by the domain tests and `agent-booking-full-reply` / `agent-booking-rules` unit tests.
- The staff over-limit warning dialog and the staff form's "N left" in the browser. Covered by `booking-room-seated.test.ts` (`overLimitFor`, `brokenRules`) and `staff-booking-ui.test.tsx` (`slotLeft` with the own booking given back over its stay).

## Other evidence in this folder
- `parity-db.log`: `booking-seated-parity.db.test.ts` on the scratch DB (`scratch-db.sh`, migrations 001..099), 12/12, including 40 random days through SQL and TS.
- `postgrest-db.log`: the repositories through a real PostgREST over the scratch DB, 4/4 (the BOOK-019 case passes `p_table_minutes` and `table_minutes` by name).
- `db-tests-existing.log`: the existing 082/084/085/092/097 DB suites on the same scratch DB, 102 passed.
- `gate-r1.log` (2 shape-test failures from the new field and the 099 signature, fixed), `gate-r2.log` (green, 9264 tests) and `gate-r3.log` after the team-lead's review rulings (green: typecheck + 9268 tests); `eslint-touched.log` clean.
- `bench-slot-room.ts` / `.log`: /b slot-list cost for 90 days × 40 booking times a day with `largestParty` once per slot: 25 ms 不限 vs 32 ms with d = 180 (the first O(k²) version took 1959 ms).
