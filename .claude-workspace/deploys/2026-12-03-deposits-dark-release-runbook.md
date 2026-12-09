---
id: deploys/2026-12-03-deposits-dark-release-runbook
type: deploy
author: dev
created: 2026-12-03
status: executed
supersedes: null
superseded_by: null
related: [kanban:BOOK-014, kanban:BOOK-016, kanban:BOOK-017, kanban:BOOK-018, kanban:BOOK-019, kanban:BOOK-020, kanban:BOOK-021, kanban:BOOK-022, kanban:BOOK-023, github:258, specs/2026-12-02-book-021-deposits-release-switch, threats/2026-12-02-book-021-deposits-release-switch, deploys/2026-11-26-book-012-release-runbook, deploys/2026-12-01-sec-next-release-runbook, artifacts/2026-12-03-deposits-dark-release-handoff]
---

# Deploy: develop @ `88edd42e` to production with deposits OFF (BOOK-014, 016–023; migrations 097–103)

**Outcome: RELEASED 2026-12-03 07:05:58Z, deposits dark.** `main` @ **`dfdf38b6`** (merge of PR **#258**, develop
`88edd42e` → main, merge commit) → `origin/release` **`dc664039`**, BUILD_ID **`PRajyqK4EOgx51zJW845y`**, Forge
deploy **84708690**. deploy.sh ran `npm ci` (lockfile changed: `stripe` added; 846 packages in 52 s), then
`supabase db push` applied **097–103** (ledger 103 rows, tail 103), then restarted both daemons: app daemon-746791 pid
1068986 → **1962697**, worker daemon-801730 pid 1069057 → **1962774**. The Forge site env has **`DEPOSITS_ENABLED=off`**
and none of `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_MODE`, `STRIPE_CONNECT_CLIENT_ID`. Public smoke:
`/p/<random>` and `POST /api/webhooks/payments/stripe` **404**, no deposit field in availability or OpenAPI, every
deposit table empty.

