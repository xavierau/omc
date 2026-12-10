---
id: deploys/2026-12-10-eats365-name-release-runbook
type: deploy
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
related: [kanban:EATS-007, github:271, github:273, reviews/2026-12-10-eats365-reward-coupon-name-review, deploys/2026-12-09-eats365-release-runbook, deploys/2026-12-10-eats365-completion-journey, artifacts/2026-12-10-eats365-name-release-handoff]
---

# Deploy: EATS-007 reward-coupon till name: `main` @ `347b14e1` to production

**Outcome: DEPLOYED and verified, 2026-12-10 09:30Z.** Prod serves release **`a1237a08`** (`main@347b14e1`),
BUILD_ID **`TF7bbu0R0s8KUgliKZUQh`**. At the till, the TEST reward coupon now shows the reward's name **"10% Off"**
and the TEST staff coupon shows its own name **"TEST Eats365 reward"**. Every other till field is unchanged from the 12-10 record.
No message was sent. The TEST integration is inactive again and its key is shredded. See § Second resume below.

History: the gate passed and release PR #273 merged (`main` = `347b14e1`). The first two release.sh pushes (03:4xZ,
03:51Z) ended in `RPC failed; HTTP 408` over a ~97 KB/s uplink. The 04:10Z resume found the link still busy and did not
push. The second resume (09:26Z) measured 1.69 MB/s and pushed the already-built commit in 2 minutes.

Stage: POC. Hosting: the existing Forge box (server 1149990, site 3123752). Go: the owner, 2026-12-10 ("yes" to releasing
the EATS-007 fix), relayed by main.

## Scope
- develop `f403aa3f` → main. Outside `.claude-workspace/`, the delta `31f68524..f403aa3f` is exactly the briefed list:
  `src/domain/eats365/coupon-offer.ts` (+4), `src/domain/eats365/__tests__/coupon-offer.test.ts`,
  `src/app/api/integrations/eats365/__tests__/member-query.test.ts`,
  `debugging_journals/2026-12-10-eats365-reward-coupon-till-name.md` and `.claude/kanban.json`. No migration, and no package or lockfile change.
- Release PR **#273**: MERGEABLE/CLEAN (CodeRabbit status SUCCESS), merged with `--merge --match-head-commit f403aa3f` at
  03:30:30Z. Merge commit **`347b14e1`** has parents `31f68524` and `f403aa3f`. `git diff origin/develop origin/main` is empty.
- Executed from the fresh detached worktree `../whatsapp-crm--release-eats365-name` (from `origin/develop` `f403aa3f`).
  `.env.local` and `.env.production.local` were copied in (gitignored, never opened or printed).

## Pre-flight (read-only, 03:14–03:16Z)
- [x] **Gate** on `f403aa3f` under the heavy lock: `npm ci` exit 0, `tsc --noEmit` exit 0, `vitest run` exit 0.
      Result: **842 files passed / 37 skipped, 10,005 tests passed, 425 skipped, 2 todo**. Exit codes come from files
      (`gate-*.exit`). It was a fresh worktree, so `npm ci` ran.
- [x] **Ledger**: max `108` (104–108 present), **0 rows above 108** (`box-pf-ledger.json`). `supabase/migrations` at
      `f403aa3f` ends at `108_stamp_card_reward_issue.sql`.
- [x] **Backup**: latest managed physical backup **2513241770, COMPLETED 2026-12-09T19:31:18Z**, WAL-G on, PITR off
      (`box-managed-backup-latest.json`). There is no DB change, so no exports were taken.
- [x] **Env names** on the box are non-empty: `CRON_SECRET`, `SUPABASE_ACCESS_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`,
      `NEXT_PUBLIC_SUPABASE_URL`, `REDIS_URL`, `APP_URL` (6 of 6).
- [x] **Prod before**: box HEAD `91bb0a00`, RELEASE.json `source_commit 31f68524`, BUILD_ID `-7jVaN5sTDiNNF1iBbGuU`;
      app daemon-746791 pid 820678, worker daemon-801730 pid 820749 (uptime 22:25 at 03:15Z).
- [x] **TEST integration** `374711d4…`: `inactive`, `key_rotated_at 2026-12-10T02:38:52.404Z` (read-only `check`
      phase; restaurant name verified as OhMyClient).
- [x] **Restore point**: `origin/release` `91bb0a00` fetched as local ref **`release-backup-91bb0a00`** (not pushed).

