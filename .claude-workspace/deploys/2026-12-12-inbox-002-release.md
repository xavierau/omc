---
id: deploys/2026-12-12-inbox-002-release
type: deploy
author: dev
created: 2026-12-12
status: active
supersedes: null
superseded_by: null
related: [kanban:INBOX-002, github:281, github:288, specs/2026-12-11-inbox-002-assignment-live-updates, plans/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-11-inbox-002-assignment-live-updates, artifacts/2026-12-11-inbox-002-w1-impl, artifacts/2026-12-11-inbox-002-w2-impl, artifacts/2026-12-11-inbox-002-w2r3-impl, deploys/2026-12-10-inbox-001-pilot-release, deploys/2026-12-11-waq-017-release]
---

# Deploy: INBOX-002 slice 2 (assignment, locked composer, live updates) to production

## Outcome: RELEASED; inbox still on for OhMyClient only
Prod serves **main `69bc4995`** (release PR **#288**), which carries INBOX-002 (#281, squash `4e53aa50`) and the two
WAQ-017 docs PRs (#286, #287). Release branch **`eccfa647`**, BUILD_ID **`GyymmPvcq-0wc223hmxTP`**, Forge deployment
**85580143** (03:10:07–03:10:57Z). Migration **115** applied by deploy.sh before the app and worker restarts.
`inbox_enabled_restaurants` = OhMyClient `2e578557-e903-4b1d-877e-598b43956c39` only (unchanged). No env, job or data
change. The anon Realtime probe is refused. The positive two-staff live journey is **NOT RUN** (BLOCKED on the owner:
no second staff login), see the Owner checklist. Evidence: `deploys/evidence/2026-12-12-inbox-002-release/`.
Owner approval: 2026-12-12 "merge and release and cleanup" (squash #281, release PR, Forge deploy, worktree cleanup).

| step (UTC) | result | evidence |
|---|---|---|
| lock 01:46 | `heavy` free at the start | — |
| refs 01:47 | main `cc1ed290`, develop `608e6122`, release `d1f7aee8` (= box HEAD), feature `4c89d4f2` | `refs.log` |
| 2 backup 01:47:09 | managed **2533279947 COMPLETED 2026-12-11T19:31:14Z** (6 h 16 min old: passes the 24 h gate); WAL-G on, PITR off | `pre-baseline.log` |
| 2 DB baseline 01:47:10 (read-only session) | ledger ≥113: 113, 114, **116** (115 absent, as expected; 116 = WAQ-017). No `assigned_*` columns, no `inbox_live_signals`, no inbox table in `supabase_realtime`, no inbox triggers. `enabled` = the pilot only. Pilot inbox rows: 1 conversation, 4 messages. Members `unsubscribed` 0; marketing `opted_out` 1 | `pre-baseline.log` (`state.sql`) |
| prod before 01:47:18 | box HEAD `d1f7aee8`; RELEASE `cc1ed290` / `rel-waq017` / `es2_BJUWBY-WcsBrTb_ac`; app pid 1979966, worker 1980040 (uptime 17:06); disk 25,289 MB free; MemAvailable 1.79 GB; load 0.25 | `prod-before.log` |
| log marks 01:46:34 | minute line marker started on the box (`/home/forge/backups/2026-12-12-inbox-002/marks.sh` → `marks-r4.log`, 300 samples, stops by itself ~06:46Z) | — |
| 4a merge #281 02:23 | **refused: CONFLICTING.** develop had moved (#286/#287, WAQ-017 records) and both sides appended to `.claude-workspace/poc-log.md`. Resolved on the branch by merging `origin/develop` and keeping both sides (the branch's three INBOX-002 lines, then develop's two WAQ-017 lines; the branch's older WAQ-017 line was the same line develop had edited, so develop's copy stays). No marker left, no `U` entry; the code delta vs develop stayed 56 files / +5397 −97. Commit **`be2f2702`**, normal push, `ls-remote` equal | `merge-281-conflict.log` |
| 4a merge #281 02:40:21 | squash-merged `--match-head-commit be2f2702` → develop **`4e53aa50`**. Tree of develop == tree of `be2f2702` (empty diff) | `release-pr.log`, `scope-check.log` |
| scope 02:40:39 | `origin/main..origin/develop` = `4e53aa50` (#281) + #286/#287 (docs). All 56 files outside the workspace are in the #281 squash. `package.json`, lockfile, `deploy.sh`, `scripts/release.sh`, `.env.example`: unchanged. New `process.env` names occur in tests/scripts only; no runtime `src` file in the delta reads `process.env`. **Passes** | `scope-check.log` |
| 4b release PR 02:40:54–02:43:27 | **#288** develop → main (CodeRabbit SUCCESS, CLEAN) merged `--merge --match-head-commit 4e53aa50` → main **`69bc4995`** | `release-pr.log` |
| 5 prep 02:47:45 | rollback handle `release-backup-d1f7aee8` = `d1f7aee876d367ec065afbb103bd38c096cad099` (built from main `cc1ed290`). `.env.local` already in the tree, `.env.production.local` copied in; both byte-identical to the primary checkout (sha256 compared, never opened), gitignored. `rel-inbox002` pushed at `69bc4995` (`ls-remote` equal) | `release-prep.log` |
| 5 release.sh 02:48:04–03:10:12 | under the heavy lock, HTTP/1.1 + postBuffer. **Waited 14 min for the lock** (holder PID 1975, a live phpunit run in `upworkds/wineuncomplicated--hp3-start-free`; acquired ~03:02Z, under the 30 min escalation line). Build `GyymmPvcq-0wc223hmxTP`, scan clean, `d1f7aee8...eccfa647 (forced update)`, **exit 0**, first attempt | `release-sh.log`, `release-ls-remote.log` |
| 6 Forge deploy 03:10:07–03:10:57 | **85580143 `finished`** on `eccfa647`. Order in the log: lockfile unchanged (no npm ci) → `Applying migration 115_inbox_assignment_live_signals.sql...` (line 26) → `Finished supabase db push` (27) → `Restarting daemons` (32) → stop app → route cache cleared → app RUNNING → worker restarted RUNNING → `Deploy complete`. **F5 holds**: 115 before both restarts (deploy.sh runs `supabase db push --linked --include-all` at line 267 under `set -euo pipefail`, restarts from line 308) | `forge-deploy-watch.log`, `forge-deploy-85580143.log`, `forge-deploy-script.log` |
| 7 verify 03:11:16 | box HEAD `eccfa647`; RELEASE `source_commit 69bc4995…`, `source_ref rel-inbox002`, `build_id` = `.next/BUILD_ID` = `GyymmPvcq-0wc223hmxTP`; route cache **absent** (both paths); app pid **2385761**, worker **2385834** (were 1979966 / 1980040); `/login` 200 embeds the new id once, the old one 0 times; chunk 200; `/api/health` 200 public and :3100. Box tree shows `M supabase/.temp/cli-latest` (the CLI's own version stamp) | `post-deploy.log` |
| AC-PROD-HTTP 03:11:16 | unauthenticated: `GET /api/dashboard/inbox` **401**, `/unread` 401, **`/assignees` 401**, **`POST /api/dashboard/inbox/<random uuid>/assign` 401** | `post-deploy.log` |
| AC-PROD-DB 03:11:27 (read-only) | ledger 113, 114, **115**, 116. `inbox_conversations` has `assigned_user_id` + `assigned_at`. `inbox_live_signals` exists, **RLS on**, replica identity default; one policy `inbox_live_signals_select` (SELECT, `authenticated`); grants: SELECT to `authenticated` and `service_role` only (+ owner `postgres`), nothing to `anon`. `supabase_realtime` holds `inbox_live_signals`. Triggers `inbox_messages_live_signal`, `inbox_conversations_live_signal`. Functions `inbox_claim_conversation`, `inbox_assign_conversation`, `discard_inbox_staff_send`, `inbox_emit_live_signal` present. `enabled` = **exactly** `["2e578557-e903-4b1d-877e-598b43956c39"]`. Pilot rows 1 / 4 (unchanged); members `unsubscribed` 0, marketing `opted_out` 1 (unchanged) | `post-db.log` |
| AC-PROD-RT 03:11:31–03:12:31 | anon key only, no session, `postgres_changes` INSERT + UPDATE on `inbox_live_signals` filtered `restaurant_id=eq.<pilot>` (same shape as `src/lib/inbox-live-channel.ts`). Frames: join reply `ok` at +1.5 s (`SUBSCRIBED`), then at +4.9 s a `system` **`status: error`**: `Unable to subscribe to changes … invalid column for filter restaurant_id` (Realtime's `has_column_privilege(anon, …)` check, as in the W2 journal). **0 events** in 60 s; heartbeats only. **PASS** (refused). Tokens redacted in the log | `rt-anon-probe.log`, `rt-anon-probe.mjs` |
| AC-WINDOW 03:41:44 | Method of INBOX-001 r4 AC-OFF (`ac_window.py`: minute line marks, error/warn lines keyed by event). Before **02:40:35–03:10:35** (30 min), after **03:11:35–03:41:35** (30 min; the restart fell between the 03:10:35 and 03:11:35 marks). App: `[Kapso] Error listing templates` **4 → 4**; `[StampRewards] reconcile` **6 → 6** (matches only by its counter name). Worker: `[sweepIntegrationQueues] pruneOrphanIntegrationEvents failed` **6 → 6** (pre-existing, every 5 min). **No new event.** Restart lines: `next start` `Ready in 537ms` + the known standalone warning; worker drained cleanly, all 7 queues started. At 03:41: same pids (uptime 30:43), health 200; DB re-read unchanged (ledger 113–116, `enabled` = pilot, rows 1 / 4, `supabase_realtime` still holds `inbox_live_signals`). Verdict: nothing attributable to the release; **no rollback** | `window-compare.log`, `window.log`, `ac_window.py` |
| cleanup 03:42:09–03:42:45 (from the main checkout) | Proof first: `git diff --name-only be2f2702 origin/main` = **0 files** and `4c89d4f2..origin/main` outside the workspace/kanban = 0, so every INBOX-002 change is in main. Then: `sh scripts/inbox-slot-db.sh down` (WT_SLOT=16) removed `wt16-inbox-slot-pg`; `supabase stop --project-id whatsapp-crm-wt16 --no-backup` removed the stack (containers **7 → 0**, wt16 volumes **2 → 0**; other stacks untouched). Untracked `AGENTS.md` (not ours, 679 B) moved to `/Users/xavierau/Code/js/whatsapp-crm--inbox-002.AGENTS.md.saved`. `hooks/worktree_remove.py` released slot 16. The first `git worktree remove` refused: `supabase stop` had rewritten the tracked `supabase/.temp/cli-latest`; restored from HEAD, then `git worktree remove` **ok** (no `--force`). Local `feature/inbox-002-assignment-live` deleted (was `be2f2702`, restore: `git branch feature/inbox-002-assignment-live be2f2702`), local `rel-inbox002` deleted (was `69bc4995`). Remote feature branch **kept** at `be2f2702`. After: `git worktree list` has no inbox-002, slot registry has no entry, `docker ps -a` shows **no wt16 container**. The main checkout's dirty files were not touched | `cleanup.log` |

## Owner checklist: two-staff live journey on prod (BLOCKED on the owner, NOT RUN)
Needs two staff logins of **OhMyClient** (the second one is pending from the owner; this run created, invited or
impersonated nobody) and one phone that is not a staff phone. Prod UI is zh-HK. Use two different browsers (or one
normal + one private window) side by side, both on `https://app.ohmyclient.io/dashboard/inbox` (sidebar 收件箱).
Do not reload either window during steps 2–7.

| # | who | step | expected | result |
|---|---|---|---|---|
| 1 | phone | Send `人工` to OhMyClient's number (opens a handover so the conversation sits in the inbox) | Both staff windows list the conversation within ~3 s, with no reload; it shows under **未指派** (Unassigned) and its chip reads 未指派 | NOT RUN |
| 2 | staff A | Open it, click **指派給我** (Assign to me) | A's chip turns 由你負責. **Within 3 s, with no reload**, B's list and open thread show 由 A 負責 and B's composer locks with `只有 A 可以回覆。如要接手，請指派給自己。` | NOT RUN |
| 3 | staff B | Type a draft (e.g. `測試草稿`) in the locked thread, then click **指派給我** to take over | B becomes the assignee (由你負責); **B's draft is still in the box**. Within 3 s A's composer locks naming B | NOT RUN |
| 4 | staff A | Type a reply and press Send (A is no longer the assignee) | Nothing is sent to the phone; A sees `已由 B 負責。` / `你的草稿已保留。` and A's draft stays | NOT RUN |
| 5 | staff B | Send the draft | Arrives on the phone **once**; A sees the new bubble within 3 s, no reload | NOT RUN |
| 6 | staff A | **我的** (Mine) and **未指派** (Unassigned) views | The conversation is in B's 我的, not in A's, and not in 未指派 | NOT RUN |
| 7 | staff A | Turn Wi-Fi off for ~20 s, then back on (or DevTools → Network → Offline, then Online) | The banner `重新連線中… 每 10 秒更新一次` shows while offline and goes away after reconnecting; a phone message sent while A was offline appears without a reload | NOT RUN |
| 8 | staff B | Resolve the conversation | Both windows move it to Resolved within 3 s | NOT RUN |

Slice-1 Owner checklist (phone steps 1–10, W1–W4) in `deploys/2026-12-10-inbox-001-pilot-release` still applies.

## Rollback
1. **Inbox off for everyone, no redeploy** (ETR < 1 min), as in INBOX-001:
   `DELETE FROM inbox_enabled_restaurants WHERE restaurant_id = '2e578557-e903-4b1d-877e-598b43956c39' RETURNING restaurant_id;` (via `q.sh`).
2. **Code** to the previous release (handle `release-backup-d1f7aee8`, BUILD_ID `es2_BJUWBY-WcsBrTb_ac`, main `cc1ed290`, WAQ-017):
   `rtk proxy git push --force-with-lease=refs/heads/release:eccfa64790f5dbe6071e93edb9e4cfa40f6ada63 origin d1f7aee876d367ec065afbb103bd38c096cad099:refs/heads/release`,
   then `ls-remote` must read `d1f7aee8…`; Forge redeploys (~3 min). The commit is kept locally by the branch
   `release-backup-d1f7aee8` (shared by every checkout of the repo, so it survived the worktree removal).
3. Migration 115 is additive and stays. The slice-1 app keeps working on it (`list_inbox_conversations`' new parameter has a
   default; the replaced `finish_inbox_*` keep their signatures). A DB revert is a separate owner decision; the SQL is in 115's header.

## State left behind
| item | state |
|---|---|
| develop / main | `4e53aa50` (#281) / **`69bc4995`** (#288), == prod source |
| `origin/release` | **`eccfa647`** (BUILD_ID `GyymmPvcq-0wc223hmxTP`) |
| remote branches | `feature/inbox-002-assignment-live` kept (`be2f2702`); `rel-inbox002` at `69bc4995` (delete when convenient: `rtk proxy git push origin --delete rel-inbox002`) |
| local refs | `release-backup-d1f7aee8` (rollback handle) |
| records | this record + evidence: docs PR into develop (`docs/inbox-002-release-2026-12-12`). Kanban INBOX-002 → done with the release note: **PR #289** (`docs/inbox-002-kanban-done`, kanban only), left open because `.claude/` never counts as a low-risk merge under the push guard; it needs a human/main merge |
| prod DB | ledger 115 added; `inbox_enabled_restaurants` unchanged (pilot only) |
| Forge | env and jobs unchanged |
| box `/home/forge/backups/2026-12-12-inbox-002/` | `q.sh`, `backups.sh`, `state.sql`, `post-verify.sh`, `ac_window.py`, `marks.sh`, `marks-r4.log`, `pre.json`, `post.json`, `managed-backups.json`. No secret file. Delete once the slice is settled |
| worktree | `/Users/xavierau/Code/js/whatsapp-crm--inbox-002` removed, slot 16 released, wt16 stacks gone; `/Users/xavierau/Code/js/whatsapp-crm--inbox-002.AGENTS.md.saved` holds the untracked AGENTS.md that was in the tree |
