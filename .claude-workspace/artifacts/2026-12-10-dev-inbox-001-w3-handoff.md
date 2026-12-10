---
id: artifacts/2026-12-10-dev-inbox-001-w3-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: superseded
supersedes: null
superseded_by: artifacts/2026-12-10-dev-inbox-001-w3r2-handoff
item: INBOX-001-W3
state: blocked
brief: inline (brief-v1 INBOX-001-W3, main 2026-12-10)
base: 72126540
head: 4823fa7f  # merge of develop f403aa3f; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "none (no code or test change; the merge brings develop's EATS-007 files unchanged)"
gate: {result: "not run: blocked before the release gate", log: null}
next: {owner: main, action: "rule on the release order against the in-flight EATS-007 release (deploys/2026-12-10-eats365-name-release-runbook), then dispatch W3 r2 from § Runbook of deploys/2026-12-10-inbox-001-pilot-release"}
blockers:
  - "escalate_if 1: main 347b14e1 holds EATS-007 (#271 via release PR #273), not on prod (prod = main@31f68524, release 91bb0a00)"
  - "that EATS-007 release is in flight from another session: remote rel-eats365-name, candidate a1237a08 built, push blocked by HTTP 408; two releases cannot share the orphan release branch"
refs: [deploys/2026-12-10-inbox-001-pilot-release, deploys/2026-12-10-eats365-name-release-runbook, specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox, kanban:INBOX-001, kanban:EATS-007]
---
ac:
  AC-REL: {result: blocked, evidence: "not started; prod still main@31f68524, BUILD_ID -7jVaN5sTDiNNF1iBbGuU, pids 820678/820749"}
  AC-MIG: {result: blocked, evidence: "pre-flight only: ledger max 108, no inbox objects, backup 2513241770 COMPLETED 2026-12-09T19:31:18Z (box pf.json, managed-backups.json)"}
  AC-KEY: {result: blocked, evidence: "key generated at ~/.config/omc-inbox/inbox-encryption-key (700/600, 32 bytes, never printed); box env INBOX_ENCRYPTION_KEY absent"}
  AC-JOB: {result: blocked, evidence: "no inbox-prune job (6 jobs listed); OFF baseline Kushiro content_preview non-null 8977 at 04:39:52Z"}
  AC-WALK: {result: blocked, evidence: "no pinned prod staff login; prod serves zh-HK only, so an en walk can't run on prod"}
  AC-OWNER: {result: pass, evidence: "deploys/2026-12-10-inbox-001-pilot-release § Owner checklist: 10 steps, all NOT RUN, plus the rollback"}
  AC-RECORD: {result: partial, evidence: "runbook written with outcome BLOCKED; kanban INBOX-001 in review; branch pushed (ls-remote checked in the returned block). No release ids exist yet"}
decisions:
  - "Did not merge #269 into develop: it would put INBOX-001 on the path of the in-flight EATS-007 release with no benefit before the ruling"
  - "Merged develop into the feature branch (mechanical: two append-only workspace files, both sides kept) so #269 is mergeable when the ruling lands [fixed: conflict resolution allowed]"
  - "Generated the key locally now (no prod effect) [fixed: R3 handling]"
  - "Planned prune job time 20:15Z daily (04:15 HKT), after the 19:31Z managed backup [decide_yourself]"
  - "Planned job command calls scripts/cron/run-cron-endpoint.sh directly; there is no inbox-prune.sh wrapper and scripts/ is outside files_allowed"
failed: []
known_gaps:
  - "No scripts/cron/inbox-prune.sh wrapper and no deploy/README.md 'Forge Scheduled Jobs' row for inbox-prune (repo rule: every cron route ships both); outside files_allowed"
  - "handlers.ts line 65 comment says a handover keyword 'gets no reply'; handover-gate.ts sends the one ack (W2b). Stale comment, not touched"
  - "Review artifacts reviews/2026-12-10-inbox-001-code-review{,-r2} exist only as untracked files in the main checkout; the kanban card links them"
invariants:
  - "Nothing on develop, main, release, the DB, Forge env or Forge jobs changed in this run"
unverified:
  - "Uplink speed now (sdkmanager pid 54281 exited; NordVPN still on)"
  - "Whether pilot handoff_to_staff sends any message of its own (checklist step 9 allows both outcomes)"
review_focus: []
scope_drift: []
next_step: "After main's ruling: W3 r2 follows § Runbook (gate on the merged tree, env key before the push, release PRs, release.sh with the HTTP/1.1 env, verify, switch-on SQL, Forge job, one run, Kushiro count check, walk with an owner-supplied OhMyClient staff login in zh-HK)."
