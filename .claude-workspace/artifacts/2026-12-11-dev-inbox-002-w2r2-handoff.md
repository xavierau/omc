---
id: artifacts/2026-12-11-dev-inbox-002-w2r2-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-11
status: active
item: INBOX-002-W2R2
state: done
brief: inline (INBOX-002-W2R2 brief-v1, 2026-12-11)
base: c20abe95
head: 37b972ba
branch: feature/inbox-002-assignment-live
pushed: true
stage: poc
suite_changed: true
gate: {result: pass, at: 2026-12-11T07:10Z}
next: {owner: main, action: "re-review PR #281 W2 r2 (c20abe95..head, excluding merge a953da90), then W3 release with Realtime proven on DEV/prod"}
blockers: []
refs: [artifacts/2026-12-11-inbox-002-w2r2-impl, tests/evidence/2026-12-11-inbox-002-w2r2, artifacts/2026-12-11-inbox-002-w2-impl, specs/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-11-inbox-002-assignment-live-updates]
---
ac:
  AC-F1: {result: pass, evidence: "inbox-live.test.ts 'no signals for 60 s → list and open thread refetch once' + inbox-refresh.test.ts window boundary (fires at closesAt+1 s, not before); mutation-spot-checks.log: safety refetch removed → CAUGHT, window timer removed → CAUGHT"}
  AC-F2: {result: pass, evidence: "inbox-refresh.test.ts: thread and list out-of-order (newer first) → newer applied; list overtaken by load more re-reads with 2 pages; mutation: guard removed → 2 tests fail, re-read removed → 1 fails"}
  AC-F3: {result: pass, evidence: "inbox-live.test.ts AC-F3 block (SUBSCRIBED alone connecting/poll on/no catch-up; ok → live + 1 list + 1 thread; error → reconnecting; re-join waits for ok); f3-live-ready-probe.log on real Realtime (SUBSCRIBED +222 ms state connecting, system ok +232 ms → live, 5/5 PASS); walk: ok frame before data-live=live on first connect and after the restart"}
  AC-F4: {result: pass, evidence: "inbox-live.test.ts AC-F4: visible while live → 1 list + 1 thread; also while connecting and reconnecting; mutation CAUGHT"}
  AC-F5: {result: pass, evidence: "inbox-assignment-ui.test.tsx AC-F5: 409 + failed refresh → error stays (rendered inbox-composer-error); refresh shows me → cleared, draft kept; mutations CAUGHT"}
  AC-NITS: {result: pass, evidence: "F6 inbox-assignment-ui.test.tsx (notice cleared on holder change); F7 inbox-live.test.ts A→B→A connecting; F8 walk: 3 conversations / 5 selections → assignees GETs=1"}
  AC-WALK: {result: pass, evidence: "tests/evidence/2026-12-11-inbox-002-w2r2/walk: 29/29, 20 shots 1440+390, 0 blocking; live lock 2.6 s; Realtime stopped → banner → 409 raced → poll 6.5 s → restart banner gone 8.3 s"}
  AC-GATE: {result: pass, evidence: "full-vitest.log 870 files / 10392 tests passed (heavy lock, once); tsc.log exit 0 (heavy lock; run 1 failed on the new probe script regex flag, tsc-run1-probe-regex.log, fixed, re-run once); lint-touched.log eslint exit=0"}
  AC-PR: {result: pass, evidence: "pushed with rtk proxy git push; ls-remote SHA = local HEAD (docs commit on top of code head); gh pr view 281 mergeable=MERGEABLE, state OPEN, not merged; testid-registry row for data-live (no test id changed)"}
decisions:
  - "safety refetch 60 s from the live controller, only while live and visible; window timer at next boundary +1 s, every state [decide_yourself: interval, scheduling]"
  - "sequence guard = counter RefreshGate, responses dropped not aborted [decide_yourself: guard]"
  - "forwarded status POSTGRES_CHANGES_OK [decide_yourself: status name]"
  - "visibility catch-up owned by the live controller; list/thread usePoll no longer listens to visibility (one refetch each)"
  - "data-live on the existing inbox-list-panel for the walk; no test id changed (registry row added)"
failed: []
invariants:
  - "poll paused only in 'live', which needs the postgres_changes system ok"
  - "an older refresh response never overwrites a newer applied one"
  - "a stale-looking refusal clears only on a holder/resolved change since it showed; the draft is never touched"
unverified:
  - "Realtime on DEV/prod and token refresh in a long session — owner: W3"
  - "PR CI checks on the pushed head not read at handoff time — owner: main (gh pr checks 281)"
  - "the hooks' wiring of the pure rules has no unit test (no DOM env, R9); the walk exercises F3, F8 and the refusal path in the browser — owner: main (review)"
  - "after a 409 with a failed refresh, a later refresh revealing the real holder clears the raced line (key changed), per the fixed rule; draft kept — owner: main"
review_focus:
  - "src/hooks/inbox-live.ts startInboxLive"
  - "src/hooks/inbox-refresh.ts refreshList + use-inbox.ts loadMore loadedPages"
  - "src/hooks/use-clear-on-change.ts call sites"
scope_drift:
  - "restarted this tree's Supabase stack (whatsapp-crm-wt16) from a scratch workdir copy of supabase/config.toml over the existing volumes, re-seeded walk data"
  - "untracked AGENTS.md appeared in the tree during the run; not mine, left untouched and uncommitted"
in_flight: []
next_step: "Re-review PR #281 W2 r2; W3 proves Realtime on DEV/prod."
