---
id: artifacts/2026-12-10-dev-inbox-001-w3r2-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
supersedes: artifacts/2026-12-10-dev-inbox-001-w3-handoff
superseded_by: null
item: INBOX-001-W3-r2
state: blocked
brief: inline (brief-v1 INBOX-001-W3-r2, main 2026-12-10)
base: b4ad18f8
head: "the records commit on top of b4ad18f8 (verified in the returned handoff block)"
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "none (no code or test change)"
gate: {result: "not run: blocked at the scope check before the release gate", log: null}
next: {owner: main, action: "rule on WAQ-015 (#276, on develop since 10:41:55Z) riding with INBOX-001, and on START during a handover; then dispatch W3 r3 from § Runbook (before 19:00Z for the backup gate)"}
blockers:
  - "escalate_if 1: origin/main..origin/develop holds WAQ-015 code (#276, 75352c66/979c9fca): webhook handlers, resubscribe-marketing use case, member repository, 8 test files. Not INBOX-001, not kanban"
refs: [deploys/2026-12-10-inbox-001-pilot-release, reviews/2026-12-10-prod-release-review, artifacts/2026-12-10-dev-inbox-001-w3-handoff, specs/2026-12-09-inbox-001-operator-inbox, kanban:INBOX-001, kanban:WAQ-015, github:269, github:276]
---
ac:
  AC-REL: {result: blocked, evidence: "not started; prod = release a1237a08 (main 347b14e1) per reviews/2026-12-10-prod-release-review; ls-remote release a1237a08 at 10:43Z"}
  AC-MIG: {result: blocked, evidence: "not started; backup 2513241770 COMPLETED 2026-12-09T19:31Z still qualifies until 19:00Z today; ledger 108 (review E6)"}
  AC-KEY: {result: blocked, evidence: "key file ~/.config/omc-inbox/inbox-encryption-key (600) unchanged; Forge env not written (env step runs only on a go to release)"}
  AC-JOB: {result: blocked, evidence: "no Forge job created; set unchanged (review E8)"}
  AC-OFF: {result: blocked, evidence: "nothing released, so no other restaurant's behaviour changed"}
  AC-WALK: {result: blocked, evidence: "~/.config/omc-inbox/staff-login absent; staff steps S1-S6 added to the runbook's Owner checklist, all NOT RUN"}
  AC-RECORD: {result: partial, evidence: "runbook § W3 r2 outcome + staff steps; active/deploys.md and handoffs.md rows; kanban unchanged (no release ids); branch pushed, ls-remote == HEAD in the returned block"}
decisions:
  - "Stopped at the scope check, before any develop/main/release/env/DB/Forge write [escalate_if 1]"
  - "Did not put INBOX_ENCRYPTION_KEY into the Forge env ahead of a go: harmless to old code, but it is a prod write for a release that may not run today"
  - "Did not merge develop into the feature branch: the merge itself is mechanical (keep both mock blocks in handlers.test.ts), but doing it now only matters once main rules on the scope"
failed: []
known_gaps:
  - "START during a handover: inboundGate exempts STOP only, so WAQ-015's START/訂閱/重新訂閱 would be swallowed for the pilot while a conversation awaits staff. Ruling needed if WAQ-015 ships with INBOX-001"
  - "Carried from r1: no scripts/cron/inbox-prune.sh wrapper or deploy/README.md job row; stale handlers.ts comment on the handover keyword reply; INBOX review artifacts untracked in the main checkout"
invariants:
  - "develop, main, release, PR #269 draft state, DB, Forge env and Forge jobs unchanged by r2"
unverified:
  - "Whether the merged tree (develop + #269) passes tsc/vitest: not run, since the merge itself was not made"
  - "Uplink speed for the ~110 MiB publish push (not measured)"
review_focus: []
scope_drift: []
next_step: "r3: after the ruling, merge develop into the branch (mechanical; add a START exemption only if main rules it, which is a code change r3's brief must allow), then follow the runbook from step 0, with rollback handle a1237a08. Start before 19:00Z or after a 2026-12-10 backup is COMPLETED."