## Runbook (as executed, UTC)
```
cd /Users/xavierau/Code/js/whatsapp-crm
rtk proxy git worktree add --detach ../whatsapp-crm--release-eats365-name origin/develop   # f403aa3f
cp .env.local .env.production.local ../whatsapp-crm--release-eats365-name/
resource-lock.py heavy -- bash -c 'npm ci; npx tsc --noEmit; npx vitest run'             # 0/0/0 (exit files)
gh pr create --base main --head develop                                                  # #273
gh pr merge 273 --merge --match-head-commit f403aa3f53ad2e2a0cd55ad4436a077fab296b8f       # 347b14e1
rtk proxy git fetch origin refs/heads/release:refs/heads/release-backup-91bb0a00
rtk proxy git checkout -B rel-eats365-name origin/main; rtk proxy git push origin rel-eats365-name   # ls-remote 347b14e1
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
  GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
  SOURCE_REF=rel-eats365-name resource-lock.py heavy -- bash scripts/release.sh            # attempt 1: exit 1, HTTP 408
# same command, attempt 2 at 03:46Z                                                       # exit 1, HTTP 408
git ls-remote origin refs/heads/release                                                    # still 91bb0a00
```
- Attempt 1: BUILD_ID `xGDHDARTLKzjarc18EPLr`, bundle scan `clean`, push `HTTP 408` (`release-sh-attempt1.log`).
  Orphan commit `427ae15a` (unpushed).
- Attempt 2: BUILD_ID `TF7bbu0R0s8KUgliKZUQh`, bundle scan `clean`, push `HTTP 408` (`release-sh-attempt2.log`).
  Orphan commit **`a1237a08`**, pinned as local ref **`release-candidate-347b14e`** so gc keeps it. Its tree is
  that build (`.next/BUILD_ID` in the worktree = `TF7bbu0R0s8KUgliKZUQh`), message `Built from rel-eats365-name @ 347b14e1…`.
- SSH push is not an option: the Mac's GitHub SSH key authenticates as a different account that is not a
  collaborator on the repo.

## Resume (when the uplink allows ~110 MiB in a few minutes; executed 09:28Z, see § Second resume)
Push the commit release.sh already built and scanned:
```
cd /Users/xavierau/Code/js/whatsapp-crm--release-eats365-name
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
  GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
  rtk proxy git push --force origin release-candidate-347b14e:refs/heads/release
git ls-remote origin refs/heads/release        # must read a1237a08afaa9f9265892c2b45fa8f1b0404c8aa
```
Alternatively, re-run release.sh exactly as above. It rebuilds, so the BUILD_ID will differ. Then do the post-deploy checks, the
till check and the cleanup in the brief (EATS-007) and the 12-09 runbook.

## Resume attempt (2026-12-10 04:10–04:12Z): NOT pushed, uplink not freed
Dispatched after the owner's "push". Pre-push checks passed: `release-candidate-347b14e` = `a1237a08afaa9f9265892c2b45fa8f1b0404c8aa`,
its `RELEASE.json` `source_commit` = `347b14e1d0c660e5f97a1fe7a09e76ff291865da` (build_id `TF7bbu0R0s8KUgliKZUQh`),
`origin/release` still `91bb0a00b48e…`. The uplink measured **99 KB/s, then 36 KB/s** (`evidence/…/uplink.log`).
NordVPN was still connected and the other session's Android sdkmanager (java pid 54281) was still downloading at
about 1.35 MB/s. At those speeds the 110 MiB pack takes 20–53 min, the same conditions that gave both 408s, so the push was
**not attempted**. That keeps the one allowed retry for when the link is actually free. Nothing changed on GitHub, the box or the DB.
`wt-finish --eats365-name` was refused again (local `main` 45a10231 is stale; 0 commits outside `origin/main`;
`evidence/…/wt-finish-resume.log`).

Unblock: stop sdkmanager pid 54281 (or let it finish) and pause NordVPN, then re-measure. A 4 MB probe should finish
in under ~10 s (≥400 KB/s, so the push takes about 5 min). Alternatively, push from another network. Then run § Resume unchanged.

## Second resume (2026-12-10 09:26–09:35Z): DEPLOYED
Dispatched after the owner's second "push" (the Android sdkmanager download had ended).