Stage: POC. Hosting: the existing Forge box (server 1149990 / site 3123752). Go: owner 2026-12-03 ("release develop to
production with deposits off"), relayed by main in brief REL-2026-12-03-deposits-dark, plus main's rulings of
2026-12-03 (swap go; rollback path below). All times are UTC. Evidence:
`deploys/evidence/2026-12-03-deposits-dark-release/`.

## Scope
- Prod before: `main` @ **`497b7927`** (SEC-NEXT), `origin/release` **`389dd13f`**, BUILD_ID `qsQ3iL-2xvW1gdhBy1RBP`.
- `main` now: **`dfdf38b6`** = PR #258 (`gh pr merge 258 --merge --match-head-commit 88edd42e…`, 06:57Z). Parents
  `497b7927` and `88edd42e`; tree `b4218926` == develop's tree (main was an ancestor, no conflict). CodeRabbit green.
- Ships: BOOK-014 deposits (#237), BOOK-017 refunded another way (#245), BOOK-016 link an existing Stripe account
  (#250), BOOK-018 hand refunds (#251), BOOK-019 seated slot limit (#252, #253), BOOK-021 release switch (#254),
  BOOK-020 special dates (#256), BOOK-022 Day view + table (#255), BOOK-023 change excludes original (#257), and the
  SEC-NEXT records (#249). Migrations **097–103**.
- Package files: `package.json` +1 line (`stripe`), `package-lock.json` +18 lines, `.env.example` +34 (names only).
  `deploy.sh`, `scripts/release.sh`, `next.config.ts` unchanged.
- Env: one line added to the Forge site env (`DEPOSITS_ENABLED=off`, with a comment line). No `STRIPE_*`.
- No Cloudflare/DNS change, no new Forge scheduled job, no worker change.

## Rulings (main, 2026-12-03)
1. **Swap:** go. The box no longer builds; BOOK-012 and SEC-NEXT released with swap equally full. `npm ci` on the box
   is covered by SEC-NEXT (its lockfile changed too: "npm ci: added 845 packages in 2m"). Condition: record
   MemAvailable and swap before and after the restart; stop if MemAvailable < 300 MB or the box stops answering.
2. **Rollback:** `rollback-deposits-dark` (497b7927 + the 097–103 files) replaces the brief's "Forge redeploy of
   release-backup-389dd13", pushed before the env change, built only if an AC-4 check fails.
3. The local webhook 500 (below) is accepted as explained; the prod 404 in AC-4 is the check of record.

## Pre-flight (AC-1, all pass before the env change)
| step | result |
|---|---|
| (a) box (04:39:30Z, site command 14946640, `box-preflight.log`) | RELEASE.json `497b7927` / `qsQ3iL-2xvW1gdhBy1RBP` == `.next/BUILD_ID`; checkout `389dd13f`; disk **57 %** (25 GB free); MemAvailable 1,719 MB; swap 616 kB free of 1,024 MB; load 0.51; app daemon-746791 pid **1068986**, worker daemon-801730 pid **1069057** (up 1 d 15 h); public `/api/health` 200; node v22.23.4; the five env names absent |
| (a) box again (06:59:14Z, site command 14949580, `box-preflight-2.log`) | same commit, build and pids (up 1 d 17 h); disk 57 %; MemAvailable 1,592 MB; swap 32 kB free; load 0.59; health :3100 200; lock stamp == lockfile `a71c735127d1` |
| (b) ledger (Management API `whatsapp-crm-pro` / `uzimqndenngebzgndlhd`, keychain "Supabase CLI" token, `read_only: true`) | 96 rows, tail **096**; repo 103 files. Pending (repo not ledger) = **exactly 097, 098, 099, 100, 101, 102, 103**; ledger not repo: none. `booking_deposits`, `merchant_payment_accounts`, `payment_link_states` did not exist. Re-checked 06:59Z: unchanged |
| (c) destructive statements in 097–103 | **None; no data copy needed.** Top-level statements only: new tables (`merchant_payment_accounts`, `booking_deposits`, `booking_deposit_refund_attempts`, `deposit_events`, `payment_link_states`) with RLS on; `booking_requests_status_check` and `booking_requests_decision_consistent` dropped and re-added **wider** (087's sets plus `awaiting_deposit`, `lapsed`, with `decided_at IS NULL` for both); 098's constraint changes are on 097's new (empty) tables; 102 adds nullable `booking_requests.table_label` and a length CHECK on it (every existing row NULL); `DROP FUNCTION` of `insert_booking_request_if_room` (6- then 9-arg) and `booking_room_refusal` (9-arg), each replaced by a signature whose new parameters default to the old behaviour, so old code still calls them by name (097 header "Additive for the old code", 099 header). No top-level `DELETE`, `UPDATE`, `TRUNCATE` or column narrowing. So the migrations are additive and old code `497b7927` runs on the new schema |
| (d) code path | Stripe is built lazily: `productionPaymentRegistry()` only registers a factory; `registry.get('stripe')` → `stripeGatewayFromEnv()` → `parseStripeSettings` throws `StripeConfigError` only then (`src/infrastructure/payments/registry.ts`, `stripe/stripe-config.ts`). Callers reach `get` per deposit row (expiry, refund re-drive, decisions) or inside the webhook after the switch check. `DEPOSITS_ENABLED` is parsed once at module load, fail closed (`src/infrastructure/config/deposits-switch.ts`). The webhook answers 404 first while the switch is off everywhere and no deposit is in flight, before it reads `STRIPE_WEBHOOK_SECRET` |
| (d) local production start (04:53Z, `ac1-local-curl.log`) | check build of the release tree (`88edd42e`, tree == main), `npm ci` + `npm run build` under the heavy lock: `✓ Compiled successfully`, 103/103 pages, BUILD_ID `Zx_C3-N-QdzzTPkgrXKea`; no Stripe key value or `sk_/rk_`-shaped string anywhere in `.next`. `next start -p 3077` with STRIPE_* unset (the worktree `.env.local` had its 2 `STRIPE_*` lines removed) and `DEPOSITS_ENABLED=off`: `/api/health` 200, `/b/<probe>` 200, `/login` 200, `/dashboard/bookings` 307, `/api/dashboard/bookings` 401, `/api/dashboard/settings/payments` 401, `/p/<random>` 404. **`POST /api/webhooks/payments/stripe` 500** (see note) |
| (d) switch tests | 4 files, 52 tests pass: the Stripe webhook route, the `/p/[token]` route, `book021-deposits-release`, `deposits-switch` (`ac1-switch-tests.log`) |
| (e) restore point | `origin/release` fetched as local ref **`release-backup-389dd13`** (`389dd13f`, not pushed). Not usable for rollback once 097–103 are applied (see Rollback) |
| (f) crons and worker | **No new Forge job, nothing scheduled.** `/api/cron/booking-reminders` (existing job **2216322**, `*/5`) gains two steps: deposit-hold expiry (`lapse_expired_booking_deposits`) and stalled-refund re-drive (`stalled_/pending_booking_deposit_refunds`, `claim_late_booking_deposit_refund_retries`). Both are DB RPCs that return nothing while `booking_deposits` is empty, and they only call `registry.get` per returned row, so they never build the Stripe adapter with deposits off. `scripts/start-worker.ts`, the queues and `scripts/cron/**` are unchanged. Other jobs (campaigns 2090251, sync-templates 2090252, reconcile-orphan-messages 2090253, booking-retention 2216323) unchanged |

Note on the local webhook 500: the release build inlines the **prod** `NEXT_PUBLIC_SUPABASE_URL`
(`.env.production.local`), and this Mac holds only the DEV service key, deliberately. So `hasNonFinalDeposit` failed
("Invalid API key"), the route treated the surface as open (R78: an unreadable activity state never strands money), then
refused with `not_configured` because `STRIPE_WEBHOOK_SECRET` is unset. It processes nothing either way. The DEV
project (ledger tail 034) can't stand in. Ruling 3 accepted this; prod returned 404 (Verification).

## Runbook (as executed)
```
cd /Users/xavierau/Code/js/whatsapp-crm
rtk proxy git worktree add -b release-deposits-dark ../whatsapp-crm--release-deposits-dark 88edd42e
cd ../whatsapp-crm--release-deposits-dark
rtk proxy git fetch origin refs/heads/release:refs/heads/release-backup-389dd13            # restore point (AC-1e)
grep -vE '^(STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|STRIPE_MODE|STRIPE_CONNECT_CLIENT_ID)=' ../whatsapp-crm/.env.local > .env.local
cp ../whatsapp-crm/.env.production.local .                                                 # cmp identical
resource-lock.py heavy -- bash -c 'npm ci && npm run build'; next start -p 3077 (STRIPE_* unset, DEPOSITS_ENABLED=off)   # AC-1d
gh pr create --base main --head develop …                                                  # #258
gh pr merge 258 --merge --match-head-commit 88edd42e7bcc4b7e1c516ba4c75443669998f8d8       # 06:57Z → main dfdf38b6
rtk proxy git checkout -B release-deposits-dark origin/main; rtk proxy git push -u origin release-deposits-dark   # ls-remote dfdf38b6
# ruling 2: rollback commit built with plumbing (temp index: read-tree 497b7927 + the 7 blobs from 88edd42e, commit-tree)
rtk proxy git push origin rollback-deposits-dark                                           # 06:59Z, ls-remote 01d6b788
# Forge env: GET (copy kept mode 600 in session scratch, never committed) → append 2 lines → PUT → GET compare
#   PUT …/sites/3123752/environment {"environment": <before + "# BOOK-021 …" + "DEPOSITS_ENABLED=off">}   # 06:59:48Z, 202
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
SOURCE_REF=release-deposits-dark python3 ~/.claude/bin/resource-lock.py heavy -- bash scripts/release.sh   # 07:00:29–07:04:09Z, exit 0
# Forge auto-deployed `release` → 84708690 (07:04:08–07:05:58Z)
```
release.sh waited for another repo's heavy-lock holder, then: `npm ci` (838 packages), `✓ Compiled successfully`,
BUILD_ID `PRajyqK4EOgx51zJW845y`, scrub + secret scan clean, `+ 389dd13f...dc664039 -> release (forced update)` in one
try over HTTP/1.1; `ls-remote` of `refs/heads/release` = `dc664039` (`release-sh.log`, builder email redacted).
`RELEASE.json.source_ref` is `release-deposits-dark`; `source_commit` is the real main tip `dfdf38b6`.

## Verification
| time (UTC) | check | result |
|---|---|---|
| 06:59:48 | env PUT (AC-2) | 202; GET-after == the staged file; 67 → 69 lines, the first 67 byte-identical (no other line changed); `DEPOSITS_ENABLED` present, the four `STRIPE_*` names absent |
| 07:00:08 | box `.env` (site command 14949594, `ac2-env-box.log`) | `DEPOSITS_ENABLED` present and exactly `off`; the four `STRIPE_*` absent; 68 lines (66 before; Forge writes no final newline) |
| 07:04:08–07:05:58 | Forge deploy 84708690 (`forge-deploy-84708690.log`, admin email and id redacted) | already at dc66403; 25,363 MB free; bundle from `release-deposits-dark @ dfdf38b`, BUILD_ID checked; **npm ci: added 846 packages in 52s**, lockfile `ddadffbbe78c`; supabase CLI 2.98.2; **db push applied 097, 098, 099, 100, 101, 102, 103**, "Finished supabase db push" (3 NOTICEs: `IF EXISTS` drops of objects that did not exist yet); seeder idempotent; app and worker restarted, both RUNNING; `✓ Deploy complete` |
| 07:04:18–07:06:08 | memory during the deploy (site commands every ~18 s, `deploy-watch.log`) | MemAvailable 1,702 MB / swap 328 kB free at the start; lowest **470 MB** (07:05:29, npm ci, swap 16 kB free), above the 300 MB stop line; **just before the restart** (07:05:47, old pids still up) 1,633 MB / 156 kB; **just after** (07:06:08, new pids up 15 s) 1,868 MB / 22,528 kB; load peak 1.77. The box answered every sample |
| 07:06:48 | box after (site command 14949802, `box-after.log`) | RELEASE.json **`dfdf38b6`** / **`PRajyqK4EOgx51zJW845y`** == `.next/BUILD_ID`; checkout `dc664039`; app pid **1962697** (up 0:00:57), worker pid **1962774** (up 0:00:54); health :3100 200; site `.env` and `.next/standalone/.env` both have `DEPOSITS_ENABLED` exactly off and no `STRIPE_*`; `node_modules/stripe` 23.1.0; `.next/server/app/api/webhooks` = flowforge, payments, pos, whatsapp; `supabase migration list --linked` 101–103 local == remote; disk 57 %, MemAvailable 1,870 MB |
| 07:07:07 | public smoke (`ac4-public-smoke.log`) | `/api/health` **200**; `/b/<oh-my-client live token>` **200**, the form (date, time, number inputs), visible text has no deposit or payment word (the page's script payload carries the zh-HK message catalog, which now includes the deposit strings; that is translation data, nothing rendered); `GET /p/<random 32-hex>` **404**; `POST /api/webhooks/payments/stripe` (empty body) **404**; signed out: `/api/dashboard/settings/payments` 401, `…/payments/connect` and `…/payments/link` 405 (POST-only; before the deploy all three were 404, no route); `/api/poppy/<bicho>/availability` 200 with **10 times** over 2 open dates and no `deposit`/`payment`/`awaiting_deposit`; `/api/poppy/<oh-my-client>/availability` 200 (open, times null = any time), and its `openapi.json` 200, both with no deposit field (7,110 bytes, same size as before the deploy) |
| 07:07:16 | DB, read-only (`ac4-db.log`) | ledger **103** rows, tail **103**; `booking_deposits` 0, `merchant_payment_accounts` 0, `deposit_events` 0, `booking_deposit_refund_attempts` 0, `payment_link_states` 0; `booking_requests` with status `awaiting_deposit` or `lapsed`: 0 |
| 07:19:42 | logs +14 min (site command 14950152, `box-logs-10min.log`) | pids unchanged (up 0:13:53 / 0:13:50), health 200, MemAvailable 1,854 MB. App since its banner (`▲ Next.js 16.4.6`, `✓ Ready in 464ms`, the known `next start`/standalone warning): **3** error-level lines: 2 × `[Kapso] Error listing templates: WhatsApp configuration not found` (known since BOOK-012) and 1 × `[AgentBooking] rate limiter unavailable, allowing: Error` (pre-existing: 10 earlier hits in the same log, including one on the previous build at line 25317 just before the restart; `box-logs-history.log`). Worker since `Workers started: …`: **3** × `[sweepIntegrationQueues] pruneOrphanIntegrationEvents failed … Bad Request` (known since BOOK-012). 0 deposit/payment/Stripe lines in either log. **No new error class** |
| 07:20:03 | booking-reminders job 2216322 output (`box-cron-booking-reminders.log`) | the first run after the deploy that I read: `{"candidates":0,…,"unverifiedDeleted":0,"depositsLapsed":0,"sessionsClosed":0,"refundsRedriven":0,"lateRefundsRetried":0}`, no `error` key, so the two new deposit steps run and find nothing |

Not verified: Settings → Booking shows no Payments or Deposit blocks for a signed-in staff user. There is no pinned prod
test account (`ui-map/environments.md` prod row is TODO; no `secrets.local.json`), and the brief forbids a real
restaurant's account. Covered indirectly: the payments settings route answers 401 signed out (it 404s for an off
restaurant once signed in, per BOOK-021 route tests), and the switch is off for every restaurant on the box.

## Rollback
**Why the brief's "Forge redeploy of release-backup-389dd13" no longer works:** `389dd13f`'s checkout has migrations
only up to 096, and the ledger now has 097–103. deploy.sh runs `supabase db push --linked --include-all` under
`set -euo pipefail` **before** the restarts, and the CLI refuses with "Remote migration versions not found in local
migrations directory" (seen on this box in BOOK-012, 2026-11-26). The deploy fails, Forge reports it failed, and the
new code keeps serving. `migration repair --status reverted` is not the answer either: a later release would re-run
097–103 on top of existing objects.

**Rollback bundle (ruling 2):** branch **`rollback-deposits-dark`** @ **`01d6b788`**, pushed 06:59Z
(`ls-remote` = `01d6b788`) = `497b7927` (the code prod ran before) + the 7 migration files only. Proof
(`rollback-branch.log`): parent `497b7927`; `git diff --name-status 497b7927 rollback-deposits-dark` = exactly
`A 097…103`, 7 files, each blob identical to `88edd42e`'s. Its db push finds nothing pending, its lockfile is the old
one (deploy.sh runs `npm ci` back, removing `stripe`), and old code runs on the additive schema (AC-1c). ETR about
10 min (build ~4 min + upload + deploy ~2 min):
```
cd /Users/xavierau/Code/js/whatsapp-crm--release-deposits-dark     # or any clean worktree; refs are shared
rtk proxy git checkout rollback-deposits-dark                       # clean tree, .env.local/.env.production.local present
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
SOURCE_REF=rollback-deposits-dark python3 ~/.claude/bin/resource-lock.py heavy -- bash scripts/release.sh
rtk proxy git ls-remote origin refs/heads/release                   # the new rollback release SHA
# Forge auto-deploys `release`. Confirm on the box: RELEASE.json source_commit 01d6b788, db push "Remote database is
# up to date.", fresh daemon pids, public /api/health 200, POST /api/webhooks/payments/stripe 404 (no route).
```
Data: nothing to roll back. No deposit, account or link-state row exists (AC-4), and the migrations changed no
existing row. The tables and functions stay; old code ignores them.

**Env:** `DEPOSITS_ENABLED=off` needs no undo for a code rollback (old code ignores it). To remove it: Forge site env,
delete the two added lines (the comment and `DEPOSITS_ENABLED=off`), or PUT the GET-before copy (session scratch,
mode 600, not committed; 67 lines). Unset resolves to off anyway (R76).

## Cleanup
| item | state |
|---|---|
| remote `release-deposits-dark` (`dfdf38b6` = main tip) | deleted after the release (release.sh's `SOURCE_REF` only) |
| remote `rollback-deposits-dark` (`01d6b788`) | **kept** as the rollback bundle source |
| local ref `release-backup-389dd13` | kept for reference |
| worktree `../whatsapp-crm--release-deposits-dark` | kept until the records PR merges (it holds the docs branch) |
| main → develop sync | not needed: develop `88edd42e` is main's second parent; main's only extra commit is the merge |
