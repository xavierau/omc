---
id: artifacts/2026-12-04-eats365-p2-connect-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-002
state: done
brief: inline
base: f05fbad1f66c5d98b3b106affb795a58afd93be8
head: e67a2a70a1bafc0e6b784047440c67676bfa8331
branch: feature/eats365-p2-dashboard-connect
pushed: true
gate: {result: none, at: none}
next: {owner: main, action: "dispatch review of PR #262 (stacked on #259)"}
blockers: []
refs: [artifacts/2026-12-04-eats365-p2-connect-impl, tests/evidence/2026-12-04-eats365-p2-connect, specs/2026-12-04-eats365-dashboard-connect, threats/2026-12-04-eats365-dashboard-connect, plans/2026-12-04-eats365-dashboard-connect, "https://github.com/xavierau/omc/pull/262"]
---
ac:
  AC-1: "pass: ac1-red-backend.log + ac1-red-ui.log red first (f3bc8aac, 9a6a208e); ac1-green.log 32 files, 355 passed, 49 skipped (DB-gated); one test per R1-R5"
  AC-2: "pass: ac2-tsc.log, heavy-locked tsc --noEmit exit 0"
  AC-3: "pass: ac3-live-walk.log, own app :3199 on local Supabase; create -> P1 200 (code 1000); rotate -> old 401, new 200; off 401; on 200; staff 403 x3; cross-restaurant 404"
  AC-4: "pass: screenshots 01-08 at 1440 (zh-HK + en, admin + staff, Key redacted), 09 at 390"
  AC-5: "pass: PR #262 into feature/eats365-p1-crm-core; ls-remote == HEAD"
decisions:
  - "R5 log = integration_settings_audit (actor_user_id; key last4 only); no audit UI this slice"
  - "Generic PATCH refuses status as well as credentials on eats365 rows (R1: only dedicated, audited routes change status)"
  - "Audit write failure after a committed rotate is logged without the key and the new key is still returned"
  - "Generic create use case no longer accepts credentials (orphan after the route refusal)"
  - "Card status uses common.active/inactive to match the header badge"
  - "Help text generic about where SID/Key are entered (spec OQ-1)"
failed:
  - "Screenshot 06 first captured the full key (React restored the controlled input after DOM redaction); painted over before commit; branch diff scanned for walk keys, passwords, service-role key, phones: none"
invariants:
  - "Owner app :3130 (pid 6476) never stopped or called; integration 5db591fd and member cf793669 untouched (read-only presence check only)"
  - "All walk data (2 restaurants, 3 integrations, 2 users) deleted by id; cleanup.log shows 0 left"
  - "P1 endpoints unchanged; authenticateEats365 still reads credentials.key_sha256"
unverified:
  - "Rendered Impeccable detector pass (routes need a session); source pass exit 0"
  - "Behaviour against the real Eats365 sandbox POS"
  - "Two concurrent rotates: last writer wins (accepted, not tested)"
review_focus:
  - "Key only in create/rotate bodies with no-store; never in GET, logs, audit"
  - "Scoping of rotate/status by restaurant AND provider (connection.ts findEats365)"
  - "DTO adds eats365 only for eats365 rows; other providers' projection unchanged"
scope_drift:
  - "supabase/.temp/cli-latest and AGENTS.md were already modified/untracked in the tree before this work; not in any EATS-002 commit"
  - "reviews/2026-12-04-eats365-p1-r4-r10-review.md (modified) and reviews/2026-12-04-eats365-p1-r11-rereview.md (untracked) came from another agent; not committed"
next_step: "Dispatch review of PR #262, then retarget it to develop once #259 merges."