**Uplink** (`uplink.log`, 4,000,000 B POST to speed.cloudflare.com/__up, the same method as before):
| time | speed | |
|---|---|---|
| 09:26:46Z | 137,701 B/s in 29.0 s | below 400 KB/s. sdkmanager no longer running, NordVPN tunnel still up |
| 09:28:19Z | **1,687,226 B/s in 2.4 s** | ≥ 400 KB/s, so pushed |

**Pre-push checks:** `release-candidate-347b14e` = `a1237a08afaa…`. `git show a1237a08:RELEASE.json` gives `source_commit`
**`347b14e1d0c6…`**, `source_ref rel-eats365-name`, `build_id TF7bbu0R0s8KUgliKZUQh`, `built_at 2026-12-10T03:50:34Z`.
`ls-remote release` read `91bb0a00` before the push.

**Push**, run in the background, 09:28:31 → 09:30:29Z, exit **0**, first attempt, no retry needed (`push-resume.log`, `.exit`):
```
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
  GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
  rtk proxy git push --progress --force-with-lease=refs/heads/release:91bb0a00b48e10fbdefb5b1cb0fb1048907d39e2 \
  origin release-candidate-347b14e:refs/heads/release
#  + 91bb0a00...a1237a08 release-candidate-347b14e -> release (forced update)
git ls-remote origin refs/heads/release        # a1237a08afaa9f9265892c2b45fa8f1b0404c8aa
```

**Deploy:** Forge deployment **85360702** ran `finished` on `a1237a08`, 09:30:31 → 09:31:25Z (`forge-deployments.log`).
The box checkout was at `a1237a08` by 09:31:15Z.

### Post-deploy verification (all pass)
| check | result |
|---|---|
| provenance | box HEAD **`a1237a08`**. RELEASE.json `source_commit 347b14e1…`, `source_ref rel-eats365-name`, `build_id` **`TF7bbu0R0s8KUgliKZUQh`** == `.next/BUILD_ID`. The only dirt is ` M supabase/.temp/cli-latest` (pre-existing). `.next/server/route-cache` is absent (cleared on restart) (`post-deploy-provenance.log`) |
| served build | public `/login` 200 embeds `TF7bbu0R0s8KUgliKZUQh` once and `-7jVaN5sTDiNNF1iBbGuU` **0** times |
| health | `https://app.ohmyclient.io/api/health` **200**; local :3100 200 |
| routes | all six `/api/integrations/eats365/*` POSTs **401** `{"message":"Unauthorized"}` without a key; `/api/cron/stamp-rewards` **401** without a bearer (GET, POST) and with a wrong one (`post-deploy-routes.log`) |
| daemons | app daemon-746791 pid **1458022**, worker daemon-801730 pid **1458074** (were 820678 / 820749). Both were RUNNING with the same pids at 2:29, 3:20 and 4:43 uptime (`post-deploy-stability.log`) |
| stamp-rewards job | the 09:35Z tick (Forge job 2246944) logged `[StampRewards] reconcile {"scanned":0,…,"stampRewardsErrored":0}`. That is the only line matching the error grep, and it matches only because of the counter's name |
| logs | app: `Ready in 566ms` + the known standalone warning, then only `[eats365]` lines; 0 fatal/uncaught/unhandled/missing-module/error lines. Worker: start banner and the pre-existing `sweepIntegrationQueues … Bad Request` line only |
| ledger | max **108** (104–108 by name), **0** above 108 (`post-ledger.log`). No migration in this release |
| box | MemAvailable ~1.9 GB, load 1.2 |

### Till check (AC-3, TEST rows only; `box-till-*.log`)
The box script `till.sh` has an EXIT trap that always CAS-revokes and shreds the key. Start T0 = 09:33:04Z.
| time | step | result |
|---|---|---|
| 09:33:05 | G0, S0 snapshots; `check` | OhMyClient name verified; integration `inactive` |
| 09:33:09 | `rotateEats365Key` (actor null) | key only in `test-key` (600, on the box), never printed; `key_rotated_at` 09:33:09.753Z |
| 09:33:11 | `setEats365Status` → active | `{ok: true, status: active}` |
| 09:33:12 | **T1 member/query** (TEST member `a4feb399…`, by member_id) | **200** |
| 09:33:20 | `updatePosIntegrationIfMatches` CAS active→inactive | `true`, `inactive` |
| 09:33:21 | T2 member/query with the key | **401** `{"message":"Unauthorized"}` |
| 09:33:21 | `shred -u test-key` | gone (`ls`: No such file) |

