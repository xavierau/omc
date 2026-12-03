---
id: deploys/2026-12-01-sec-next-release-runbook
type: deploy
author: dev
created: 2026-12-01
status: executed
supersedes: null
superseded_by: null
related: [kanban:SEC-NEXT, kanban:BOOK-014, github:243, github:246, github:248, artifacts/2026-11-27-sec-next-handoff, threats/2026-11-27-book-014-booking-deposits, deploys/2026-11-28-book-013-release-runbook, deploys/2026-11-26-book-012-release-runbook]
---

# Deploy: Next 16.4.6 security patch only (#243) on top of prod `875bdb95`

**Outcome: RELEASED 2026-12-01 13:33Z.** `main` @ **`497b7927`** (merge of PR **#246**: `875bdb95` + the #243
cherry-pick `0bdc82e7`) → `origin/release` **`389dd13f`**, BUILD_ID **`qsQ3iL-2xvW1gdhBy1RBP`**, Forge deploy
**84504651**. deploy.sh ran `npm ci` (lockfile changed; 845 packages), `db push` said "Remote database is up to date.",
then restarted both daemons: app daemon-746791 pid 3456741 → **1068986**, worker daemon-801730 pid 3456813 →
**1069057**. Public `/api/health` 200; the served client chunks and the app's startup banner both say **Next.js
16.4.6**. No payments route and no `stripe` package on the box. Threat R66 is met: Next is patched in prod before any
live Stripe key.

The publish push needed **HTTP/1.1**: four release.sh runs over the default transport (two by dev, two by the owner)
got `HTTP 408` from GitHub. The run that worked was release.sh unchanged, with process-scoped env only (ruling, main
2026-12-01, owner "continue"):
```
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
SOURCE_REF=release-sec-next resource-lock.py heavy -- bash scripts/release.sh
```
The owner's last default-transport run uploaded 63.7 MiB at 1.54 MiB/s and still got 408, so bandwidth alone was not the
cause. Inferred, not proven: GitHub's HTTP/2 handling of this large request body over this Mac's VPN. Future releases
that ship a big bundle (any `next` or other standalone-traced dependency change) should use the same env. The global
git config is unchanged.

## History of the publish failures (09:00–13:31Z)
**09:00Z: BLOCKED at release.sh's publish push; nothing reached prod at that point.** PR **#246**
merged into `main` (merge commit **`497b7927`**, 08:39:44Z). release.sh built and scanned the bundle twice, but both
times its `git push --force origin <commit>:refs/heads/release` failed with `HTTP 408` from GitHub after about 4 min
of upload. `origin/release` is still **`655cd089`**, there is no new Forge deployment (latest 84247724, 2026-11-28),
and prod still serves `875bdb95` / `eFn2M8pzUEgL_DOiytD5C` with Next **16.3.4** (public health 200, 09:02Z).
`main` is now one merge ahead of prod: package files only, so the gap is not a code gap.

### Why the push failed (first analysis, corrected below)
This is the first release that changes `next` itself, so `.next/standalone/node_modules/next` is all new: the pack
against `655cd089` is **66.5 MB, 8,307 objects** (BOOK-012/013 only moved `.next` chunks). Over this Mac's
connection the HTTPS upload runs past GitHub's request timeout. Try 2 added a process-scoped
`http.postBuffer=524288000` (no chunked encoding); same 408. SSH to GitHub authenticates as a different GitHub
account (`xavier-yoov`), so it was not used. Evidence: `release-sh-try1.log`, `release-sh-try2.log` (BUILD_IDs
`ZO7iuIIZG4Wkbo2LAWJj4` and `7eoeelpbSV9aLdqYdVzst`, orphan commit `929aa642` never reached origin).

### Ruling A (pre-seed through a temporary ref): tried, cannot work, stopped (09:05–09:17Z)
- Condition 1 checked first: all 40 Forge sites in the org scanned; only site 3123752 uses this repo, branch `release`,
  quick deploy on. The repo has no GitHub workflows; its one webhook is Forge's push hook. deploy.sh fetches
  `refs/heads/release` by name.
- Each piece was a tree object taken from the scanned bundle commit `929aa642` (a subset by object id), re-scanned
  with release.sh's rules (env files, `*.log`, Supabase secret keys, service_role JWTs: all clean), committed on the
  previous piece and pushed to `tmp-sec-next-seed`, then verified with `ls-remote`. 7 pieces landed (8.1, 3.7, 1.6,
  2.5, 3.6, 3.3 MB and a small one; `seed-push.log`). The 8th got HTTP 408.
