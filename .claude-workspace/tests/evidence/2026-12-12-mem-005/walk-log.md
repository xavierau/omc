---
id: tests/evidence/2026-12-12-mem-005/walk-log
type: test
author: dev
created: 2026-12-12
status: active
supersedes: null
superseded_by: null
related: [artifacts/2026-12-12-mem-005-impl]
---
# MEM-005 local walk (2026-12-12)

Environment: isolated `supabase start` (CLI 2.109.1, project `whatsapp-crm-mem005`, API 127.0.0.1:57721,
DB 57722, migrations 001–116; local-only GRANTs from `seed-walk.sql`), fake tenant "Walk History Kitchen",
fake staff user walk-admin@example.test (role staff). `next dev -p 3170` (slot 17) with the local Supabase
URL/keys and dummy Kapso/Gemini/Stripe/FlowForge keys. Chrome DevTools MCP, isolated context. Not DEV or prod.

| # | Step | Result | Evidence |
|---|---|---|---|
| 1 | Login → nav Members → 陳大文 → History (en, 1440) | 13 items newest first: START grant (phone-only consent row, member_id NULL) · STOP revoke · unsubscribe · checked in · confirmed · requested · redeemed WEL-A1 · message (campaign 聖誕預告 Christmas preview, template, Read 12:30; no body) · campaign event · stamp · welcome coupon issued · join grant · joined | 01-member-a-en-1440.jpg |
| 2 | Same at 390×844 | first render: time column squeezed titles to 3 lines → changed to time under title below `sm`; re-check: no element leaves the sheet, scrollWidth 390 | 03-member-a-en-390.jpg |
| 3 | API from the page, member B (115 items at the time): limits 1, 7, 50, 100 to the end | every run 115 items, 115 unique, sorted by (at, kind, id) desc; pages 115 / 17 / 3 / 2 | (this log) |
| 4 | Member X of another restaurant | 404 | (this log) |
| 5 | `?before=garbage` | 400 | (this log) |
| 6 | Member A response body | no `content_preview` text, no phone digits | (this log) |
| 7 | Seed grown to 125 items for member B (`count-member-b.sql` → 61+40+3+1+20+0 = 125); UI: open José Müller-Núñez, MCP double-click Load more, then scripted double `click(); click()` in one task | 100 after the double-click (one page added), 125 at the end, 125 unique, Load more gone, no empty/error line; network: page 1 twice (dev StrictMode remount, dropped by the request counter), then exactly one request per cursor | 02-member-b-end-125-en-1440.jpg, count-member-b.log |
| 8 | Zoë O'Brien-Lefèvre (join only) | one item "Joined · Source: partner_api", no empty line | — |
| 9 | Restart with NEXT_PUBLIC_DEFAULT_LOCALE=zh-HK, nav 會員 → 陳大文 | 記錄 section, same 13 items in zh-HK, HK times | 04-member-a-zh-HK-1440.jpg |
| 10 | events stream at volume: 300,067 events in the restaurant (rolled back) | parallel seq scan, 11.6 ms / 14.5 ms with cursor | events-explain.log |

Not walked: the error and empty lines (unit-tested in member-history-paging.test.ts), the 390 zh-HK view, a
booking cancel / no-show / decline (unit-tested in member-history-streams.test.ts), the full layout-audit.js.
