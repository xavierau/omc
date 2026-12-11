---
id: reviews/2026-12-10-prod-release-review
type: review
author: verifier
mode: prod-smoke
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
related: [kanban:EATS-007, kanban:INBOX-001, github:271, github:273, github:274, deploys/2026-12-10-eats365-name-release-runbook, deploys/2026-12-09-eats365-release-runbook, deploys/2026-12-10-eats365-completion-journey, deploys/2026-12-10-inbox-001-pilot-release, artifacts/2026-12-10-eats365-reward-coupon-name-handoff, reviews/2026-12-10-eats365-reward-coupon-name-review]
---
# Code Review: production release review, 2026-12-10 (EATS-007, release a1237a08)

## Summary
**Verdict: HEALTHY.** Prod serves release **`a1237a08`** (built from `main@347b14e1`, BUILD_ID `TF7bbu0R0s8KUgliKZUQh`).
The 04:38Z state in the brief (prod on `31f68524`) is out of date. The EATS-007 push went through at 09:30Z, and Forge
deployment **85360702** finished at 09:31:25Z. The code on the box, the served HTML, the route cache, the daemons, the
BullMQ workers and the migration ledger all agree on the new release. Nothing is half-applied.

Error and warning lines after the deploy match the same-length window before it, event for event. Every scheduled job
that has run since the deploy took its 2xx path. Nothing is failing for diners. Traffic since the deploy is close to
zero, though, so "healthy" here means healthy at idle (E8, E9).

The EATS-007 behaviour is **NOT OBSERVED** on real traffic. Prod has no active Eats365 integration: the only one is
the TEST integration, and it is inactive. No coupon has been issued since the deploy. The data precondition holds,
and the release's own TEST till call shows the intended names (E10).

**INBOX-001 can follow now**, with three conditions (Next Steps).

All checks ran 10:35–10:41Z (UTC throughout). Box: `ssh forge@34.158.58.133`, site root `/home/forge/app.ohmyclient.io`.
DB reads went through the INBOX pre-flight helper `q.sh` (Supabase Management API), with SQL on stdin and output on
stdout, under `SET SESSION default_transaction_read_only = on` (the server echoed `on`).

### Acceptance
| id | result | evidence |
|---|---|---|
| AC-IDENT | PASS: `a1237a08` / `347b14e1` is live. Prod no longer serves `31f68524` | E1, E2, E3, E4 |
| AC-DIFF | PASS: 9 commits / 4 PRs, each mapped to a record. One record is unversioned (🟡1). 0 migrations, ledger 108 | E5, E6 |
| AC-HEALTH | PASS | E2, E3, E7, E8, E9, E11 |
| AC-FEATURE | **NOT OBSERVED** on real traffic: no active Eats365 integration and no coupon issued since the deploy. Precondition verified; release TEST call showed the right names | E10 |
| AC-VERDICT | **HEALTHY**. INBOX-001 may follow under the conditions in Next Steps | all |

### Evidence
**E1 Provenance (box, 10:35:08Z).**
- `git rev-parse HEAD` = `a1237a08afaa9f9265892c2b45fa8f1b0404c8aa`.
- `RELEASE.json`: `source_ref rel-eats365-name`, `source_commit 347b14e1d0c660e5f97a1fe7a09e76ff291865da`,
  `build_id TF7bbu0R0s8KUgliKZUQh`, `built_at 2026-12-10T03:50:34Z`.
- `.next/BUILD_ID` = `TF7bbu0R0s8KUgliKZUQh` (mtime 09:31:06Z).
- Worktree dirt: only ` M supabase/.temp/cli-latest`, which was already there before this release.
- `origin/release` (ls-remote) = `a1237a08…`, the same as the box.
- The previous live release `91bb0a00` has `RELEASE.json` `source_commit 31f68524…`, BUILD_ID `-7jVaN5sTDiNNF1iBbGuU`.

**E2 Served build (public).**
- `GET https://app.ohmyclient.io/login` returned 200 (119,893 B). The page contains the new BUILD_ID once and the
  old one 0 times.
- 3 of the 14 `/_next/static` chunks it references (1 css, 2 js) returned 200.
- `.next/server/route-cache`: 0 files mention the old BUILD_ID and 84 mention the new one. The entries are from 09:31Z
  and 10:31Z, so the route-cache incident (2026-12-04) has not recurred.

