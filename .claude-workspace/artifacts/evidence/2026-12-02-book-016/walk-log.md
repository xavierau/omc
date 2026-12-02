---
id: artifacts/evidence/2026-12-02-book-016/walk-log
type: artifact
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-016-link-existing-stripe, threats/2026-12-02-book-016-link-existing-stripe, artifacts/2026-12-02-book-016-handoff]
---
# BOOK-016 local walk (2026-12-02): Link my existing Stripe account

## Environment
- Tree `whatsapp-crm--book-016`, branch `feature/book-016-link-existing-stripe`. `next dev -p 3161` via `dev-run.sh <locale>`; every external key a dummy. The owner's :3170 server and the book-017 tree were not touched.
- Isolated local Supabase: project `whatsapp-crm-b16` (scratch config outside the repo, `~/.cache/wt-scratch/book016-supabase/`, ports 558xx: API 55821, DB 55822), fresh volume, migrations 001..098 + 100 applied by the CLI. Same exclusions as BOOK-019. Local-only grants (seed), never a migration.
- **Stripe is faked**, not called: `fake-stripe.cjs` (NODE_OPTIONS preload) answers the SDK's `connect.stripe.com/oauth/token`, `/oauth/deauthorize` and `api.stripe.com/v1/accounts/<id>`; codes `ac_walk_<case>_<run>`, single use like Stripe (`stripe-fake.jsonl` logs each call). Stripe's approve page is simulated in the browser: the walk pauses the navigation to `connect.stripe.com/oauth/authorize` (CDP Fetch), records its query and answers with the 302 Stripe sends to the `redirect_uri` it was given (approve with a code, or `error=access_denied`). Everything after that (our return route, state check, trade, checks, store, audit, redirect, Settings) is the real app.
- **Not a real Stripe test-mode walk: AC-2's real-Stripe part is deferred by owner 2026-12-02** ("stripe test BOOK-016 later"). `STRIPE_CONNECT_CLIENT_ID` is not set in any local env. Through the in-repo test adapter, the same flow is covered by `book016-link.route.test.ts` (POST /link → approve → GET return, every outcome) and `book016-link-account.test.ts`.
- Seed (`seed-walk.sh` + `seed-walk.sql`, rerun before each run, fake data only): "Walk Link Kitchen" (Simple mode, no payment account), admin walk-book016@example.test; "Walk Other Kitchen" already holds `acct_1WalkTaken`.
- Driver: `walk.mjs` (raw CDP, headless Chromium, ui-layout-audit on every shot). Runs: zh-HK and en at 1200x900 and 390x844 DPR 2.

## Result
| run | checks | console errors | blocking audit |
|---|---|---|---|
| zh-1200 (`walk-zh-1200.log`) | 14/14 PASS | 0 (the simulated 502 of step 02 excepted) | 0 |
| zh-390 (`walk-zh-390.log`) | 14/14 PASS | 0 | 0 |
| en-1200 (`walk-en-1200.log`) | 14/14 PASS | 0 | 0 |
| en-390 (`walk-en-390.log`) | 14/14 PASS | 0 | 0 |
| zh-1200 after the /code-review fixes (`walk-zh-1200-r2.log`, server log `dev-server-zh-r2.log`) | 14/14 PASS | 0 | 0 |

Audit warnings (3 per 1200 shot, ~30 per 390 shot) are all on pre-existing elements (settings nav rows, 13px radio/checkbox inputs), none in the Payments block.

| step | screen | what it shows |
|---|---|---|
| 01 | `01-payments-create-and-link-*` | AC-1: no account → chip Not connected, **Create a Stripe account** + **Link my existing Stripe account** |
| 02 | `02-link-unavailable-*` | Link pressed, POST /link answered 502 in the browser (simulated; the route's 502 path is unit-tested) → inline "Stripe is unavailable right now, try again later", nothing changes |
| 03 | `03-link-cancelled-*` | AC-3: cancelled on Stripe → "Not linked, try again", both actions offered, nothing stored. Authorize URL checked: `response_type=code`, our client id, `scope=read_write`, 43-char state, `redirect_uri` = `/api/dashboard/settings/payments/link/return`, no `stripe_user[...]` |
| 04 | `04-link-expired-*` | R71: return carrying a state we never issued → "This link has expired, start again", no token call, nothing stored |
| 05 | `05-link-currency-*` | R75: a USD account → "This Stripe account doesn't use HKD", nothing stored, `oauth/deauthorize` called |
| 06 | `06-link-taken-*` | R75 / A4: an account Walk Other Kitchen holds → "already connected to another restaurant", nothing stored, NOT deauthorized, the other row still active |
| 07 | `07-linked-restricted-*` | AC-2: restricted account → chip Action needed + Stripe's reason + "Stripe account linked"; Continue setup + Link still offered |
| 08 | `08-linked-active-*` | AC-2: active HKD account (replacing the restricted row) → chip Active + "Stripe account linked", both actions hidden; row `active / acct_1WalkActive / HKD`; R73 two audit rows (restricted, active) by the admin; R71 6 states stored by hash, 1 unused (step 04's) |
| 09 | `09-replay-expired-*` | R71: the same return URL (state + code) again → "link has expired", the code is not traded a second time, account unchanged |
| - | `[Payments]` server lines | R74: no OAuth code, state or token in the app's log lines |

## Finding (R74 residual)
`next dev` prints every request line with its query string, so the return URL's `code` and `state` appear in the dev server's own request log (`GET /api/dashboard/settings/payments/link/return?code=…&state=…`). The app's own log never has them. In production the same query string reaches the reverse proxy's access log. Stripe's OAuth puts the code in the redirect query by design. The code is single use, expires in 5 minutes, is consumed within ~100 ms, and can only be traded with the platform secret key; the state is single use. Optional hardening (outside this item's files): `access_log off` for that one location on the proxy.
