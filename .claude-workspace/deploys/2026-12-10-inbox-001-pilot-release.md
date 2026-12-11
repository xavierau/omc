---
id: deploys/2026-12-10-inbox-001-pilot-release
type: deploy
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
related: [kanban:INBOX-001, github:269, specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox, plans/2026-12-09-inbox-001-operator-inbox, reviews/2026-12-10-inbox-001-code-review, reviews/2026-12-10-inbox-001-code-review-r2, artifacts/2026-12-10-dev-inbox-001-w2e-handoff, artifacts/2026-12-10-dev-inbox-001-w2d-handoff, deploys/2026-11-19-agent-001-book-release-runbook, artifacts/2026-12-10-dev-inbox-001-w3-handoff, artifacts/2026-12-10-dev-inbox-001-w3r2-handoff, reviews/2026-12-10-prod-release-review, github:276, artifacts/2026-12-10-dev-inbox-001-w3r3-handoff, kanban:WAQ-015, github:278, artifacts/2026-12-10-dev-inbox-001-w3r4-handoff]
---

# Deploy: INBOX-001 operator inbox to production, switched on for OhMyClient only

## W3 r4 outcome (15:10–16:10Z): RELEASED; inbox ON for OhMyClient only
Prod serves **main `fbeb64fe`** (release PR **#278**), which carries INBOX-001 (#269) and WAQ-015 (#276). The release
branch is **`8481b9b3`**, BUILD_ID **`0268N-S_pisYEJvlLQbG3`**, Forge deployment **85401959**. Migrations 109–114 are
applied. `inbox_enabled_restaurants` holds only OhMyClient `2e578557-e903-4b1d-877e-598b43956c39`. Forge job
**2248954** `inbox-prune` runs daily at 20:15Z. The staff steps and every phone step are **NOT RUN** (no staff login; the
owner accepted this), so they stay in the Owner checklist below. Evidence: `deploys/evidence/2026-12-10-inbox-001-w3r4/`.

| step (UTC) | result | evidence |
|---|---|---|
| lock | `heavy` free at 15:10Z (gym-pa's holder had exited); no wait | — |
| refs 15:10:54 | main `347b14e1`, develop `979c9fca`, release `a1237a08`, feature `465488da`: same as r3 | `refs.log` |
| scope 15:11 and 15:22 (right before the release PR) | `origin/main..origin/develop` = #274 (docs), #275 (kanban), #276 WAQ-015, then #269. Outside the workspace: 142 files, every one in INBOX-001 (`979c9fca..465488da`), WAQ-015 (`347b14e1..979c9fca`) or kanban; nothing else. **Passes** | `scope-check.log`, `scope-check-pre-release-pr.log` |
| 1 gate 15:11:15–15:12:06 (heavy lock) | merged tree `574319d3` (= `465488da` tree = develop `348ad71b` tree = main `fbeb64fe` tree): **tsc 0, vitest 0**. 865 files passed, 43 skipped; 10,268 tests passed, 504 skipped, 2 todo. The day-view wall-clock test did not fail, so no re-run was needed | `gate-*.log`, `gate-*.exit` |
| 2 backup + exports 15:11–15:14 | managed **2513241770 COMPLETED 2026-12-09T19:31:18Z**. The release push was at 15:37Z, before 19:00Z, so it qualifies. Read-only baseline: ledger max 108, no inbox tables; `content_preview` Kushiro **8,977**, 長盈行 599, Bicho 507; members `unsubscribed` 0; marketing `opted_out` 0. Counts: 7 restaurants, `agent_silences` 0, `whatsapp_messages` 10,083, members 4,244, `consent_records` 4,243 | `pre-baseline.log`, `exports-r4.log` |
| prod before 15:14 | box HEAD `a1237a08`; RELEASE `347b14e1` / `TF7bbu0R0s8KUgliKZUQh`; app pid 1458022, worker 1458074; disk 25,332 MB free; MemAvailable 1.88 GB; load 0.16 | `prod-before.log` |
| 3 env 15:14:37 | `env_step.py apply`: GET 200 (28 keys) → GET copy on the box `forge-env-before.env` (600, 3,856 B) → PUT **202** → GET 29 keys (+1), key count 1, other lines unchanged. Box `.env` at 15:15:00: `grep -qE '^INBOX_ENCRYPTION_KEY=.+'` present, 1 line, value decodes to **32 bytes** (printed as a length only) | `env-apply.log`, `env-box-verify.log` |
| 4 PRs 15:22–15:33 | #269 ready → merged `--match-head-commit 465488da` → develop **`348ad71b`**. Release PR **#278** develop → main (CodeRabbit SUCCESS) merged `--match-head-commit 348ad71b` → main **`fbeb64fe`** | `pr-269-merge.log`, `release-pr.log` |
| 5 release 15:35–15:37 | rollback handle `release-backup-a1237a08` = `a1237a08`; `rel-inbox001` pushed at `fbeb64fe` (ls-remote equal). Uplink probe 7.5 MB/s. `release.sh` under the heavy lock, HTTP/1.1 + postBuffer: build `0268N-S_pisYEJvlLQbG3`, scan clean, `a1237a08...8481b9b3 (forced update)`, exit 0, **first attempt** (no 408) | `release-prep.log`, `uplink.log`, `release-sh.log`, `release-ls-remote.log` |
| 6 Forge deploy 15:37:17–15:37:52 | 85401959 `finished` on `8481b9b3`. `supabase db push` applied **109, 110, 111, 112, 113, 114**; route cache cleared; app and worker restarted RUNNING | `forge-deploy-watch.log`, `forge-deploy-85401959.log` |
| 7 verify 15:38:19 | box HEAD `8481b9b3`; RELEASE `source_commit fbeb64fe…`, `source_ref rel-inbox001`, `build_id` = `.next/BUILD_ID` = `0268N-S_pisYEJvlLQbG3`; route cache **absent**; app pid **1595245**, worker **1595314** (were 1458022 / 1458074); `/login` 200 embeds the new id once and the old one 0 times; chunk `/_next/static/chunks/37iqnemg7s-h5.js` 200; `/api/health` 200 (public and :3100); `/api/dashboard/inbox` and `/unread` **401** unauthenticated; `/api/cron/inbox-prune` 401 with no bearer (GET, POST) and with a wrong one. Ledger 108–114; RLS **on** for `inbox_conversations`, `inbox_messages`, `inbox_enabled_restaurants`, `inbox_status_parked`; `enabled` empty, no inbox rows. Logs since the restart: `Ready in 486ms` + the known standalone warning; worker drained cleanly and all 7 queues started | `post-deploy.log`, `logs-after-restart.log` |
| key at runtime | the app daemon runs `npm start` (`next start`), which loads `.env` itself, so the key is in `.env` and not in `/proc/<pid>/environ` (0 lines, as expected) | `key-runtime.log` |
| 8 switch 15:38:50 | `INSERT … ON CONFLICT DO NOTHING RETURNING` → `2e578557…`, `enabled_at 15:38:50.702Z`. Read back: `enabled` = **exactly** `["2e578557-e903-4b1d-877e-598b43956c39"]` | `switch.log` |
| 9 job 15:38:59 | server-level job **2248954** `inbox-prune`, user forge, cron `15 20 * * *`, command `bash /home/forge/app.ohmyclient.io/scripts/cron/run-cron-endpoint.sh inbox-prune /api/cron/inbox-prune 280`; `installed` 15:39:13Z; next run 2026-12-10T20:15Z. Jobs before: the 6 site jobs + 2 system jobs | `forge-job-create.log`, `forge-job-status.log`, `forge-jobs-before.json` |
| manual run 15:39:23–15:39:24 | same command on the box: exit 0, `{"bodiesPurged":0,"conversationsDeleted":0,"waMessagesPurged":0}`. `content_preview` non-null before = after: Kushiro **8,977 = 8,977**, 長盈行 599 = 599, Bicho 507 = 507 | `job-manual-run.log` |
| AC-OFF window | Read-only, 16:08:51Z. **No restaurant has inbox rows** (`inbox_conversations` and `inbox_messages` empty, `inbox_status_parked` 0); `enabled` = the pilot only. Members `unsubscribed` **0 → 0**; marketing `opted_out` **0 → 0** (no `opted_out` row in any category). `content_preview` unchanged (8,977 / 599 / 507). Daemons the same pids at 31 min uptime; health 200. Logs: there are no timestamps, so a minute line-marker on the box (`marks.sh`, from 15:11:50Z) cuts the windows: before 15:11:50–15:36:50 (25 min, all it has), after 15:37:50–16:07:51 (30 min). Error/warn by event, before → after. App: `[Kapso] Error listing templates` 4 → 4; `[StampRewards] reconcile` 5 → 6 (it matches only because of its `stampRewardsFailed` counter name); **new in the window: `Error: The Server Reference ID did not match the expected format. Received "x"` ×3** (+ its `failed-to-find-server-action` line). That is **not from this release**: the app has **no** server actions (`'use server'` in 0 files before and after; the release adds none). Every such line in the log, about 40 since the log began, under earlier builds (e.g. lines 27034/27046 under the 12-09 build), received the literal ID `"x"`. So these are outside requests with a junk `Next-Action` header. The previous build saw none in its 6 h. The site has no access log (Forge `access_log off`), so the sender is unknown. Worker: `[sweepIntegrationQueues] pruneOrphanIntegrationEvents failed` 5 → 6 (pre-existing, per 5 min). Verdict: no rise attributable to the release; **no rollback** | `ac-off.log`, `ac_off.py`, `server-action-check.log` |

**Late check (22:22Z, read-only; `late-check.log`):** the first scheduled run of job 2248954 at **20:15:01Z** logged `{"bodiesPurged":0,"conversationsDeleted":0,"waMessagesPurged":0}` (`/home/forge/.forge/scheduled-2248954.log`). The 2026-12-10 managed backup **2523290438** is COMPLETED (19:31:15Z). Still: `enabled` = the pilot only, no inbox rows, `content_preview` 8,977 / 599 / 507, members `unsubscribed` 0, marketing `opted_out` 0. App and worker hold the same pids (uptime 6:44); health 200.

## W3 r3 outcome (11:02–14:32Z): BLOCKED at the release gate, the machine's heavy lock is held; no prod write
Owner go and ruling 1a (WAQ-015 rides along) were in hand, and the scope check passed. The gate step queued on the
machine-wide `heavy` lock at about 11:05Z and **never got it**. The holder is another repo's build:
`resource-lock.py heavy -- ./gradlew testDebugUnitTest assembleDebug assembleRelease`, PID 71745, cwd
`/Users/xavierau/Code/kolin/gym-pa`, holding it since about 11:02Z. Its gradle daemon (PID 32931) last wrote to its log
at 11:02:48Z ("Starting 20th build") and has written nothing in the 3.5 h since. At 14:31Z the daemon was at 627% CPU.
So it is either hung or spinning. The release build (`release.sh`, step 5) needs the same lock. The rules say never
kill the holder and never bypass the lock, so r3 stopped there.
Evidence: `deploys/evidence/2026-12-10-inbox-001-w3r3/heavy-lock-holder.log`.

| check (read-only) | result |
|---|---|
| refs (`ls-remote`, 11:02Z) | main `347b14e1`, develop `979c9fca`, release `a1237a08` (= box), feature `6ec01cc2` |
| scope `origin/main..origin/develop` | #274 (EATS-007 record, docs), #275 (`.claude/kanban.json` only), #276 WAQ-015 (`75352c66`, `979c9fca`: the 15 `src/` files + journal + kanban). Nothing else: **passes** the `fixed` scope rule. `scope-check.log` |
| merged tree | `origin/develop` is an ancestor of `6ec01cc2`. `origin/develop..origin/main` holds only the release merge commits `dfdf38b6`, `31f68524`, `347b14e1` (no tree diff). `git merge-tree origin/main 6ec01cc2` is clean, and its tree `c0b76059` equals `6ec01cc2`'s tree, so gating this tree gates the release |
| feature delta vs develop (outside the workspace) | INBOX-001 only: `src/**` inbox, migrations 109–114, `.env.example`, `scripts/inbox-w2-*`, kanban. No package, lockfile, `deploy.sh` or `scripts/release.sh` change |
| backup | **2513241770 COMPLETED 2026-12-09T19:31:18Z**, the latest. It qualifies until 19:00Z today. After that the release needs the 2026-12-10 backup (due around 19:31Z) to be COMPLETED |
| prod (11:04Z) | box HEAD `a1237a08`; `RELEASE.json` source_commit `347b14e1`; BUILD_ID `TF7bbu0R0s8KUgliKZUQh`; app pid 1458022, worker pid 1458074 (uptime 1:33); disk 25,370 MB free; MemAvailable 1.9 GB; swap full but idle; load 0.13 |
| DB baseline (11:04:12Z, read-only session, `pre-baseline.json`) | ledger max 108, none ≥ 109; no inbox tables; `content_preview` non-null: Kushiro **8,977**, 長盈行 599, Bicho 507; members `unsubscribed` **0**; `consent_records` marketing `opted_out` **0** (no `opted_out` row in any category) |
| Forge env (names only) | GET 200, 28 keys, `INBOX_ENCRYPTION_KEY` **absent**, so it was not written |
| Forge jobs | the 6 server-level jobs as in the prod review; no inbox-prune |
| daemon logs | line marks at 11:04:33Z: app 27,242, worker 3,370 (box `logmarks.txt`) |
| `run_inbox_prune` (113) | its `whatsapp_messages` purge is scoped by `EXISTS inbox_enabled_restaurants`, and the pilot has 0 `content_preview` rows, so the first run should purge nothing outside the inbox tables |

**State after r3:** develop, main, `release`, PR #269 (still draft), the DB, the Forge env and the Forge jobs are unchanged.
Writes by r3:
- this record, the evidence folder and the handoff, on the feature branch;
- on the box: `pre.sql`, `pre.json`, `logmarks.txt` and a refreshed `managed-backups.json` in `/home/forge/backups/2026-12-10-inbox-001/`;
- in the tree: `.env.production.local` copied in (gitignored, not opened).

**To resume (r4):** first free the heavy lock. Someone with authority over gym-pa (owner, or main via that session)
stops or finishes PID 71745. Then run § Runbook from step 1. The scope check is recorded, and the env-step script and SQL files
(`deploys/evidence/2026-12-10-inbox-001-w3r3/`: `env_step.py`, `pre.sql`, `post.sql`, `switch.sql`) are ready. `env_step.py check|apply` prints
names and counts only, saves the GET copy on the box before the PUT, and refuses if the key is already there. If the run starts after 19:00Z, first
wait for the 2026-12-10 managed backup to show COMPLETED. Re-take the DB baseline and the log marks at that point,
because the 11:04Z ones will be stale.

## W3 r2 outcome (10:43–10:55Z): BLOCKED again at the scope check; nothing changed
The r1 blocker is gone: prod serves `a1237a08` (main `347b14e1`, EATS-007), and `origin/release` = `a1237a08` = the
box (`reviews/2026-12-10-prod-release-review`). **A new one replaces it.** The brief's fixed scope check ("right before
the release PR") fails:

| check (10:43–10:55Z, read-only) | result |
|---|---|
| refs (`ls-remote`) | main `347b14e1`, develop **`979c9fca`**, release `a1237a08`, feature `b4ad18f8` |
| `origin/main..origin/develop` | `e10166f0`, `9f7b28f7`, `26d4862e` (#274 EATS-007 record, docs), `f8fa6ef0`, `2b129721` (#275 SEC-007 kanban only), **`75352c66`, `979c9fca` (#276 WAQ-015 "STOP opts out of marketing only", merged by xavierau 10:41:55Z)** |
| outside `.claude-workspace/` | `.claude/kanban.json` **plus WAQ-015 code**: `src/app/api/webhooks/whatsapp/{handlers,member-handlers,my-card-handler,join-and-image-handlers,join-consent,fallback-menu,system-replies}.ts`, `src/application/resubscribe-marketing.ts` (new), `src/domain/services/command-keywords.ts`, `src/infrastructure/supabase/repositories/member-repository.ts`, 8 test files, `debugging_journals/2026-12-10-stop-revokes-all-consent.md`. No `supabase/`, package, lockfile, `deploy.sh` or `scripts/` change |
| `escalate_if` 1 | **hit**: a develop → main release now ships WAQ-015 with INBOX-001. The review's snapshot (`2b129721`, kanban only) was taken one minute before #276 merged |
| #269 vs develop (`git merge-tree`, no write) | conflicts: `.claude-workspace/{INDEX.md,active/deploys.md,handoffs.md}`, `.claude/kanban.json` (append-only rows) and **`src/app/api/webhooks/whatsapp/__tests__/handlers.test.ts`**: WAQ-015's hoisted `membersUpdate` spy vs INBOX's `agent-config-repository` mock at the same spot. Keeping both blocks is the mechanical resolution. `handlers.ts`, `member-handlers.ts`, `system-replies.ts` auto-merge; INBOX's `recordUnsubscribe` then calls WAQ-015's `revokeMarketingConsentForUnsubscribe` (marketing only), the same writes as develop's `handleUnsubscribe` |
| interaction to rule on | INBOX's handover gate exempts only STOP (`handover-gate.ts` `isStop` → `record_stop_only`). WAQ-015's new `START` / `訂閱` / `重新訂閱` route is not exempt, so during a handover (pilot only) a diner's START is swallowed: no resubscribe, no reply. Untested in the merged tree |
| backup gate | latest managed backup `2513241770` COMPLETED 2026-12-09T19:31Z: qualifies until **19:00Z today** (brief) |
| staff login | `~/.config/omc-inbox/staff-login` **absent**: AC-WALK is BLOCKED, and the staff steps join the Owner checklist below |

**State after r2:** develop, main, `release`, PR #269 (still draft), the DB, the Forge env (`INBOX_ENCRYPTION_KEY` still
absent) and the Forge jobs are unchanged. The only write is this record and the r2 handoff, on the feature branch.

**To unblock (main's call):** (a) release WAQ-015 together with INBOX-001. That needs the owner's go for WAQ-015 on prod,
plus a ruling on START during a handover (exempt START in `inboundGate` like STOP, or accept it for the pilot); or
(b) release WAQ-015 first on its own, then INBOX-001; or (c) cut the release from `main` + #269 only. (c) breaks the
develop → main flow, and every release record so far used develop → main. r3 then runs § Runbook unchanged, with
the rollback handle **`a1237a08`** (`release-backup-a1237a08`), not `91bb0a00`.

### Staff steps added to the Owner checklist (AC-WALK not run: no staff login)
Staff login of OhMyClient on `https://app.ohmyclient.io` (zh-HK only). All **NOT RUN**.

| # | step | expected | result |
|---|---|---|---|
| S1 | Log in; open the sidebar | 收件箱 item present, with an unread badge once step 1 has run | NOT RUN |
| S2 | Open 收件箱 | list shows the conversation(s); none of another restaurant's | NOT RUN |
| S3 | Open the thread | inbound, bot ("Automated") and staff bubbles in order | NOT RUN |
| S4 | Open the template panel | approved templates listed; sending outside the 24 h window only via a template | NOT RUN |
| S5 | Reply in Chinese, then a long multi-paragraph text; double-click Send | each arrives once on the phone; no duplicate bubble | NOT RUN |
| S6 | Resolve, then Reopen | moves to Resolved (read-only), then back to Open | NOT RUN |

## W3 r1 outcome (04:38–04:45Z)

**Outcome: BLOCKED before any release step. Nothing merged into develop or main, nothing pushed to `release`, no
DB, env, Forge-job or box write.** Only read-only pre-flight ran (below). Two reasons, both in the brief's `escalate_if`:

1. **Main holds unreleased work other than INBOX-001.** Prod serves `main@31f68524` (release `91bb0a00`, BUILD_ID
   `-7jVaN5sTDiNNF1iBbGuU`). Since then release PR **#273** (merged by xavierau 03:30:30Z) put **EATS-007** on main
   (`347b14e1`): `src/domain/eats365/coupon-offer.ts` +4 and two test files, no migration. A release of main now ships
   EATS-007 too.
2. **That EATS-007 release is in flight from another session** (`deploys/2026-12-10-eats365-name-release-runbook`,
   worktree `../whatsapp-crm--release-eats365-name`, remote temp branch `rel-eats365-name` at `347b14e1`, built and
   scanned candidate `a1237a08` pinned as local ref `release-candidate-347b14e`). Its last entry (04:10–04:12Z):
   "NOT pushed, uplink not freed" (two `HTTP 408` on the ~110 MiB publish push). Two releases force-pushing the same
   orphan `release` branch would overwrite each other, so W3 must not start until main rules on the order.

Stage: POC (`WT_STAGE=poc`, no `stages/mature.md` import). Hosting: the existing Forge box (server 1149990, site
3123752); `fly-deploy` and the Cloudflare rules do not apply. Go: owner 2026-12-10 (O7), relayed by main.

## Scope (planned)
- PR **#269** (`feature/inbox-001-operator-inbox` → develop): INBOX-001 W1–W2e, migrations **109–114**, routes under
  `/api/dashboard/inbox/*`, `/dashboard/inbox`, `GET|POST /api/cron/inbox-prune`. It was CONFLICTING with develop
  (only `.claude-workspace/handoffs.md` and `poc-log.md`, append-only rows). **Resolved mechanically in merge commit
  `4823fa7f`** (develop `f403aa3f` into the branch, both sides' rows kept, no code conflict). PR #269 is still a draft
  with no CI checks.
- Delta prod → planned release, outside `.claude-workspace/`: EATS-007 (above) + INBOX-001. `package.json`,
  `package-lock.json`, `deploy.sh`, `scripts/release.sh` unchanged against `31f68524`, so deploy.sh skips `npm ci`.
- Migrations 109–114 create and alter only new objects (`inbox_*` tables and functions, `inbox_enabled_restaurants`).
  No trigger and no ALTER on an existing table. Existing tables change only when `run_inbox_prune` (cron) or
  `resolve_inbox_conversation` (staff) runs. Old code ignores every new object.
- New env: `INBOX_ENCRYPTION_KEY` (base64, 32 bytes). `INBOX_ENCRYPTION_PREVIOUS_KEYS` stays unset.
- New Forge Scheduled Job: inbox-prune, daily.

## Pre-flight (read-only, 04:38–04:45Z)
Box dir `/home/forge/backups/2026-12-10-inbox-001/` (700, files 600): `q.sh` and `backups.sh` copied from the
EATS-007 dir (path rewritten; token read from the site `.env`, never printed), `pf.sql`, `pf.json`.

| check | result |
|---|---|
| prod | box `RELEASE.json` `source_commit 31f68524…`, `.next/BUILD_ID` `-7jVaN5sTDiNNF1iBbGuU`; app daemon-746791 pid **820678**, worker daemon-801730 pid **820749** (uptime 23:48) |
| pilot match | `name/slug ilike omc, oh%my%client, ohmyclient`: **exactly one**, `2e578557-e903-4b1d-877e-598b43956c39` "OhMyClient" slug `oh-my-client`, status active. 7 restaurants total |
| pilot AI mode | **`auto`** (the AGENT-001 runbook recorded shadow on 11-19; it has changed since). Under O4/O6, AI on means contact-us keeps today's redirect/form flow; handover comes from keywords, the agent's `handoff_to_staff`, or a staff reply |
| other modes | Bicho auto, 釧 Kushiro shadow; Golden Wave, Wall Street, 冬蔭牛牛, 長盈行 off |
| ledger | max **108** (105–108 present); no row ≥ 109 |
| inbox objects | `inbox_conversations`, `inbox_messages`, `inbox_enabled_restaurants`, `inbox_status_parked`: all absent |
| AC-JOB baseline | `whatsapp_messages.content_preview IS NOT NULL` per restaurant: Kushiro `96676002…` **8,977**, 長盈行 `1398d9a8…` 599, Bicho `55f33c80…` 507 (04:39:52Z). OFF restaurant for the before/after check: **Kushiro** |
| backup | managed physical **2513241770 COMPLETED 2026-12-09T19:31:18Z** (also 12-08, 12-07); WAL-G on, PITR off |
| env (names only, `grep -q`) | `INBOX_ENCRYPTION_KEY` **absent**, `INBOX_ENCRYPTION_PREVIOUS_KEYS` absent, `CRON_SECRET` set, `APP_URL` set, `SUPABASE_ACCESS_TOKEN` set |
| locale | `NEXT_PUBLIC_DEFAULT_LOCALE` is in the box `.env` and `.env.production.local` (= zh-HK): prod serves **zh-HK only**. An en walk is not possible on prod |
| Forge jobs (this site) | 2090251 campaigns, 2090252 sync-templates, 2090253 reconcile-orphan-messages, 2216322 booking-reminders, 2216323 booking-retention, 2246944 stamp-rewards. No inbox-prune |
| box | disk 25,448 MB free; MemAvailable 1,249 MB; **swap 1,048,276 / 1,048,572 kB used** but idle (`vmstat 2 4`: si/so 0 after the first sample), load 1.00. Same state as the AGENT-001/BOOK precedents; the build runs off-box and there is no `npm ci` |
| prod staff login | no pinned prod test account (`ui-map/environments.md` prod row is TODO) |
| key | generated on this Mac: `~/.config/omc-inbox/inbox-encryption-key` (dir 700, file 600), base64 that decodes to 32 bytes (checked without printing). Not yet on the box |
| uplink | sdkmanager pid 54281 (the EATS-007 runbook's hog) has exited; NordVPN still connected. Not re-measured (the EATS-007 session owns the next push) |

## Runbook (planned; run only after main's ruling on the order)
Order: gate → backup exports → env key → release PRs → release.sh → deploy.sh applies 109–114, then restarts →
verify → switch the pilot on → Forge job → one run → walks.
```
# 0. Worktree: this tree (branch at 4823fa7f or later). Copy env files in (gitignored, never opened):
cp /Users/xavierau/Code/js/whatsapp-crm/.env.local /Users/xavierau/Code/js/whatsapp-crm/.env.production.local \
   /Users/xavierau/Code/js/whatsapp-crm--inbox-001/
# 1. Gate on the merged tree (heavy lock): tsc, vitest, exit codes to files
python3 ~/.claude/bin/resource-lock.py heavy -- bash -c 'npx tsc --noEmit; echo $? > gate-tsc.exit; npx vitest run > gate-vitest.log 2>&1; echo $? > gate-vitest.exit'
# 2. Backup: re-run backups.sh (latest must be COMPLETED within 24 h) + exports of the tables 109–114 read or write
#    (restaurants, agent_silences row counts; whatsapp_messages content_preview counts per restaurant). Stop if it fails.
# 3. Env, BEFORE the release push so deploy.sh's restart loads it: Forge GET …/sites/3123752/environment → save the
#    GET copy (600) in the box dir → append INBOX_ENCRYPTION_KEY=<file content> → PUT {"environment": …}.
#    Verify with grep -qE '^INBOX_ENCRYPTION_KEY=.+' on the box; never print.
# 4. PR #269 ready → merge into develop (--merge, --match-head-commit) → release PR develop → main (--merge).
# 5. rtk proxy git fetch origin refs/heads/release:refs/heads/release-backup-<sha>   # rollback handle
rtk proxy git checkout -B rel-inbox001 origin/main; rtk proxy git push origin rel-inbox001   # ls-remote == HEAD
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
  GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
  SOURCE_REF=rel-inbox001 python3 ~/.claude/bin/resource-lock.py heavy -- bash scripts/release.sh
git ls-remote origin refs/heads/release                       # new sha
# 6. Forge deploy (automatic): deploy.sh → `supabase db push --linked --include-all` (109–114, ledger rows) →
#    clear_route_cache → restart app + worker. A failed push stops the deploy with the old code serving.
# 7. Verify (AC-REL/AC-MIG): RELEASE.json source_commit == main tip; served "b" buildId == .next/BUILD_ID;
#    new pids; /api/health 200; a /_next/static chunk from /login 200; ledger 109–114; RLS on for every inbox table;
#    inbox_enabled_restaurants 0 rows; /api/dashboard/inbox 401 unauthenticated; /api/cron/inbox-prune 401 w/o bearer.
# 8. Switch on (CAS-safe, one row), SQL in a file via q.sh:
INSERT INTO inbox_enabled_restaurants (restaurant_id, note)
  VALUES ('2e578557-e903-4b1d-877e-598b43956c39', 'INBOX-001 pilot') ON CONFLICT (restaurant_id) DO NOTHING
  RETURNING restaurant_id, enabled_at;
SELECT restaurant_id FROM inbox_enabled_restaurants;          -- exactly the pilot id
# 9. Forge job (POST /servers/1149990/sites/3123752/scheduled-jobs):
#    {"name":"inbox-prune","command":"bash /home/forge/app.ohmyclient.io/scripts/cron/run-cron-endpoint.sh inbox-prune /api/cron/inbox-prune 280",
#     "user":"forge","frequency":"custom","cron":"15 20 * * *"}
#    20:15Z = 04:15 HKT, after the 19:31Z managed backup. One manual run of the same command on the box,
#    then Kushiro's content_preview count before == after.
```

## Owner checklist (phone journeys; all NOT RUN)
Needs a real phone that is **not** a staff phone, sending WhatsApp to OhMyClient's number, and a staff login of
OhMyClient open on `https://app.ohmyclient.io/dashboard/inbox` (zh-HK UI, sidebar 收件箱). Pilot AI mode is
**auto**. Run in order; each step's result goes in the right column.

| # | step (phone unless noted) | expected | result |
|---|---|---|---|
| 1 | Send `你好，測試收件箱 inbox test` | Today's bot reply (the AI agent answers). Within 10 s the inbox lists the conversation with the inbound text, the bot reply as an "Automated" bubble, and the sidebar badge +1 | NOT RUN |
| 2 | Send `人工` | Exactly one reply, in the diner's language: `已轉交我們的同事，他們會盡快在此回覆你。` (zh-HK) or `We've passed you to our team; they'll reply here.` (en) (`system-replies.ts` `handoverAck`, sent by `handover-ack.ts`). The conversation shows the awaiting-staff chip and banner | NOT RUN |
| 3 | Send `hi`, then `menu`, then a photo | **No reply of any kind** for 3 min (no AI, no menu, no command reply, no receipt prompt). All three appear in the thread; unread rises by 3 (the photo as a "[image] message" placeholder) | NOT RUN |
| 4 | Send `人工` again | Nothing sent (the ack goes out once) | NOT RUN |
| 5 | Staff: type a Chinese reply, e.g. `你好！我哋係 OhMyClient 團隊，請問有咩幫到你？`, press Send twice quickly | Arrives on the phone **once**; the bubble's ticks go sent → delivered → read after the phone opens it | NOT RUN |
| 6 | Staff: click Resolve | Conversation moves to Resolved (read-only, Reopen shown); badge drops by its unread | NOT RUN |
| 7 | Send `hi` | Normal bot handling again (the AI answers); the conversation reopens in Open | NOT RUN |
| 8 | Tap the contact-us button (or send `CONTACT`) | **Today's flow** (redirect or form), no handover and no ack, because the AI is on (O4, O6) | NOT RUN |
| 9 | Send a free-text request for a person without any keyword, e.g. `我想搵餐廳同事傾包場` | Either the agent answers it, or it calls `handoff_to_staff`: then the conversation turns awaiting staff and no bot reply follows; resolve afterwards (step 6) | NOT RUN |
| 10 | Another restaurant's staff login (any non-OhMyClient tenant) | No 收件箱 item in the sidebar; `/dashboard/inbox` 404 | NOT RUN |

### WAQ-015 phone steps (every restaurant; added r3; all NOT RUN)
A member's phone, on a restaurant number with **no** open handover (a non-pilot restaurant, or OhMyClient after step 6).
| # | step | expected | result |
|---|---|---|---|
| W1 | Send `STOP` | One reply saying promotions stop, and that the member card still works. The member stays a member; marketing consent turns `opted_out` | NOT RUN |
| W2 | Send `MY CARD` (or tap the card button) | The member card still comes back as before | NOT RUN |
| W3 | Send `START` (also try `訂閱` / `重新訂閱`) | One reply saying promotions are back on. Marketing consent turns `opted_in` and the member is active | NOT RUN |
| W4 | Pilot only: while a conversation is awaiting staff, send `START` | No reply (silent during a handover, W2f); the resubscribe is still recorded; the message shows in the inbox thread | NOT RUN |

Coexistence (Q3/O2): if OhMyClient's number also runs the WhatsApp Business App, replies typed on the phone app will
not appear in the thread. That is expected in slice 1.

## Rollback
1. **Inbox off for everyone at once, no redeploy** (ETR < 1 min): run as postgres via `q.sh`
   ```sql
   DELETE FROM inbox_enabled_restaurants WHERE restaurant_id = '2e578557-e903-4b1d-877e-598b43956c39' RETURNING restaurant_id;
   ```
   Every restaurant is then back to today's behaviour: no inbox rows, no handover gate, the staff inbox 404s, and the
   prune leaves `whatsapp_messages` alone. Open handovers stop gating the bot at once.
2. **Job off:** `DELETE /servers/1149990/scheduled-jobs/2248954` (a server-level job, like the other six).
3. **Code** to the release before this one (r4 handle `release-backup-a1237a08`, BUILD_ID `TF7bbu0R0s8KUgliKZUQh`):
   `rtk proxy git push --force-with-lease=refs/heads/release:8481b9b3c147e0d3fc06c764dfeedc20d80f833f origin release-backup-a1237a08:refs/heads/release`,
   then check that `ls-remote` reads `a1237a08afaa9f9265892c2b45fa8f1b0404c8aa`. Forge redeploys the EATS-007 build. Restore takes about 3 min.
   This also takes WAQ-015 off prod. Do step 1 first, so no handover is left open on old code.
4. Migrations 109–114 are additive and stay; old code ignores them. A DB revert is a separate owner decision.
   `INBOX_ENCRYPTION_KEY` can stay in the env (old code ignores it). Rows it sealed can't be read without it, so keep the local copy.

## State left behind (r4)
| item | state |
|---|---|
| develop / main | `348ad71b` (#269 merged) / **`fbeb64fe`** (#278), == prod source |
| `origin/release` | **`8481b9b3`** (BUILD_ID `0268N-S_pisYEJvlLQbG3`) |
| local refs | `release-backup-a1237a08` (rollback handle); `rel-inbox001` (also on the remote at `fbeb64fe`; delete when convenient: `rtk proxy git push origin --delete rel-inbox001`) |
| prod DB | ledger 109–114; `inbox_enabled_restaurants` = the pilot only |
| Forge | env +`INBOX_ENCRYPTION_KEY` (GET copy `forge-env-before.env` on the box); job 2248954 |
| box `/home/forge/backups/2026-12-10-inbox-001/` | helpers, SQL, JSON results, `forge-env-before.env` (holds the site secrets, 600), `marks.sh` + `marks-r4.log` (a minute log-line marker; it stops by itself after 240 samples, ~19:11Z). No key file. Delete the dir once the pilot is settled |
| `~/.config/omc-inbox/inbox-encryption-key` | keep: rows sealed with it cannot be read without it |

## State left behind (r1–r3)
| item | state |
|---|---|
| branch `feature/inbox-001-operator-inbox` | merge commit `4823fa7f` (develop into the branch) + this record; pushed |
| PR #269 | still a draft into develop; conflicts resolved by `4823fa7f` |
| `~/.config/omc-inbox/inbox-encryption-key` | created (700/600); not on the box |
| box `/home/forge/backups/2026-12-10-inbox-001/` | `q.sh`, `backups.sh`, `pf.sql`, `pf.json`, `managed-backups.json`; read-only results only |
| develop, main, `release`, DB, Forge env/jobs | unchanged by this run |