**E3 Processes.**
| daemon | pid | started | was (pre-flight) |
|---|---|---|---|
| app daemon-746791 (`npm start`) | 1458022 | 09:31:19Z | 820678 |
| worker daemon-801730 (`tsx scripts/start-worker.ts`) | 1458074 | 09:31:23Z | 820749 |

Both were RUNNING with an uptime of 1:03:49. The restart took effect, so the deploy-without-restart incident class is
ruled out.

**E4 Forge deployments** (`GET …/sites/3123752/deployments?sort=-created_at`):
| id | status | commit | start | end |
|---|---|---|---|---|
| **85360702** | finished | `a1237a08` | 09:30:31Z | 09:31:25Z |
| 85231113 | finished | `91bb0a00` | 2026-12-09 04:49:36Z | 04:50:35Z |

No deployment is queued or running.

**E5 Range `31f68524..347b14e1`.** `31f68524` is an ancestor of `347b14e1`. The base of #270, `7fc8a240`, is already in
`31f68524`.
| commit | what | PR | record |
|---|---|---|---|
| `7e5f2b9f` | docs: EATS-001 release record (12-09) | #270 (merged 02:32:58Z) | `deploys/2026-12-09-eats365-release-runbook` (on main) |
| `ef36ddb7` | merge #270 | #270 | same |
| `083110e7` | **fix: reward name at the Eats365 till** (`src/domain/eats365/coupon-offer.ts` +4, 2 test files) | #271 (merged 03:08:41Z) | handoff `artifacts/2026-12-10-eats365-reward-coupon-name-handoff` (on main); journal `debugging_journals/2026-12-10-eats365-reward-coupon-till-name.md` (on main); review `reviews/2026-12-10-eats365-reward-coupon-name-review`, verdict APPROVED, **untracked in the owner's main checkout only** (🟡1) |
| `ca92dda5` | docs: EATS-007 dev handoff | #271 | same handoff |
| `f2b63cfe` | merge #271 | #271 | same |
| `54f6199f`, `0d066bf1` | docs: EATS-001 completion journey + handoff | #272 (merged 03:08:46Z) | `deploys/2026-12-10-eats365-completion-journey` (on main) |
| `f403aa3f` | merge #272 | #272 | same |
| `347b14e1` | release merge develop → main | #273 (merged 03:30:30Z) | `deploys/2026-12-10-eats365-name-release-runbook` (PR #274 into develop, merged 09:47:37Z; not on main yet) |

Outside `.claude-workspace/`, the only changes are `coupon-offer.ts`, its two test files, the journal and
`.claude/kanban.json`. No package, lockfile, `deploy.sh` or `supabase/` change. Every commit is accounted for, and no
code change lacks a record.

**E6 Migrations.** `git diff --name-only 31f68524 347b14e1 -- supabase/` is empty, so the range has no migrations. Both
release trees end at `108_stamp_card_reward_issue.sql`. On prod, `supabase_migrations.schema_migrations` has max `108`
(last five: 108, 107, 106, 105, 104) and 0 rows above 108. Code and ledger agree.

**E7 Logs: errors and warnings by event name.**
The daemon logs have no timestamps. The post window starts at the restart marker (app `> next start`, log line 27197;
worker `Worker started`, line 3345), about 64 min. For the app, the pre window is the same 13 `[StampRewards]` 5-min
ticks before the restart. For the worker, which has no tick line, it is the whole previous run (12-09 04:50Z → 12-10
09:31Z, about 28.7 h), compared per hour. A `[StampRewards] reconcile` line counts as an error only if its
`Failed`/`Errored` counter is above 0. That happened 0 times.
| source | event | post (~64 min) | pre (same 13 ticks) |
|---|---|---|---|
| app | `[Kapso] Error listing templates: WhatsApp configuration not found` | 8 | 10 |
| app | `⚠ "next start" does not work with "output: standalone"` | 1 (start banner) | 0 (none in that window; it prints on every start) |
| app | fatal / uncaught / unhandled / missing-module | 0 | 0 |
| worker | `[sweepIntegrationQueues] pruneOrphanIntegrationEvents failed` | 14 (one is the line before shutdown), about 13/h | 343 in 28.7 h, about 12/h |
| worker | other error lines | 0 | 4 (`processReceipt submission error` ×1, summary counters ×2, blank continuation lines) |