T1 `coupon_list` (`till-T1-coupons.jsonl`) against the 12-10 C4 answer (`till-baseline-1210-C4-coupons.jsonl`):
| coupon | name.default 12-10 | name.default now |
|---|---|---|
| `21db16e4-b709-4136-b5ec-dfda71471109` (reward) | "10% off" | **"10% Off"** |
| `09c57718-b5a5-49d5-841b-c837cc5ceddd` (TEST staff coupon) | "10% off" | **"TEST Eats365 reward"** |

With `name` removed, both entries are **identical** to 12-10 (`diff` empty): `offer_list` (type 1 10% / type 5 `000001`),
`condition_list []`, `has_end_time true`, `end_time` 1799462346819 / 1799384003223, `is_referring_store_defined_discount
false`. Points 32 and stamps `1/10 — Lover Card` are also unchanged.

No send, nothing else written (G0 09:33:05Z → G1 09:33:31Z):
- Every table count is unchanged except `integration_settings_audit` 2 → 4. The two new audit rows are on the TEST integration (`eats365_key`,
  `status`, actor null).
- No coupons, cards, pos_transactions, events or redemptions since T0.
- **Outbound `whatsapp_messages` since T0, all restaurants: 0.** `whatsapp_messages` for the TEST member: 0 at S0 and S1.
- S0 → S1 for the TEST member are identical apart from the integration's `key_rotated_at`/`updated_at`.

### Cleanup (AC-4)
- Box dirs `/home/forge/backups/2026-12-09-eats365/` (5.3 MB: 12-09 helpers, pre-release table exports, logs) and
  `/home/forge/backups/2026-12-10-eats365-complete/` (80 KB) were listed and then deleted at 09:34:02Z. `ls` now fails on both
  (`box-cleanup.log`). Neither held a key file.
- Owner's main checkout: `fetch origin main` exit 0. `merge --ff-only origin/main` was **refused** (exit 1, HEAD stays
  `45a10231`): "Your local changes … would be overwritten by merge: `.claude-workspace/active/deploys.md`,
  `.claude/kanban.json`", plus 55 untracked `.claude-workspace/` files in the way (`main-ff.log`). Nothing was stashed, reset or
  deleted.
- `wt-finish /Users/xavierau/Code/js/whatsapp-crm--eats365-name` was **REFUSED** with "fix/eats365-reward-coupon-name has 185 commit(s)
  not in main" (it compares with the stale local `main`). `origin/main..fix/eats365-reward-coupon-name` = 0, and the tree is clean.
  Left in place, no `--force` (`wt-finish.log`).

## Rollback
If prod breaks: `rtk proxy git push --force-with-lease=refs/heads/release:a1237a08afaa9f9265892c2b45fa8f1b0404c8aa
origin release-backup-91bb0a00:refs/heads/release`. It must read `91bb0a00b48e…`, and Forge redeploys the 12-09 build
(BUILD_ID `-7jVaN5sTDiNNF1iBbGuU`). No migration and no DB change, so code only. The restore takes about 3 min (the push is
small, since GitHub already has the objects, plus a ~1 min deploy).

## State left behind
| item | state |
|---|---|
| `main` | `347b14e1`, == prod source |
| `origin/release` | **`a1237a08`** (BUILD_ID `TF7bbu0R0s8KUgliKZUQh`) |
| local refs (owner checkout's repo) | `release-backup-91bb0a00` (rollback handle), `release-candidate-347b14e` (`a1237a08`, now also on `release`) |
| TEST integration `374711d4…` | `inactive`, key shredded, `key_rotated_at` 09:33:09.753Z |
| box `2026-12-09-eats365/`, `2026-12-10-eats365-complete/` | deleted 09:34:02Z |
| box `2026-12-10-eats365-name/` (this release's helpers, till script and raw logs; no key) | listed, then deleted 09:43:36Z, after this record was pushed (PR #274); `ls` fails after (`box-cleanup.log`) |
| remote `rel-eats365-name` | `347b14e1` (== `origin/main`); not deleted (the brief does not list it); delete when convenient: `rtk proxy git push origin --delete rel-eats365-name` |
| worktree `--release-eats365-name` | removed after the docs PR push (`git worktree remove`); local branches `rel-eats365-name` and `docs/eats365-name-release-2026-12-10` stay |
| owner checkout `main` | still `45a10231`. The ff was refused (owner's dirty and untracked files); the owner can ff it after committing or moving them |
| worktree `--eats365-name` | `wt-finish` refused (stale local `main`), left in place |
