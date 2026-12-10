---
id: deploys/2026-12-10-inbox-001-pilot-release
type: deploy
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
related: [kanban:INBOX-001, github:269, specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox, plans/2026-12-09-inbox-001-operator-inbox, reviews/2026-12-10-inbox-001-code-review, reviews/2026-12-10-inbox-001-code-review-r2, artifacts/2026-12-10-dev-inbox-001-w2e-handoff, artifacts/2026-12-10-dev-inbox-001-w2d-handoff, deploys/2026-11-19-agent-001-book-release-runbook, artifacts/2026-12-10-dev-inbox-001-w3-handoff]
---

# Deploy: INBOX-001 operator inbox to production, switched on for OhMyClient only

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

Coexistence (Q3/O2): if OhMyClient's number also runs the WhatsApp Business App, replies typed on the phone app will
not appear in the thread. That is expected in slice 1.

## Rollback
1. **Inbox off for everyone at once, no redeploy** (ETR < 1 min): run as postgres via `q.sh`
   ```sql
   DELETE FROM inbox_enabled_restaurants WHERE restaurant_id = '2e578557-e903-4b1d-877e-598b43956c39' RETURNING restaurant_id;
   ```
   Every restaurant is then back to today's behaviour: no inbox rows, no handover gate, the staff inbox 404s, and the
   prune leaves `whatsapp_messages` alone. Open handovers stop gating the bot at once.
2. **Job off:** `DELETE /servers/1149990/sites/3123752/scheduled-jobs/<id>`.
3. **Code** to the release before this one (handle fetched in step 5):
   `rtk proxy git push --force origin release-backup-<sha>:refs/heads/release`, then check that `ls-remote` reads the old SHA.
4. Migrations 109–114 are additive and stay; old code ignores them. A DB revert is a separate owner decision.
   `INBOX_ENCRYPTION_KEY` can stay in the env (old code ignores it). Rows it sealed can't be read without it, so keep the local copy.

## State left behind (this run)
| item | state |
|---|---|
| branch `feature/inbox-001-operator-inbox` | merge commit `4823fa7f` (develop into the branch) + this record; pushed |
| PR #269 | still a draft into develop; conflicts resolved by `4823fa7f` |
| `~/.config/omc-inbox/inbox-encryption-key` | created (700/600); not on the box |
| box `/home/forge/backups/2026-12-10-inbox-001/` | `q.sh`, `backups.sh`, `pf.sql`, `pf.json`, `managed-backups.json`; read-only results only |
| develop, main, `release`, DB, Forge env/jobs | unchanged by this run |