The worker shut down cleanly ("Workers shut down cleanly") and all 7 queues logged `Worker started`.
The site's nginx error log `/var/log/nginx/3123752-error.log` is 0 bytes and was last rotated 2026-12-09 00:00Z, so it
has logged no upstream error since then. The site has no access log.

**E8 Scheduled jobs.** These are server-level Forge jobs; the site-level list is empty. Each wrapper prints the
response body only on 2xx and otherwise exits 1 with `HTTP <code>` on stderr. Last runs, from
`/home/forge/.forge/scheduled-<id>.log`:
| job | cron | last run | result |
|---|---|---|---|
| 2090251 campaigns | `* * * * *` | 10:36:01Z | 2xx `{"enqueued":0,"skipped":0,"throttled":0}` |
| 2090252 sync-templates | `*/15` | 10:30:07Z | 2xx, 6 restaurants, all `synced:0` |
| 2090253 reconcile-orphan-messages | `*/10` | 10:30:02Z | 2xx `{"swept":0}` |
| 2216322 booking-reminders | `*/5` | 10:35:03Z | 2xx, all counters 0 |
| 2216323 booking-retention | `30 3 * * *` | 03:30:02Z (**before the deploy**) | 2xx `{"purged":0}`. Not run since the deploy; next run 2026-12-11 03:30Z |
| 2246944 stamp-rewards | `*/5` | 10:35:02Z | 2xx, `stampRewardsFailed 0`, `stampRewardsErrored 0` |

The set is unchanged from the pre-flight. There is no inbox-prune job yet.

