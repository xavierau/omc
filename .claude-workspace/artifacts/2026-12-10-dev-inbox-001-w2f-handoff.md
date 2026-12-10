---
id: artifacts/2026-12-10-dev-inbox-001-w2f-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W2f
state: done
brief: inline (brief-v1 INBOX-001-W2f, main 2026-12-10)
base: 0d6a4471
head: "the records commit on top of bd7e85df (verified in the returned handoff block)"
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: 3 ON-handover START cases in inbox-webhook.postgrest.db.test.ts, 2 OFF START cases in inbox-switch.postgrest.db.test.ts. Nothing removed or weakened; WAQ-015 test files byte-identical to origin/develop except handlers.test.ts, whose only differences are the INBOX lines already on the branch (handlers-test-vs-develop.diff)"
gate: {result: "fail on 1 timing test unrelated to the diff: tsc 0; vitest 864 files / 10267 tests pass, 1 failed (day-view-layout 'lays out 300 bookings' took 93 ms vs its 50 ms bound under machine load; file untouched since 91cca7c2, 9/9 alone); build 0; eslint 0 errors", at: 2026-12-10T18:58Z, log: artifacts/evidence/2026-12-10-inbox-001-w2f/}
next: {owner: main, action: "accept or re-run the vitest gate (1 unrelated timing failure), review 0d6a4471..HEAD (merge 28fc270f + W2f bd7e85df), then rule on the W3 r3 release"}
blockers: []
refs: [artifacts/2026-12-10-dev-inbox-001-w3r2-handoff, specs/2026-12-09-inbox-001-operator-inbox, kanban:INBOX-001, kanban:WAQ-015, github:269, github:276]
---
ac:
  AC-MERGE: {result: pass, evidence: "merge commit 28fc270f (no rebase, no force-push); git merge-base --is-ancestor origin/develop HEAD exit 0; gh pr view 269 mergeable MERGEABLE (after push); ac-merge-waq015-tests.log: the 8 PR #276 test files + domain handover.test.ts, 9 files / 296 tests pass; 7 of the 8 identical to origin/develop, handlers.test.ts differs only by pre-existing INBOX lines (handlers-test-vs-develop.diff)"}
  AC-START: {result: pass, red_first: "ac-start-db-red.log at 28fc270f: ON + handed over, START/訂閱/重新訂閱 → marketing consent '' (nothing written), 3 failed; the 2 OFF cases already passed (develop behaviour)", evidence: "ac-start-db-green.log (inbox-webhook + inbox-switch + inbox-w2c + inbox-w2e, run with --no-file-parallelism, 64/64): ON restaurant handed over, unsubscribed member with an opted_out marketing row → START, 訂閱, 重新訂閱 each: active marketing row opted_in, members.status active, 0 provider sends, handover still active, inbound stored. OFF restaurant: START and 訂閱 → one sendText with the WAQ-015 resubscribed reply, opted_in + active, 0 inbox rows. STOP-during-handover case still green"}
  AC-GATE: {result: fail, evidence: "gate-tsc.log, gate-vitest.log, gate-build.log, gate-eslint.log (files: gate-eslint-files.txt, 116 changed vs origin/develop): tsc_exit=0; vitest_exit=1 — 1 failed / 10267 passed: src/components/dashboard/bookings/__tests__/day-view-layout.test.ts:96 expected 93.24 ms < 50 ms (wall-clock bound, under the shared machine's load; neither branch nor develop changed that component, last touched 91cca7c2 BOOK-022; gate-vitest-perf-alone.log 9/9 alone); build_exit=0; eslint 0 errors, 1 pre-existing warning (sidebar.tsx window.location). Full suite not re-run per test-discipline"}
  AC-PR: {result: pass, evidence: "push via rtk proxy git; ls-remote SHA == HEAD; gh pr view 269 isDraft true; body has a W2f section (all in the returned block)"}
decisions:
  - "START during a handover runs in the silent state-handler path (handover-state-handlers.ts recordResubscribe → WAQ-015's own handleResubscribe inside withBotSendsSuppressed), not a new 'record_start_only' gate decision — why: zero change to WAQ-015 code (its reply, incl. the nonMember reply, is refused at the automated port like every other state handler's), so the escalate_if on WAQ-015 logic never triggers [fixed 2]"
  - "The handover is not ended or touched by START — why: spec Q1 default mirrored; only STOP-like recording [fixed 2]"
  - "Merge conflicts resolved by keeping both sides: handlers.test.ts both mock blocks (INBOX agent-config pin + WAQ-015 membersUpdate spy); INDEX/active deploys/handoffs rows from both; kanban INBOX-001 and WAQ-015 cards both kept in review — why: no overlap in meaning [fixed 3]"
  - "Auto-merged member-handlers.ts: recordUnsubscribe (INBOX F4 extraction, used by STOP during handover and by handleUnsubscribe) now revokes MARKETING only via develop's revokeMarketingConsentForUnsubscribe; doc comment updated from 'every consent revoked' — why: WAQ-015 wins [fixed 1]"
failed:
  - tried: "running the 4 inbox DB files with vitest's default file parallelism"
    why: "a different case failed each run (STOP got a reply once, an F4 mirror case once, a START case once); all 64 pass with --no-file-parallelism 3 of 3 runs and each file alone"
    evidence: "scratch runs, not kept; ac-start-db-green.log is the serial run"
    replaced_by: "serial DB runs; cause hypothesis below is unconfirmed"
  - tried: "full vitest gate under the heavy lock"
    why: "1 wall-clock perf assertion (day-view-layout, 50 ms bound) failed at 93 ms; unrelated to this diff"
    evidence: "gate-vitest.log; gate-vitest-perf-alone.log 9/9"
    replaced_by: "not re-run (test-discipline: no re-run to see if it still fails); main decides whether a CI run suffices"
invariants:
  - "STOP during a handover: recorded (status unsubscribed, marketing consent opted_out), 0 sends"
  - "OFF restaurants: no inbox gate; START gets WAQ-015's reply exactly as develop"
unverified:
  - "Why parallel DB files interfere (unconfirmed — looked in: each file's beforeAll sends NOTIFY pgrst 'reload schema'; a request during the reload could fail the handover lookup, which fails open to 'reply' by design, threat O4). Pre-existing harness property; production unaffected. Owner: main, if it matters"
  - "No live walk on a running app (POC evidence is the DB tests through the real POST handler with the faked provider)"
review_focus:
  - "src/app/api/webhooks/whatsapp/handover-state-handlers.ts recordResubscribe: runs after opt-in YES/NO; a non-member START logs handler 'resubscribe' with its nonMember reply suppressed"
  - "src/app/api/webhooks/whatsapp/member-handlers.ts recordUnsubscribe: the merge result (marketing-only)"
scope_drift: []
next_step: "Review the merge + W2f commits, then dispatch W3 r3 (release) with WAQ-015 riding along."
