---
id: artifacts/2026-12-11-dev-inbox-002-w1r2-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-11
status: active
item: INBOX-002-W1r2
state: done
brief: inline (INBOX-002-W1r2 brief-v1, 2026-12-11)
base: 9fa41fd1
head: e4299836
branch: feature/inbox-002-assignment-live
pushed: true
stage: poc
suite_changed: true
gate: {result: pass, at: 2026-12-11T03:46Z}
next: {owner: main, action: "re-review PR #281 (9fa41fd1..head: mig 115 claim/finishers/discard/signal key, claim placement in the send paths), then dispatch W2 on the r2 API contract in artifacts/2026-12-11-inbox-002-w1-impl"}
blockers: []
refs: [artifacts/2026-12-11-inbox-002-w1-impl, tests/evidence/2026-12-11-inbox-002-w1r2, artifacts/2026-12-11-dev-inbox-002-w1-handoff, specs/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-11-inbox-002-assignment-live-updates]
---
ac:
  F1: {result: pass, evidence: "inbox-lock-order.slot.db.test.ts 7 tests (6 forced interleavings + 40-round stress); red on 9fa41fd1 7/7 with 64 'deadlock detected' (f1-red-on-9fa41fd1.log), green 7/7 with 0 (f1-green.log)"}
  F2: {result: pass, evidence: "inbox-assignment-routes.test.ts F2 ×6; slot-db F2 ×4 incl. parallel take-overs through the real route + SQL → 200/409/one inbox.reassign (slot-db-tests.log)"}
  F3: {result: pass, evidence: "slot-db F3 ×2 (PK = id, unique conversation_id, relreplident d; conversation delete removes the row); R6/R7/R8 tests green"}
  F4: {result: pass, evidence: "inbox-assignment-routes.test.ts F4 ×5 (retry_in_progress, pending null/throw, claim throws, undo failure) + R3 exact undo writes; slot-db F4 discard ×1"}
  F6: {result: pass, evidence: "inbox-assignment-routes.test.ts F6 ×3 (text/template/retry); slot-db F6 ×2 (SQL outcome; real send route with SQL claim → 409 conversation_resolved, provider got nothing)"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log exit 0; gate-vitest-full.log (full suite once at the end under the heavy lock); touched files route-and-contract-tests.log"}
  AC-PR: {result: pass, evidence: "PR #281 pushed with rtk proxy git push; ls-remote SHA = HEAD; impl note § r2 + API contract (r2); not merged"}
decisions:
  - "unassigned is always claimable by 'me' whatever expectedAssigneeUserId says; a strict CAS would 409 assigned_to_other with no holder [fixed F2 wording; decide_yourself: CAS shape]"
  - "one claim function with p_for_send: a send needs the conversation open and never takes over; Assign to me ignores resolved_at [F2, F6]"
  - "finishers keep the 112 order advisory lock → conversation → message, so every writer is C before S [F1]"
  - "a claim call that throws also runs the undo (found while reviewing my own reorder: otherwise a stuck pending bubble) [F4]"
  - "non-UUID expectedAssigneeUserId → 422 invalid_body; the field is ignored for userId other than 'me' [decide_yourself: error names]"
failed: []
invariants:
  - "every staff send path: pending row (or retry claim) → claimForSend(undo) → provider; a refused or failed claim leaves no row, no retry claim, no assignee change, no inbox.claim row"
  - "every writer locks the conversation row before the conversation's inbox_live_signals row"
  - "release applies migration 115 before the app restart (F5)"
unverified:
  - "115 not applied on any shared DB: taken from the brief and the W1 handoff, not re-checked against DEV/prod (no remote DB calls in this round) — owner: W3 release pre-flight"
  - "Supabase Realtime delivery of a DELETE event with only the surrogate id (no Realtime server locally) — owner: W2 on DEV / W3"
  - "the local-stack PostgREST suites with r2 115 (no local Supabase stack for this tree) — owner: main, before W3"
review_focus:
  - "supabase/migrations/115_inbox_assignment_live_signals.sql §2 claim (CAS branches), §6 finishers (lock order), §7 discard (pointer restore + signal)"
  - "src/application/inbox/assign-conversation.ts claimForSend / undoRefusedSend / assignToMe"
  - "src/application/inbox/send-staff-message.ts and staff-inbox-actions.ts: claim placement after the pending row / retry claim"
scope_drift: []
in_flight: []
next_step: "Re-review PR #281 at head, then dispatch W2 against the r2 API contract (send expectedAssigneeUserId from the locked composer)."
