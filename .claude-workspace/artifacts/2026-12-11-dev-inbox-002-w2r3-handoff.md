---
id: artifacts/2026-12-11-dev-inbox-002-w2r3-handoff
type: artifact
author: dev
created: 2026-12-11
status: active
supersedes: null
superseded_by: null
related: [artifacts/2026-12-11-inbox-002-w2r3-impl, artifacts/2026-12-11-dev-inbox-002-w2r2-handoff, tests/evidence/2026-12-11-inbox-002-w2r3, kanban:INBOX-002]
---

# dev handoff: INBOX-002-W2R3 (PR #281 round-2 review fixes)

```handoff-file
item: INBOX-002-W2R3
stage: poc (WT_STAGE=poc, slot 16)
base: 5da000bb
branch: feature/inbox-002-assignment-live
state: done
deliverable: artifacts/2026-12-11-inbox-002-w2r3-impl
evidence: tests/evidence/2026-12-11-inbox-002-w2r3/
suite_changed_after_freeze: "r2 tests updated where the r3 rule replaces the r2 one (status on thread refreshes, reported window state, -241 min + 1 ms boundary, LIVE_JOINED_GRACE_MS after the ack, staleStep object shape); none weakened, none deleted"
decisions:
  - "WINDOW_RETRY_MS = 5 s, no cap [decide_yourself: backoff]"
  - "window timer effect keyed on the applied thread snapshot object [decide_yourself: keying]"
  - "assignees read keyed on the open conversation id while not ready [decide_yourself: retry trigger]"
  - "N5: new LIVE_JOINED_GRACE_MS = 5 s after the ack (a 2 s restart would still flash in the AC case)"
unverified:
  - "R1 and R3-error path not run in a browser (unit-tested only)"
  - "hook effect deps not unit-tested (no DOM env, R9); walk covers F3/N5, F8, the refusal path"
  - "PR CI checks on the pushed head: read with gh pr checks 281"
scope_drift:
  - "PR went CONFLICTING after push (develop gained WAQ-017 #284): merged origin/develop in 5f081a38; only poc-log.md conflicted, both sides kept; no inbox file in the merge delta; touched inbox tests re-run green after the merge (post-merge-touched-tests.log); the full gate ran on the pre-merge head d887e853"
  - ".claude/kanban.json not linked to the r3 artifacts (outside files_allowed)"
  - "untracked AGENTS.md left untouched"
in_flight: []
next_step: "main: re-review PR #281 r3 delta 5da000bb..HEAD, then W3 release"
```
