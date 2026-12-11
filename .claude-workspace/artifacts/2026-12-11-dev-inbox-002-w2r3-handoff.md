---
id: artifacts/2026-12-11-dev-inbox-002-w2r3-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-11
status: active
item: INBOX-002-W2R3
state: done
brief: inline
base: 5da000bb5652cb5bc19ff131086991e31ca60d39
head: 7d5bfa910388bfbac8a165d056cd29958d1a7ae7
branch: feature/inbox-002-assignment-live
pushed: true
gate: {result: pass, at: 2026-12-11T08:02:04Z}
next: {owner: main, action: "re-review PR #281 delta 5da000bb..HEAD (code in 3cedda1b), then W3 release"}
blockers: []
refs: [artifacts/2026-12-11-inbox-002-w2r3-impl, tests/evidence/2026-12-11-inbox-002-w2r3, artifacts/2026-12-11-dev-inbox-002-w2r2-handoff, specs/2026-12-11-inbox-002-assignment-live-updates, kanban:INBOX-002]
---
stage: poc (WT_STAGE=poc, slot 16)

ac:
  AC-R1: pass   # red-r1-r2-on-r2-code.log (a, b, b', c red on r2); touched-tests.log green; 3 R1 mutants caught
  AC-R2: pass   # red-r1-r2-on-r2-code.log (thread + list red on r2); mutant "accept advances on failure" caught
  AC-R3: pass   # inbox-assignment-ui.test.tsx AC-R3; walk.log F8 assignees GETs=1
  AC-NITS: pass # N4 tests; N5 red-n5-on-r2-code.log then green, walk join->ok 2475 ms with no banner; N7 journal committed
  AC-GATE: pass # tsc exit 0, full vitest 870 files / 10412 tests (heavy lock, once each, pre-merge head d887e853); lint-touched exit 0
  AC-PR: pass   # ls-remote = HEAD; gh pr view 281 OPEN + MERGEABLE, not merged (pr-state.json)

decisions:
  - "WINDOW_RETRY_MS = 5 s, no cap [decide_yourself: backoff]"
  - "window timer effect keyed on the applied thread snapshot object [decide_yourself: keying]"
  - "assignees read keyed on the open conversation id while not ready [decide_yourself: retry trigger]"
  - "N5: new LIVE_JOINED_GRACE_MS = 5 s after the ack; a 2 s restart would still flash in the AC case (ack 300 ms, ok 2.4 s)"
  - "closing boundary exact to the ms: closesAt - 241 min + 1 ms (closingStartsAtMs in reply-window.ts)"

failed: []

invariants:
  - "only a 200 answer advances the refresh gate; an older answer never lands over a newer successful one"
  - "the window timer re-arms after every applied snapshot; a passed boundary retries in <= 5 s"
  - "a ready staff list is read once per restaurant"
  - "a refusal/notice clears only on a change into a state it no longer describes; the draft is never touched"
  - "only the postgres_changes system ok goes live (r2 F3)"

unverified:
  - "R1 and the R3 error path not run in a browser (unit-tested only)"
  - "hook effect deps not unit-tested (no DOM env, R9); the walk covers F3/N5, F8, the refusal path"
  - "PR CI: gh pr checks 281 reports no checks on the branch"

review_focus:
  - "src/hooks/inbox-refresh.ts scheduleWindowRefetch: uncapped 5 s retry under large client clock skew"
  - "src/hooks/use-inbox.ts window effect keyed on snapshot; useInboxAssignees cancels an in-flight first read on switch"
  - "src/hooks/use-clear-on-change.ts + inbox-assignee.ts refusalSettled / noticeSettled"

scope_drift:
  - "PR went CONFLICTING after push (develop gained WAQ-017 #284): merged origin/develop in 5f081a38; only poc-log.md conflicted, both sides kept; no inbox file in the merge delta; inbox tests green after merge (post-merge-touched-tests.log); full gate ran on pre-merge head d887e853"
  - ".claude/kanban.json not linked to the r3 artifacts (outside files_allowed)"
  - "untracked AGENTS.md left untouched"

next_step: "Re-review PR #281 r3 delta 5da000bb..HEAD, then run W3 release."
