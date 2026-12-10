---
id: artifacts/2026-12-10-eats365-name-release-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
item: EATS-007
state: done
brief: inline (main, 2026-12-10, EATS-007 second resume, brief-v1)
base: 347b14e1d0c660e5f97a1fe7a09e76ff291865da
head: a1237a08afaa9f9265892c2b45fa8f1b0404c8aa
branch: docs/eats365-name-release-2026-12-10
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-10T03:19Z}
next: {owner: main, action: "review/merge the docs PR into develop; owner may ff the primary checkout's main after committing or moving the files that blocked it, then re-run wt-finish on --eats365-name"}
blockers: []
refs: [deploys/2026-12-10-eats365-name-release-runbook, github:273]
---
ac:
  AC-1: {result: pass, evidence: "probes 09:26:46Z 137,701 B/s (below), 09:28:19Z 1,687,226 B/s; push 09:28:31-09:30:29Z exit 0, no retry; ls-remote release a1237a08 (uplink.log, push-resume.log, ls-remote-release-after.log)"}
  AC-2: {result: pass, evidence: "Forge deploy 85360702 finished; box HEAD a1237a08, RELEASE.json source_commit 347b14e1, build_id TF7bbu0R0s8KUgliKZUQh == .next/BUILD_ID; /login new id x1 old x0; health 200; 6 eats365 POSTs 401; cron 401; daemons 1458022/1458074 stable to 4:43; logs clean; ledger max 108, 0 above (post-deploy-*.log, post-ledger.log)"}
  AC-3: {result: pass, evidence: "T1 member/query 200: 21db16e4 name '10% Off', 09c57718 'TEST Eats365 reward'; rest identical to 12-10 C4 (diff empty); CAS inactive, key call 401, key shredded; outbound since T0 0, TEST member messages 0; only writes 2 audit rows on the TEST integration (box-till-*.log, till-*.jsonl)"}
  AC-4: {result: pass, evidence: "both box dirs listed then deleted 09:34:02Z, ls fails after (box-cleanup.log); main ff REFUSED (owner's dirty deploys.md/kanban.json + untracked files; main-ff.log); wt-finish REFUSED stale local main (wt-finish.log)"}
  AC-5: {result: pass, evidence: "runbook + evidence on docs/eats365-name-release-2026-12-10, PR into develop; ls-remote == HEAD (see handoff block)"}
decisions:
  - "Pushed with --force-with-lease pinned to 91bb0a00 instead of the runbook's plain --force (per brief)"
  - "Till script runs under an EXIT trap that always CAS-revokes and shreds the key"
  - "Did not commit the box helpers or raw test-state (phone); evidence copies are phone-redacted"
failed: []
invariants:
  - "No non-TEST row written; no message queued; no migration"
unverified:
  - "Real Eats365 till rendering of the new names (checked via member/query answer only)"
review_focus: []
scope_drift: []
in_flight: []
next_step: "none for dev"
