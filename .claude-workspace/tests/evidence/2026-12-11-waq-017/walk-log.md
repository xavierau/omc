---
id: tests/evidence/2026-12-11-waq-017/walk-log
type: test
author: dev
created: 2026-12-11
status: active
supersedes: null
superseded_by: null
related: [kanban:WAQ-017]
---
# WAQ-017 AC-5 local walk (2026-12-11 05:14Z)

## Environment
- Tree `whatsapp-crm--waq-017` (uncommitted WAQ-017 diff), `next dev -p 3150` (slot 15).
- Local Supabase (CLI 2.109.1, project `whatsapp-crm-wt15`, ports 5615x, workdir copy under `~/.cache`), migrations
  001–114 + 116 (115 lives on another branch). Realtime, studio, storage and the rest excluded.
  Local-only grant fix (not a migration): `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES` + sequences to the API roles.
- Real Gemini Decisions API (key from `.env.local`, never printed). Every Kapso/Meta send trapped by a `--import`
  fetch preload into `kapso-trap.jsonl` (fake success answer); nothing reached Kapso. Redis unset.
- Seed (fake): restaurant "WAQ-017 Test Kitchen" (booking off), members +85200000017 (marketing opted_in medium,
  utility opted_in), +85200000018 and +85200000019 (marketing opted_in strong).
- Stack stopped and volumes removed after (`supabase stop --no-backup`), workdir deleted.

## Steps (walk.log, webhook-events.log, kapso-trap.jsonl, sql-rows.txt)
| # | Inbound | Model | Result |
|---|---|---|---|
| 1 | +…17 `remove me from your list` | opt_out 0.996 | Route 1: member `unsubscribed`, marketing `opted_out` (revoked), utility untouched, `unsubscribe` event, STOP reply (zh). No menu. `optin.skip opt_out_request` (medium consent, so the guard ran). Row outcome `opt_out`, opt_out 0.996. |
| 2 | +…18 `please stop` | opt_out 0.744 | Route 2: one button message (zh body, `STOP` / `KEEP_PROMOS`). No writes. Row `opt_out_asked`. |
| 3 | +…18 tap `STOP` (interactive) | none | STOP route: `unsubscribed`, marketing `opted_out`, STOP reply (en: silent language detection after step 2 set en, existing behaviour). |
| 4 | +…19 `please stop` | opt_out 0.744 | Route 2 buttons. Row `opt_out_asked`. |
| 5 | +…19 tap `KEEP_PROMOS` | none | "OK, you'll keep getting our promotions." Member `active`, marketing still `opted_in`, no event, no row. |
| 6 | +…19 `幾多錢一位` | no 0.998 | Today's fallback menu. Row `fallback`, opt_out `no` 0.998. |

Route 2 phrase: `please stop` landed 0.744 in the AC-4 eval, so no test stub was needed.
