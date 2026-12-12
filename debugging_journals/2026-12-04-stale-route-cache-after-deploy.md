# 2026-12-04 — Deploys kept serving the previous build's pages (PROD-ROUTE-CACHE-2)

## Problem
After the 2026-12-03 release, /login rendered unstyled: its HTML linked
`35thhqh2sg8fa.css`, a CSS chunk from the 2026-12-01 build, and that file
answered 404 because the new build no longer had it. The served page was the
old build's prerendered HTML. On the box, 17 of the 18 pages under the route
cache carried the old build id `qsQ3iL`; the live build id was `PRajyqK`.

## Root cause
Next 16.4.6 persists prerendered pages on disk under
`<distDir>/server/route-cache/APP_PAGE/<sha256 of route>/`
(`ROUTE_CACHE_DIRECTORY = 'route-cache'` in
`next/dist/server/lib/route-cache-key.js`). The key is the route only, with no
build id, so an entry written by one build is a valid hit for the next one.

The deploy never removed it:
- `scripts/release.sh` publishes `.next/` to the orphan `release` branch, and
  the build machine's route cache is not part of that tree;
- `deploy.sh` syncs with `git reset --hard FETCH_HEAD`, which overwrites
  tracked paths and leaves untracked files alone;
- so the entries the old app wrote at runtime, in `.next/server/route-cache`
  (site root, `next start`) and in `.next/standalone/.next/server/route-cache`
  (standalone bundle), survived into the new release and were served by it.

Any deploy that removes or renames a hashed asset breaks every cached page
that references it.

## Fix
`deploy.sh` gained `clear_route_cache`, which removes both directories. It
runs while the app is stopped, never while it serves: `restart_daemon` takes
an optional function to run while the daemon is down, and the app passes
`clear_app_route_cache`. A RUNNING app gets `supervisorctl stop` → clear →
`supervisorctl start`; an app that is not running gets clear → `start`. The
old build can therefore never write a page between the clear and the new
start. The existing FATAL/RUNNING poll still decides whether the start worked.
If `stop` leaves the app RUNNING, the deploy fails before clearing anything.

A missing directory is fine; a directory that `rm -rf` cannot remove, or that
still exists afterwards, fails the deploy with the path and the consequence,
as the other ops steps do since PR #57. That failure happens with the app
stopped, and it stays stopped (serving the older build is the failure being
prevented); the message says so and gives the recovery: remove the directory,
then `sudo supervisorctl start <name>:*`. The worker keeps its plain
`restart`. `.next/cache`, the static directory, env handling and
`release.sh` are unchanged.

Test: `bash scripts/deploy-clear-route-cache.test.sh` extracts the functions
from `deploy.sh` and runs them on a temp tree: both caches removed with the
build output beside them kept; absent caches exit 0; a read-only parent exits
non-zero with the message. A `sudo` PATH shim stands in for supervisorctl and
logs each call with whether the cache existed at that moment, proving
stop (cache present) → start (cache gone) for a running app, start only for a
stopped app, no start after a failed clear, and a plain restart for the worker.

## Prevention
- Anything a server writes at runtime under the build directory belongs to
  the build that wrote it. When a deploy keeps untracked files, the deploy
  must delete such caches itself, or the cache key must include the build id.
- After a Next upgrade, check `next/dist/server/lib/*cache*` for new on-disk
  caches under `distDir` and whether their keys include the build id.
- Post-deploy check worth adding to the release runbook: fetch a prerendered
  page (/login) and confirm every `/_next/static/` asset it links answers 200.
- Clear a runtime cache only while its writer is stopped (stop → clear →
  start). Clearing before a `restart` leaves the old process a window to
  write the stale entry back.
