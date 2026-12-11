---
id: artifacts/2026-12-10-dev-inbox-001-w3r4-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
supersedes: artifacts/2026-12-10-dev-inbox-001-w3r3-handoff
superseded_by: null
item: INBOX-001-W3-r4
state: done
brief: inline (brief-v1 INBOX-001-W3-r4, main 2026-12-10)
base: 465488da
head: "the docs commit on docs/inbox-001-release-2026-12-10 (verified in the returned handoff block)"
branch: docs/inbox-001-release-2026-12-10
pr: "docs PR into develop (number in the returned handoff block); release PR https://github.com/xavierau/omc/pull/278 (merged)"
pushed: true
stage: poc
suite_changed: "none (no code or test change)"
gate: {result: "pass: tsc 0, vitest 0 (865 files / 10,268 tests passed) on tree 574319d3 = main fbeb64fe tree", log: deploys/evidence/2026-12-10-inbox-001-w3r4/gate-vitest.log}
next: {owner: main, action: "relay to the owner: Owner checklist (S1-S6, phone steps 1-10, W1-W4) all NOT RUN; merge the docs PR (kanban change, so not low-risk); delete remote rel-inbox001 and the box helper dir when the pilot settles"}
blockers: []
refs: [deploys/2026-12-10-inbox-001-pilot-release, artifacts/2026-12-10-dev-inbox-001-w3r3-handoff, reviews/2026-12-10-prod-release-review, kanban:INBOX-001, kanban:WAQ-015, github:269, github:276, github:278]
---
ac:
  AC-REL: {result: pass, evidence: "box HEAD 8481b9b3; RELEASE.json source_commit fbeb64fe (main tip, contains #269 and #276) build_id 0268N-S_pisYEJvlLQbG3 == .next/BUILD_ID; /login embeds new id 1x, old 0x; route cache absent; app pid 1595245 / worker 1595314 (were 1458022 / 1458074); /api/health 200; /login chunk 200 (post-deploy.log)"}
  AC-MIG: {result: pass, evidence: "backup 2513241770 COMPLETED 2026-12-09T19:31Z, push 15:37Z < 19:00Z; deploy 85401959 applied 109-114; ledger 108-114; RLS true on 4 inbox tables; enabled = [2e578557-...] only (post-deploy.log, switch.log)"}
  AC-KEY: {result: pass, evidence: "Forge PUT 202, 28 -> 29 keys, others unchanged; box .env grep -q present (1 line), decodes to 32 bytes (length only); /api/dashboard/inbox 401 unauthenticated (env-apply.log, env-box-verify.log)"}
  AC-JOB: {result: pass, evidence: "job 2248954 installed, cron 15 20 * * *; manual run exit 0 {bodiesPurged 0, conversationsDeleted 0, waMessagesPurged 0}; Kushiro content_preview 8,977 before = 8,977 after (job-manual-run.log)"}
  AC-OFF: {result: pass, evidence: "16:08:51Z: no restaurant has inbox rows; enabled = pilot only; members unsubscribed 0->0, marketing opted_out 0->0. Logs before 15:11:50-15:36:50 vs after 15:37:50-16:07:51: Kapso 4->4, StampRewards (name match) 5->6, worker sweepIntegrationQueues 5->6; new: 3x Next 'Server Reference ID ... Received x', which comes from outside requests with a junk Next-Action header (the app has 0 server actions; ~40 earlier occurrences under older builds) and is not from the release (ac-off.log, server-action-check.log)"}
  AC-RECORD: {result: pass, evidence: "runbook § W3 r4 outcome, Rollback (pilot row; job 2248954; code to a1237a08), State left behind; Owner checklist S1-S6 / 1-10 / W1-W4 NOT RUN; kanban INBOX-001 + WAQ-015 notes; ls-remote = HEAD for pushed branches (in the returned block)"}
decisions:
  - "Records on a new branch docs/inbox-001-release-2026-12-10 off develop, since the feature branch is merged [decide_yourself]"
  - "Job is server-level like the six existing ones; command per runbook step 9 (no per-endpoint wrapper script exists for inbox-prune, unlike the other jobs; the brief fixes run-cron-endpoint.sh)"
  - "AC-OFF windows from a minute line-mark logger started on the box at 15:11:50Z (log lines carry no timestamps): before 15:11:50-15:36:50 (25 min, all the history the marker has), after 15:37:50-16:07:50 (30 min)"
  - "INBOX-001 and WAQ-015 stay in kanban review (released, owner checks pending), as EATS-007"
failed: []
invariants:
  - "inbox_enabled_restaurants = the pilot only; no other restaurant has inbox rows"
  - "no force push except release.sh's by-design orphan push of the release branch"
unverified:
  - "Inbox behaviour end to end on prod (staff and phone journeys; no staff login, owner accepted) (unconfirmed — looked in: nothing to run without a staff login and a phone)"
  - "The key is read by the running app (next start loads .env; not in /proc environ by design); first proven when a pilot message is sealed (unconfirmed — looked in: box .env, /proc/1595245/environ)"
review_focus:
  - "AC-OFF: 3 'Server Reference ID ... Received x' errors in the 30 min after the deploy (0 in the 25 min before; 0 under the previous build's 6 h). Judged outside probes, not the release; main may want to confirm"
scope_drift: []
next_step: "Owner runs the Owner checklist on prod; rollback per runbook § Rollback if anything misbehaves (pilot row first)."