- Why it can't work: git push excludes only objects reachable through **parent edges** of the pushed commit.
  release.sh publishes an **orphan** commit, so no remote ref excludes anything. Measured with `pack-objects --revs
  --thin` (what push runs): `929aa642` against a remote holding a commit with the **identical root tree** still packs
  66.8 MB, the same as against `655cd089` alone, with useSparse on or off. So every release.sh push uploads the
  whole bundle (earlier releases did too). The seed pushes ran at about 115 KB/s (8.1 MB in 70 s), so I first blamed
  bandwidth. Corrected later: the owner's run at 1.54 MiB/s also got 408, and HTTP/1.1 then worked.
- Cleanup: `tmp-sec-next-seed` deleted at 09:16Z (`ls-remote` empty). The path-aligned seed commits were built
  locally and never pushed. `origin/release` is still `655cd089`; public health 200 at 09:16:44Z.

### Owner runs and the HTTP/1.1 run
- The owner ran `SOURCE_REF=release-sec-next bash scripts/release.sh` twice from this worktree (times not recorded
  here); both got 408 (the last one uploaded 63.7 MiB at 1.54 MiB/s).
- dev, 13:28:48–13:30:47Z, the HTTP/1.1 command above, run once: **exit 0**; build `✓ Compiled`, BUILD_ID
  `qsQ3iL-2xvW1gdhBy1RBP`, scan clean, `+ 655cd089...389dd13f -> release (forced update)`; `ls-remote` of
  `refs/heads/release` = `389dd13f` (`release-sh-try3.log`).

