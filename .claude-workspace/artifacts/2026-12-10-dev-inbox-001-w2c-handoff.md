---
id: artifacts/2026-12-10-dev-inbox-001-w2c-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W2c
state: done
brief: inline (brief-v1 INBOX-001-W2c, main 2026-12-10)
base: ae2b249c
head: b439c7de  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: inbox-w2c.postgrest.db.test.ts (DB, F1/F3/F4/F6), staff-send-after-accept.test.ts (9), send-suppression.test.ts (2), inbox-timing.test.ts (3), F1 describe in agent-inbox-handover-race.test.ts (3), F4 cases in inbox-application.test.ts, F7 case in inbox-ui.test.tsx; changed: handoverAwareSilences tests → agentInboxHandover, botMayReply mock → inboundGate, worker-wiring DB test calls handOverToInbox like an auto run"
gate: {result: "tsc 0, vitest 861 files / 10199 passed (41 files skipped), build 0, eslint on 106 files changed vs 7fc8a240: 0 errors, 1 pre-existing warning (sidebar.tsx)", log: artifacts/evidence/2026-12-10-inbox-001-w2c/}
next: {owner: main, action: "review W2c commit b439c7de on draft PR #269 (migration 112, suppression scope, pending-row staff send); owner still decides finding 2 (handover expiry)"}
blockers: []
refs: [reviews/2026-12-10-inbox-001-code-review, artifacts/2026-12-10-inbox-001-w2c-impl, artifacts/2026-12-09-dev-inbox-001-w2b-handoff, specs/2026-12-09-inbox-001-operator-inbox, kanban:INBOX-001]
---
ac:
  AC-F1: {result: pass, red_first: "ac-f1-unit-red.log; db-red-at-base.log (shadow set handover 'agent')", evidence: "db-green-w2c-and-webhook.log: shadow → silence row, handoff_at NULL, next JOIN gets a normal reply; auto → handover 'agent'; agent-inbox-handover-race F1 describe (3)"}
  AC-F3: {result: pass, red_first: "db-red-at-base.log (booking stayed unverified, no receipt, no email job)", evidence: "db-green-w2c-and-webhook.log: handed over → code H2J3K4 promotes the booking (pending|true), receipt image → receipts row processing|ff-job-w2c, Flow submission → email job queued, each with 0 provider sends; plain text, HELP, MENU → 0 sends, nothing stored; same code without handover gets its normal replies; no phone digits in logs. FlowForge callback also suppressed during handover (beyond the three named handlers, to keep O1)"}
  AC-F4: {result: pass, red_first: "db-red-at-base.log (rows ended sent)", evidence: "db-green-w2c-and-webhook.log: staff send with delivered+failed receipts posted before the row → failed|131026 Message undeliverable; automated mirror delivered→failed → failed, read→delivered → read; never-appearing id → md5 of inbox rows unchanged. mig112-validate-rollback.log: park folds forward-only, record applies and deletes, 'exists' after the row; inbox-application.test.ts park/exists cases"}
  AC-F5: {result: pass, red_first: "ac-f5-unit-red.log (6 failed)", evidence: "unit-green.log staff-send-after-accept (9): finishing write throws or matches nothing → ok, message in thread status sent, 1 provider call, 1 audit row, log ids only; row is pending before the provider call; pending row cannot be retried (409 not_retryable, still 1 provider call); pre-send write error → no provider call; retry result write throws → ok; double click → 1 provider call. db-green-staff-and-store.log (14) unchanged green"}
  AC-F6: {result: pass, red_first: "db-red-at-base.log (failed send set staff_reply)", evidence: "db-green-w2c-and-webhook.log: failed staff send → handoff_at NULL; claimRetry + finishRetry(sent) → staff_reply; retry failing again → none. mig112-validate-rollback.log (rolled back, table gone after ROLLBACK) before mig112-apply.log"}
  AC-F7-9: {result: pass, evidence: "f7-screens/contact-us-banner-{zh-HK,en}-{1440,390}.png + .json: banner '(食客按了「聯絡我們」)' / '(the diner tapped Contact us)', 0 console errors; inbox-timing.test.ts fake clock: 23:00 HKT row shows a time at 23:59 and a date after midnight; failed mark-read POST resent on next poll, stops after success with unread 0"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log tsc_exit=0; gate-vitest.log 861 passed / 41 skipped files, 10199 tests, vitest_exit=0; gate-build.log build_exit=0; gate-eslint.log 0 errors, 1 pre-existing warning (files: gate-eslint-files.txt, 106)"}
  AC-PR: {result: pass, evidence: "ls-remote SHA == HEAD after push; PR #269 isDraft true; body has the W2c section and test plan"}
decisions:
  - "Suppression = AsyncLocalStorage scope checked by suppressibleMessaging/suppressibleTemplates wrapped outermost on the automated ports (suppressible(mirror(base))); refused sends never reach Kapso nor the thread; staff base ports untouched [decide_yourself]"
  - "F4 = park table + per-(restaurant, provider id) advisory lock shared by park and every writer; 1-day cleanup inside park [decide_yourself]"
  - "F5 = pending row before the provider call + finish_inbox_staff_send; after acceptance any write failure is logged and answered ok [decide_yourself]"
  - "F1 wiring: explicit AgentWorkerDeps.handOverToInbox called only when mode === 'auto', replacing the handoverAwareSilences decorator [fixed: auto only]"
  - "FlowForge receipt callback suppressed while handed over (async half of the receipt claim; O1) [fixed: O1]"
  - "AGENTS.md written by next dev during the screenshot run was deleted, not committed (outside files_allowed)"
failed:
  - tried: "vi.stubEnv('REDIS_URL', '') in the DB test"
    result: "parseRedisUrl threw Invalid URL; used vi.stubEnv('REDIS_URL', undefined)"
  - tried: "eslint $FILES from zsh"
    result: "zsh does not word-split; reran with xargs"
  - tried: "whole-project tsc once without the heavy lock (process slip); every gate step after ran under resource-lock heavy"
    result: "no harm observed"
known_gaps:
  - "Deposit booking payment link and booking 'received' message are suppressed during handover; staff send them by hand"
  - "BullMQ receipt worker submission-error message (markRejectedAndNotify) is outside any request scope and not suppressed"
  - "A staff row stuck pending (finish write failed or crash) is visible but not retryable; its receipt stays parked (no provider id)"
  - "A retry whose finishRetry failed keeps failed with a stale claim, re-claimable after 2 minutes"
  - "Migration 112 applied to the local w4 stack only, not DEV or prod"
