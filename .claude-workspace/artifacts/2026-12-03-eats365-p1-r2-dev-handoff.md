---
id: artifacts/2026-12-03-eats365-p1-r2-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-03
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 r2 brief-v1, main 2026-12-03, /code-review F1-F9 on PR #259)
base: f4c37b2704d9d614dd65b44ab64751ca25087069
head: 7a9ccfbe
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-03T08:36Z, note: "repo has no gate script; tsc + full vitest once each under the heavy lock"}
next: {owner: main, action: "decide with the owner when 104 reaches PROD/DEV (release precondition); re-review the r2 delta f4c37b27..head; owner runs the Eats365 test center"}
blockers: []
refs: [artifacts/2026-12-03-eats365-p1-dev-handoff, specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, plans/2026-12-03-eats365-roadmap, tests/evidence/2026-12-03-eats365-p1-r2]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-03-eats365-p1-r2/ac1-red.log (10 failing first: F2 x2, F4 x2, F5/F8 RPC args + pending event x6), ac1-green.log (72 passed + 21 DB skipped)"}
  AC-2: {result: pass, evidence: "ac2-db-red.log (13 failing on the r1 functions: F3/F4/F7 semantic, F5/F8 signature) + f5-f8-red-probe.log (r1 functions: void-then-close leaves 9 points; ten $9.99 refunds reverse 0); ac2-db-green.log 21/21 RUN_DB_TESTS=1 PGPORT=55622"}
  AC-3: {result: pass, evidence: "ac3-tsc.log (heavy lock, tsc exit=0)"}
  AC-4: {result: pass, evidence: "ac4-full-vitest.log (heavy lock, 816 files, 9696 passed, 0 failed)"}
  AC-5: {result: pass, evidence: "ac5-dev-app-local-stack.log: app started by scripts/eats365-dev-app.sh answered 200 for an integration+member that exist only in local w4; no non-loopback TCP peer. F9 itself judged false (below), script unchanged"}
  AC-6: {result: pass, evidence: "PR #259 body updated (release precondition + F1-F9 map); rtk proxy git ls-remote SHA = HEAD"}
decisions:
  - "Migration 104 edited in place (unreleased everywhere except local w4); local re-apply dropped the two r1 RPC signatures first (close ...INTEGER..., reverse ...INTEGER, NUMERIC...) so no stale overload remains (migration-104-reapply.log). Any other local stack that applied r1 104 needs the same two DROP FUNCTIONs before re-running the file"
  - "F2 rate limits: per client IP 240/min and Sid-only ceiling 1200/min before the key check (ceiling only for a UUID-shaped Sid); per-Sid partner budget 120/min charged only after the key matches. Consequence: the 121st authenticated call now does the integration lookup before its 429 (R7 test updated to assert no member read and no write instead of zero queries)"
  - "F5 storage: pos_transactions.pending_reversal BOOLEAN NOT NULL DEFAULT false; an unknown-target void/refund is inserted with 0 points, member NULL, outcome 'pending'; eats365_close_transaction applies pending rows oldest first under the same cap and nets the balance once. A per-(integration, order reference) pg_advisory_xact_lock in close and reverse closes the void-races-close gap"
  - "F8: both RPCs take p_points_per_dollar (app passes POINTS_PER_DOLLAR) instead of p_points / p_requested; close computes floor(amount / ppd) in SQL. pointsForFinalPrice (TS) was orphaned and removed; its floor cases (250, 259.9, 9.99) moved to the DB suite. LOY-EARN-001 can later pass a per-restaurant value through the same parameter"
  - "F4 'unsupported' sits after not_found/inactive/expired and before used in the redeem RPC; TS hasEats365Offer mirrors the SQL rule (non-blank pos_discount_code, or percentage/fixed_amount with value > 0)"
  - "F7: member must be status active in the restaurant, else not_found (2000), checked after the replay/token checks"
  - "Close with a member returns the real balance even when the award is fully reversed (was null)"
failed:
  - tried: "first F4 SQL guard `NOT (discount_type IN (...) AND discount_value > 0)`"
    why: "NULL discount_type makes the expression NULL, which IF treats as false, so a bare coupon redeemed"
    evidence: "ac2 DB run before COALESCE (transcript)"
    replaced_by: "NOT COALESCE(..., false)"
invariants:
  - "The six rolled_back_at filters (3 repository + 3 dashboard) need migration 104 on the target DB; without it those PostgREST calls 400"
  - "PROD migration path: deploy.sh (set -euo pipefail) runs `./node_modules/.bin/supabase db push --linked --include-all` after npm ci and before the daemon restart; a failed push aborts before restart"
  - "Every eats365_% function is REVOKEd from PUBLIC/anon/authenticated (grants test covers the 3 new helpers)"
unverified:
  - "DEV Supabase migration level (not checked: brief forbids DEV/PROD access); environments.md says it lags PROD"
  - "The real Eats365 test center has still not called the endpoints (owner, spec AC-12)"
  - "F2 per-IP keying relies on extractTrustedClientIp; behind the dev tunnel the client IP is whatever cloudflared/next sees (not re-verified this round)"
scope_drift: []
in_flight: []
review_focus:
  - "supabase/migrations/104_eats365_crm.sql: eats365_apply_pending_reversals + eats365_lock_order (F5 ordering, cap, race), eats365_reversal_points (F8 cumulative refunds), redeem guards order (F3/F4/F7)"
  - "src/application/eats365-crm/authenticate.ts: bucket order and limits (F2)"
next_step: "Main: rule on F1 (104 to PROD/DEV at merge, or hold the PR) and on F9 (accept 'false'), then re-review f4c37b27..head."
---

## How migrations reach PROD today (F1)

- `scripts/release.sh` builds `.next/` on a developer machine and force-publishes the orphan `release` branch. Forge watches that branch.
- `deploy.sh` on the box runs `npm ci`, then `supabase db push --linked --include-all`, then the seeder, then restarts and verifies both daemons, all under `set -euo pipefail`. So a release that contains 104 applies it before the new code serves.
- A migration can also go ahead of its code (094 did, by owner ruling on 2026-11-26).
- main ends at 103 today, so PROD has no 104.
- The coupling risk sits outside that path:
  - (a) any local `next dev` on `develop` against the lagging DEV Supabase project 400s on staff scans, billing and the overviews until 104 is on DEV;
  - (b) a hand-deployed build that skips `db push` would hit the same 400s.

## F9: why it is reported as false

- `@next/env` `processEnv` copies a `.env*` value only when the key is undefined in the env the process started with. Its `initialEnv` is captured on first load and restored on every reload. So the values the script exports, including `NEXT_PUBLIC_SUPABASE_URL` and the dummied outbound keys, always win over `.env.local`.
- `REDIS_URL` and `SUPABASE_URL` appear in no `.env*` file the dev server loads: `.env.local` 0, `.env.worktree` 0. Only `.env.example` has them, and Next does not load it. The main checkout's `.env.local` has neither either.
- The script left as it is. Possible hardening, left to main: replace `unset` with a refusal when the tree's `.env*` defines either name. With `REDIS_URL` unset the app uses the machine's local Redis on 127.0.0.1:6379 (seen in lsof). That is local, not production.

## Process notes

- The machine load average reached 170 from other agents' node runs. One DB run timed out at 60 s on a single case (F8, 11 psql calls). A rerun at lower load passed 21/21.
- Evidence cleanup: the throwaway rows in the probes were deleted by restaurant id. No shared tenant was touched.
