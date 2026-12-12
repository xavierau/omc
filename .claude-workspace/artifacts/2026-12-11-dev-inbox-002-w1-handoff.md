---
id: artifacts/2026-12-11-dev-inbox-002-w1-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-11
status: active
item: INBOX-002-W1
state: done
brief: inline (INBOX-002 W1 brief-v1, 2026-12-11)
base: 189941b7
head: a0b2ab04
branch: feature/inbox-002-assignment-live
pushed: true
stage: poc
suite_changed: false
gate: {result: pass, at: 2026-12-11T02:54Z}
next: {owner: main, action: "review PR https://github.com/xavierau/omc/pull/281 (code review on the authz path), then dispatch W2 (UI) against the API contract in artifacts/2026-12-11-inbox-002-w1-impl"}
blockers: []
refs: [artifacts/2026-12-11-inbox-002-w1-impl, tests/evidence/2026-12-11-inbox-002-w1, specs/2026-12-11-inbox-002-assignment-live-updates, plans/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-11-inbox-002-assignment-live-updates]
---
ac:
  AC-SETUP: {result: pass, evidence: "commit 1a206b2b (spec/plan/threat + INDEX lines; INBOX-003 backlog, INBOX-002 in_progress with branch)"}
  R1: {result: pass, evidence: "inbox-assignment-routes.test.ts 'R1 …' ×5; slot-db 'R1 restaurant B's id …' (route-and-contract-tests.log, slot-db-tests.log)"}
  R2: {result: pass, evidence: "inbox-assignment-routes.test.ts 'R2 …' ×3; slot-db 'R2 target in another restaurant …'"}
  R3: {result: pass, evidence: "inbox-assignment-routes.test.ts 'R3 …' ×12 (text/template/retry: other → 409 no call no row no handover; unassigned → 200 + assignee; assignee → 200; reassigned between load and send → 409)"}
  R4: {result: pass, evidence: "slot-db 'R4 …' ×5: lock wait, 8-way race → 1 claimed, real routes + real SQL: 2 parallel first sends → 1 provider call/1×200/1×409/1 claim audit; 2 parallel Assign to me → 200/409/1 audit"}
  R5: {result: pass, evidence: "inbox-assignment-routes.test.ts 'R5 …' ×4; schema-contract 'R5 the audit adapter …'"}
  R6: {result: pass, evidence: "slot-db 'R6 a write carrying a sentinel body, phone and contact name …'"}
  R7: {result: pass, evidence: "slot-db 'R7 …' ×4 (B reads 0, A reads 1, anon denied (42501, not 0 rows), removed user 0; INSERT/UPDATE/DELETE denied; publication + one SELECT policy; functions service-role only)"}
  R8: {result: pass, evidence: "slot-db 'R8 fifty writes …' (50 messages, 1 row), 'R8 a restaurant with the inbox off …' (0 rows), every trigger branch, in-transaction rank"}
  R10: {result: pass, evidence: "impl note § Tests R10; r10-r9-grep.log: no redis/pubsub/EventEmitter/SSE in the diff or new files"}
  AC-SCHEMA: {result: pass, evidence: "inbox-assignment-schema-contract.test.ts 12/12; slot-db-build.log (fresh container, 001..115 applied, ON_ERROR_STOP)"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log (tsc exit 0), gate-vitest-full.log"}
  AC-PR: {result: pass, evidence: "https://github.com/xavierau/omc/pull/281; ls-remote SHA = HEAD"}
decisions:
  - "'me' is the race-safe claim (409 when someone else holds it); take-over is a reassign naming the user id, own id included [plan D2, R4 vs spec AC-1]"
  - "claim = SELECT … FOR UPDATE (previous assignee) + the fixed conditional UPDATE; zero rows → assigned_to_other [fixed D2; lock proven by SQL mutant]"
  - "views mine/unassigned exclude resolved conversations, like every slice-1 view but resolved [departure from the literal fixed predicate; flagged]"
  - "INBOX_VIEWS (slice-1 tab list) unchanged; INBOX_ASSIGNMENT_VIEWS added, isInboxView accepts both, so the UI and i18n stay untouched until W2 [files_allowed]"
  - "list_inbox_conversations p_actor_user_id DEFAULT NULL keeps the slice-1 app working during deploy [tested]"
  - "slice-1 audit tests now start with the sender as assignee; their assertions are unchanged [first send also writes the R5 claim row]"
failed:
  - tried: "migrations on the supabase/postgres image as role postgres"
    why: "the image leaves tables owned by supabase_admin, so postgres cannot ALTER them (115 failed: must be owner of inbox_conversations)"
    evidence: "slot DB build, 2026-12-11"
    replaced_by: "scripts/inbox-slot-db.sh applies migrations as supabase_admin"
invariants:
  - "every staff send path calls claimForSend after its validations and BEFORE the pending row / retry claim / provider call"
  - "inbox_live_signals rows hold ids, kind and time only; no API role has a write grant on it"
unverified:
  - "Supabase Realtime actually delivering postgres_changes under the RLS policy to a browser (no Realtime server locally) — owner: W2 on DEV or W3 on prod (threat Open Risks)"
  - "the PostgREST local-stack suites with 115 (no local Supabase stack for this tree) — owner: main, before W3"
  - "the FK to auth.users on hosted Supabase (first one in this repo) — owner: W3 migration step"
review_focus:
  - "supabase/migrations/115_inbox_assignment_live_signals.sql: claim/assign functions, trigger kinds, grants/policy"
  - "src/application/inbox/assign-conversation.ts: 409/422 mapping and audit rows"
  - "src/application/inbox/send-staff-message.ts and staff-inbox-actions.ts: claim placement"
scope_drift: []
in_flight: []
next_step: "Review the PR, then dispatch W2 with the API contract from the impl note (Realtime INSERT/UPDATE only; take-over sends the viewer's own id)."