Stage: POC. Hosting: the existing Forge box (server 1149990 / site 3123752). Go: owner 2026-12-01 ruling "1A"
(ship the Next RCE patch now; booking deposits BOOK-014 #237 and BOOK-017 #245 must not reach production), relayed
by main in brief SEC-NEXT-RELEASE. This is threat-model R66 (`threats/2026-11-27-book-014-booking-deposits`): the
Next patch is released before any live Stripe key. All times are UTC. Evidence:
`deploys/evidence/2026-12-01-sec-next-release/`.

## Scope
- Prod before: `main` @ **`875bdb95`** (BOOK-013 release), `origin/release` **`655cd089`**, BUILD_ID
  **`eFn2M8pzUEgL_DOiytD5C`**.
- develop is **not** merged into main. Only #243 goes in: branch `release-sec-next` from `875bdb95`, then
  `git cherry-pick --no-commit 8d93704a` (the #243 squash commit on develop; its parent `28835faf` has the same
  `package-lock.json` as main, so it applied clean, no conflict). `.claude/kanban.json` from the pick was set back to
  main's version so the release diff holds only package files and records; the SEC-NEXT kanban item lives on develop
  (records PR). Commit **`0bdc82e7`**.
- `git diff origin/main --stat`: `package.json` (next and eslint-config-next 16.3.4 → 16.4.6), `package-lock.json`
  (next's closure, byte-identical to `8d93704a`'s), and 12 `.claude-workspace/` files (the #243 handoff and its
  evidence). No `src/`, no migration, no `stripe` (0 matches in either package file), no config.
- No migration, no env change, no `STRIPE_*`, no template provisioning, no Cloudflare/DNS change.
- One difference from BOOK-012/013: the lockfile changes, so deploy.sh runs `npm ci` on the box (it skipped it in
  both earlier releases). `npm ci` deletes `node_modules` before repopulating it; the running app keeps serving from
  what it has loaded until the restart that follows. That is deploy.sh's normal path whenever the lockfile changes.

## Pre-flight
| step | result |
|---|---|
| box (02:42:08Z, site command 14851277, `box-preflight.log`) | RELEASE.json source_commit `875bdb95`, build_id `eFn2M8pzUEgL_DOiytD5C` == `.next/BUILD_ID`; checkout `655cd089`; daemon-746791 pid **3456741**, daemon-801730 pid **3456813** (up 3 d 1 h); disk 56 % (26 GB free); MemAvailable 1,493 MB; swap 1023/1023 MB (as before; the box never builds); load 0.31; health 200; `node_modules/next` 16.3.4; lock stamp == lockfile `5b141452304d`; node v22.23.4 |
| ledger vs release branch (02:42:12Z, Management API `read_only`) | 96 rows, tail **096**; `release-sec-next` has 96 migration files; nothing pending either way, so deploy.sh's `db push` should say "Remote database is up to date." |
| restore point | `origin/release` fetched as local ref **`release-backup-655cd08`** (`655cd089`, not pushed) |
| box again (08:39:57Z, site command 14859399) and ledger (08:40:28Z) | repeated after the merge because the first was ~6 h old: same commit, build and pids (up 3 d 7 h); disk 56 %; MemAvailable 1,442 MB; health 200. Ledger 96 rows, tail 096 = 96 files on main |

## Rollback (written before the deploy)
This release has no migration, and `655cd089` was built from `875bdb95`, which already has 001–096. So the old
bundle can go back as it is: its `db push` finds nothing pending, and its lockfile differs from the new one, so
deploy.sh runs `npm ci` back to Next 16.3.4 and restarts both daemons. ETR about 5 min.

```
cd /Users/xavierau/Code/js/whatsapp-crm            # any checkout; refs are shared across worktrees
rtk proxy git push --force origin release-backup-655cd08:refs/heads/release   # 655cd089, BUILD_ID eFn2M8pzUEgL_DOiytD5C
rtk proxy git ls-remote origin refs/heads/release                              # must print 655cd089…
# Forge auto-deploys `release`. Then confirm on the box: RELEASE.json source_commit 875bdb95, .next/BUILD_ID
# eFn2M8pzUEgL_DOiytD5C, fresh daemon-746791 / daemon-801730 uptimes, public /api/health 200.
```
`release` is an orphan branch that release.sh force-updates on every release, so this push is the same operation a
release makes. If the Forge auto-deploy does not start within 2 min, trigger it:
`POST https://forge.laravel.com/api/orgs/<org>/servers/1149990/sites/3123752/deployments`.
Use it only if production is down or broken by this release (the brief's escalate rule: roll back first, then
report). Rolling back re-exposes the Next RCE advisories, so a planned rollback needs Xavier's OK.
If the push gets HTTP 408, prefix it with the HTTP/1.1 env from the outcome section (`GIT_CONFIG_COUNT=2 …`): the
old bundle is an orphan commit too, so the whole bundle is uploaded again.

## Pre-deploy verification (AC-1, release branch `0bdc82e7`, tree == main `497b7927`)
| check | result |
|---|---|
| `npm ci` + `npm ls next eslint-config-next` | 837 packages; next 16.4.6, eslint-config-next 16.4.6 (`ac1-gates.log`) |
| `tsc --noEmit` (heavy lock) | exit 0 |
| `npx eslint src` | 36 errors / 13 warnings, all pre-existing: the same (file, line, rule, severity) set as #243's `eslint-branch.txt` and `eslint-base.txt` (16.3.4) (`ac1-eslint-compare.log`, `eslint-release.txt`). No new lint finding |
| `vitest run` (full suite, heavy lock) | 733 files passed / 17 skipped; 8,669 tests passed / 140 skipped / 2 todo |
| `next build` | `✓ Compiled successfully`, 101/101 static pages, BUILD_ID `Kvv5YD0m2KCtlPLyGulyb` (local check build) |
| `next start -p 3075` + headless Chromium (zh-HK) | `▲ Next.js 16.4.6`, Ready; `/api/health` 200, `/login` 200, `/b/sec-next-release-probe` 200 with the invalid-link page, `/dashboard` 307 → `/login`; 0 console errors, 0 failed requests, 0 responses ≥ 400 (`ac1-local-*`) |
| no deposit code | `.next/server/app/api/webhooks/` = flowforge, pos, whatsapp; 0 files mention stripe |

## Runbook (as executed)
```
cd /Users/xavierau/Code/js/whatsapp-crm--release-book014                      # was detached at 59d5ff8f, clean
rtk proxy git checkout -b release-sec-next 875bdb95; rtk proxy git cherry-pick --no-commit 8d93704a   # no conflict
rtk proxy git checkout origin/main -- .claude/kanban.json; git commit         # 0bdc82e7
cp ../whatsapp-crm/.env.local ../whatsapp-crm/.env.production.local .         # cmp identical, gitignored
resource-lock.py heavy -- gates (npm ci, npm ls, tsc, eslint, vitest, next build)   # 02:41:58–02:44:02Z
next start -p 3075 + walk.mjs                                                 # ac1-local-*
rtk proxy git push -u origin release-sec-next                                 # ls-remote 0bdc82e7
gh pr create --base main --head release-sec-next --title "Release: Next 16.4.6 security patch (#243)"   # #246
gh pr merge 246 --merge --match-head-commit 0bdc82e7…                         # 08:39:44Z → main 497b7927
box pre-flight again (08:40:02Z, site command 14859399): unchanged; ledger 96 = 96 (08:40:28Z)
rtk proxy git checkout -B release-sec-next origin/main; rtk proxy git push origin release-sec-next   # ls-remote 497b7927
SOURCE_REF=release-sec-next resource-lock.py heavy -- bash scripts/release.sh # 08:40–08:47Z and 08:48–09:00Z: 408
# ruling A seed (09:05–09:17Z, stopped), owner's two runs (408), then the HTTP/1.1 run (13:28:48–13:30:47Z): exit 0
# Forge auto-deployed `release` → 84504651
rtk proxy git push origin --delete release-sec-next                           # 13:36Z, ls-remote empty
```
`RELEASE.json.source_ref` is `release-sec-next`, the temporary name; `source_commit` is the real main tip `497b7927`.

## Verification
| time (UTC) | check | result |
|---|---|---|
| 13:30:47 | release.sh (`release-sh-try3.log`) | exit 0; BUILD_ID `qsQ3iL-2xvW1gdhBy1RBP`; `origin/release` `655cd089` → **`389dd13f`** (ls-remote) |
| 13:30:46–13:33:47 | Forge deploy 84504651 (`forge-deploy-84504651.log`, builder email masked) | already at 389dd13; 26,401 MB free; bundle from `release-sec-next @ 497b792`; BUILD_ID verified; **`npm ci`: added 845 packages in 2m**, lockfile `a71c735127d1`; supabase CLI OK; **"Remote database is up to date."**; seeder; app restarted, RUNNING; worker restarted, RUNNING; `✓ Deploy complete` |
| 13:34:13 | box after (site command 14871277, `box-after.log`) | RELEASE.json **`497b7927`** / `qsQ3iL-2xvW1gdhBy1RBP` == `.next/BUILD_ID`; checkout `389dd13f`; daemon-746791 pid **1068986** (up 0:00:38), daemon-801730 pid **1069057** (up 0:00:35); health 200; `node_modules/next` **16.4.6**; lock stamp == lockfile; `.next/server/app/api/webhooks` = flowforge, pos, whatsapp (no payments); no `node_modules/stripe`; `version:"16.4.6"` in `.next/static/chunks`; migration list 095/096 local == remote; disk 56 %, MemAvailable 1,938 MB |
| 13:34:54 | public smoke from this Mac (`ac3-public-curl.log`) | `/api/health` 200; `/login` 200; `/b/sec-next-release-probe` 200; `/dashboard` and `/dashboard/bookings` 307 → `/login`; `/api/dashboard/bookings/today` **401** (live, auth-gated); `/api/webhooks/payments` **404**; `/login` references 11 JS chunks, all 200, one carrying **`version:"16.4.6"`** (before the deploy the same check read `16.3.4`) |
| 13:35 | headless Chromium on prod, zh-HK (`ac3-prod-browser.json`, `ac3-prod-*.png`) | `/b/<probe>` 200 with the invalid-link page; `/login` 200; `/dashboard` → `/login`; 0 console errors, 0 failed requests, 0 responses ≥ 400 |
| 13:35:35 | app log since the banner | `▲ Next.js 16.4.6`, `✓ Ready in 463ms`, the known `next start`/standalone warning |
| 13:44:15 | logs +10 min (site command 14871729, `box-logs.log`) | pids unchanged (up 0:10:40 / 0:10:37), health 200. Worker since its banner: `Workers started: …`, then **2** `[sweepIntegrationQueues] pruneOrphanIntegrationEvents failed … Bad Request` (known, seen in BOOK-012/013). App: banner lines only. **No new error class** |
| 14:18:43 | logs +45 min (the ~+30 check, run late; site command 14873401, `box-logs.log`) | pids unchanged (up 0:45:08 / 0:45:05), health 200. Worker: **9** `pruneOrphanIntegrationEvents … Bad Request` (known), 1 `agent.purged` info line. App: **6** `[Kapso] Error listing templates: WhatsApp configuration not found` (known, seen in BOOK-012/013). **No new error class.** Public health 200 and `version:"16.4.6"` at 14:18:58Z |

Not done: a signed-in check of a test account's bookings page. The UI Map has no pinned prod test account (`ui-map/environments.md`
prod tenant is TODO; no `secrets.local.json`), and the brief forbids using a real restaurant's account. The route is
live and auth-gated (401 / 307 above). This release changes no app code, so the gap is small.

## Cleanup
| item | state |
|---|---|
| remote `release-sec-next` | deleted 13:36Z (`ls-remote` empty) |
| remote `tmp-sec-next-seed` (ruling A) | deleted 09:16Z (`ls-remote` empty) |
| local ref `release-backup-655cd08` | kept as the rollback reference |
| `.env.local` / `.env.production.local` copies in the worktree | removed with the worktree (originals stay in the primary checkout) |
| main → develop sync | PR **#248** opened, not merged: `git merge-tree` exit 0, merged tree identical to develop's (empty diff) |
| records (this runbook, evidence, kanban SEC-NEXT → done, INDEX) | docs PR into develop, branch `docs/sec-next-release-records` |