**E9 Traffic and DB** (read-only, 10:39–10:41Z):
- The only rows created in any `public` table since 09:31:19Z, against the same-length window before it, are
  `integration_settings_audit` 2 vs 0 (the release's TEST key rotation and status change) and `conversation_windows`
  0 vs 1.
- `whatsapp_messages`: 0 rows queued in either window. The last one was queued at 03:02:40Z (an outbound burst of 825).
  Outbound statuses over the last 24 h: delivered 440, read 327, sent 30, failed 28. That predates the release.
- `pos_transactions` since the deploy: 0.

So the post-deploy window is close to idle, and the health verdict rests on the job runs, worker liveness and log
parity, not on diner traffic.

**E10 EATS-007 on prod.**
- `pos_integrations`: one row in all of prod, `374711d4` eats365 **inactive** (updated 09:33:20Z by the release's CAS).
  No real till can call `/member/query` today.
- Coupons issued since the deploy: 0 (0 of type reward).
- App log, all time: every `[eats365]` line with a sid is integration `374711d4` (TEST). Since the restart there have
  been 6 unauthenticated probes returning 401, one `member/query … status=200 code=0 by=member_id` (the release's T1
  at 09:33) and one 401 (T2).
- Data precondition: prod has 2 reward coupons, and both have `title` null and `description` set. The TEST reward
  `21db16e4…` has `type reward`, `title` null and `description "10% Off"`, so the new `couponName` branch returns
  "10% Off".
- The release's T1 payload, in git (`origin/docs/eats365-name-release-2026-12-10:…/till-T1-coupons.jsonl`), gives
  `21db16e4… name.default "10% Off"` and `09c57718… name.default "TEST Eats365 reward"`. It was recorded by the
  release dev, not re-run here: re-running it means rotating a key and activating the integration, which are state
  changes.

**E11 Box and queues.**
- Disk: 25,374 MB free (57% used).
- Memory: MemAvailable 1,902 MB.
- **Swap: 1,020 of 1,023 MB used**, but idle (`vmstat` si/so 0/0).
- Load: 0.69 / 0.28 / 0.21.
- Redis: 7 BullMQ worker connections (`bull:` base64 names for campaign-execution, event-dispatch, receipt-processing,
  email-send, integration-inbound, integration-outbound, agent-reply). All are 3,988 s old, so they belong to the
  09:31Z worker, and they were idle for 1–8 s.
- Managed DB backup: latest **2513241770 COMPLETED 2026-12-09T19:31Z**. WAL-G on, PITR off.

## 🔴 Critical (Must Fix)
None.

## 🟡 Important (Should Fix)
1. **The EATS-007 review is not in version control.**
   - Where: `.claude-workspace/reviews/2026-12-10-eats365-reward-coupon-name-review.md` (APPROVED) exists only as an
     untracked file (`??`) in the owner's main checkout. It is on no branch, and `git log --all` has no history of it.
   - Risk: a release shipped on that approval, but the approval survives only in one dirty checkout. A clean, reset or
     stash would lose it.
   - Fix: commit it on a docs branch into develop, the same way #274 handled the release record.
   - How to show it: `git status --short` on that path prints `??`.
2. **The backup freshness gate for INBOX-001 expires today.**
   - Problem: the INBOX runbook's step 2 needs a COMPLETED managed backup from the last 24 h. The latest is from
     2026-12-09T19:31Z, so it stops qualifying at **2026-12-10T19:31Z**. The next daily backup is due around then.
   - Risk: an INBOX-001 release that starts near 19:31Z either stalls at step 2 or runs migrations 109–114 against a
     backup older than the rule allows.
   - Fix: start the INBOX release before about 19:00Z, or wait until a 2026-12-10 backup shows COMPLETED.

## 🟢 Minor (Optional)
1. **Swap is 99.7% used** (1,020 of 1,023 MB) on the shared 4 GB box, but idle. It was the same at the
   AGENT-001/BOOK precedents and the INBOX pre-flight (1,048,276 of 1,048,572 kB). It is not caused by this release.
   The build runs off-box, so a release does not add pressure.
2. **Pre-existing noise in the logs**, at the same rate before and after: the worker's
   `pruneOrphanIntegrationEvents failed` (about 12/h) and the app's `[Kapso] Error listing templates: WhatsApp
   configuration not found` (about 10 per 13 ticks). These are not regressions. They are worth a ticket if they aren't
   tracked already.
3. The release record (#274) is on develop, not main. It reaches main with the next release; no action is needed.

## ✅ Strengths
- The release is fully traceable: `RELEASE.json`, `.next/BUILD_ID`, the served HTML, the route cache, the Forge
  deployment and `origin/release` all name the same build.
- No migration was in the range, so the rollback is code-only and the handle exists (`release-backup-91bb0a00`).
- The release left the TEST integration inactive with its key shredded, confirmed by the DB (E10).
- Since the deploy, the cron wrappers either took their 2xx path or (booking-retention) have not run yet. None
  painted a failure green.

## Open Questions
- Should the pre-existing `pruneOrphanIntegrationEvents` failure (worker, about 12/h, `Bad Request` per the 12-10
  record) get its own kanban item? It predates both the 12-09 and 12-10 releases.

## Verdict: APPROVED (release state: HEALTHY)
The release is complete and consistent. Nothing is in flight, and nothing is failing for diners. EATS-007 behaviour on
real traffic is NOT OBSERVED, because prod has no active Eats365 integration to produce any.

## Next Steps
**INBOX-001 can follow now**, provided that:
1. It starts after main's ruling on the order. The EATS-007 release that blocked W3 has landed, and `origin/release` =
   `a1237a08` matches the box. The rollback handle for INBOX is therefore `a1237a08`: fetch it as
   `release-backup-a1237a08`, not `91bb0a00`.
2. The backup gate is met: start before about 19:00Z today, or after a 2026-12-10 managed backup is COMPLETED (🟡2).
3. The scope is re-checked. `origin/develop` (`2b129721`) differs from `origin/main` outside `.claude-workspace/` only
   by `.claude/kanban.json` (+14). A develop→main release now carries INBOX-001 (once #269 merges) plus docs and
   kanban only, so EATS-007 no longer rides along.
   - The remote temp branch `rel-eats365-name` is gone (ls-remote), so its name can't clash. Use a new `SOURCE_REF`
     anyway.

Footprint of this review on the box:
- One helper script was copied to `/tmp/omc-review-logcount.py`, run, and deleted within the same command (about
  10:36Z). Every later script was piped through stdin.
- No file in the site root, `/home/forge/backups/`, the env, Forge, Redis or the DB was written. `q.sh` ran
  `SELECT`s only, under a read-only session.
