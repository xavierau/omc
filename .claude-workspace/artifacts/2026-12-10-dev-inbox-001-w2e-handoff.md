---
id: artifacts/2026-12-10-dev-inbox-001-w2e-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W2e
state: done
brief: inline (brief-v1 INBOX-001-W2e, main 2026-12-10)
base: f8126841
head: 52951708  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: inbox-paging.test.ts (11), inbox-w2e.postgrest.db.test.ts (8), AC-R2-4 case in inbox-staff.postgrest.db.test.ts, 2 fake-provider cases in provider-factory.test.ts; changed: inbox-w2c 'AC-F3 a receipt image creates the points claim' now asserts the r2 #2 ruling (0 receipt rows, 0 sends) — deliberate, by the main ruling, not a weakening. Nothing removed."
gate: {result: "tsc 0; vitest 863 passed / 43 skipped files, 10223 tests; build 0; eslint on 114 files changed vs 7fc8a240: 0 errors, 1 pre-existing warning (sidebar.tsx window.location)", log: artifacts/evidence/2026-12-10-inbox-001-w2e/}
next: {owner: main, action: "re-review commit 52951708 on draft PR #269 (inbox-paging.ts poll rules, handover-state-handlers.ts opt-in precedence, migration 114); then W3 (pilot deploy) applies 113 + 114"}
blockers: []
refs: [reviews/2026-12-10-inbox-001-code-review-r2, artifacts/2026-12-10-inbox-001-w2e-impl, artifacts/2026-12-10-dev-inbox-001-w2d-handoff, specs/2026-12-09-inbox-001-operator-inbox, kanban:INBOX-001]
---
ac:
  AC-R2-1: {result: pass, red_first: "ac-r2-1-3-unit-red.log: base logic extracted unchanged → 120 msgs, load older ×2, 5 new → 120 shown not 125 (m071-m075 missing); 1 load older → 100 not 105", evidence: "ac-r2-1-3-unit-green.log: inbox-paging.test.ts 6 thread cases — m001..m125 in order, 125 unique; 21..125 then load older reaches m001; 4 polls contiguous; >50 new → restart from newest page, no gap; status update on latest page wins"}
  AC-R2-2: {result: pass, red_first: "ac-r2-2-db-red.log at base: receipt image → receipts 'processing'; opt-in YES/NO → consent stayed 'pending'", evidence: "ac-r2-2-db-green.log (inbox-w2e 8 + inbox-w2c 14, 22/22): ON restaurant handed over — receipt image → 0 receipt rows, 0 sends, 0 FlowForge calls, 1 inbound 'image' inbox row, handover unchanged; control without handover still 'processing'; Flow submission → email job, confirm code → pending|true, 0 sends; opt-in YES → opted_in + consent_granted, NO → opted_out, 0 sends; YES while a receipt is pending_confirmation → receipt and consent unchanged, 0 sends; JOIN/CLAIM/YES-without-prompt → nothing, 0 sends; no phone digits in logs"}
  AC-R2-3: {result: pass, red_first: "ac-r2-1-3-unit-red.log: resolved first-page c118 and older-page c040 stayed listed; load more after a poll produced a duplicate", evidence: "ac-r2-1-3-unit-green.log: inbox-paging.test.ts 5 list cases — c118 gone after the poll, c021 (loaded older, still open) stays, 100 rows, no duplicates; older-page c040 resolved → gone; bumped c030 moves to top once; load more reaches all 119 in order; no load more → 1 request per poll"}
  AC-R2-4: {result: pass, red_first: "ac-r2-4-db-red.log: resolve left the total unchanged (expected 2 to be 0)", evidence: "mig114-validate-rollback.log (rolled-back txn: 5 → 3 with one resolved, 5 after reopen, idempotent rerun, grant service_role EXECUTE only, SECURITY DEFINER STABLE, old body after ROLLBACK) then mig114-apply.log exit=0; ac-r2-4-db-green.log: unread route total drops by 2 on resolve, back on reopen; inbox-staff 6/6"}
  AC-R2-5: {result: pass, red_first: "ac-r2-5-unit-red.log: 'No webhook adapter for provider: fake'", evidence: "ac-r2-5-live-fake.log: next dev with WHATSAPP_PROVIDER=fake (scripts/inbox-w2-dev-app.sh), HMAC-signed v2 inbound → 200 ok, 1 inbound text row in the ON scratch restaurant's inbox, unread 1; wrong signature → 401 (4/4). ac-r2-5-prod-refused.log: next start (production build) with the fake → 500, 0 inbox rows, log 'WHATSAPP_PROVIDER=fake is refused outside development and test'. ac-r2-5-unit-green.log 8/8. Scratch restaurants and their processed_webhooks keys deleted"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log tsc_exit=0; gate-vitest.log vitest_exit=0 (863 files / 10223 tests); gate-build.log build_exit=0; gate-eslint.log 0 errors (files: gate-eslint-files.txt, 114)"}
  AC-PR: {result: pass, evidence: "push via rtk proxy git; ls-remote SHA == HEAD; gh pr view 269 isDraft true; body has a W2e section"}
decisions:
  - "Thread poll = merge-and-keep (fold the previous newest page into older), restart from the newest page when a poll shares no message with what is loaded [decide_yourself]"
  - "List poll = re-walk every loaded page each poll (k requests for k pages, 1 without load more); a poll older than a landed load-more is discarded [decide_yourself]"
  - "Opt-in YES/NO during handover runs the existing handlers unchanged under send suppression (recorded silently) [fixed: ruling, condition met]"
  - "Added: a YES/NO while the member has a receipt in pending_confirmation is left alone (receipt wins YES/NO in normal routing, Q-G; consent is not recorded from a reply meant for the receipt)"
  - "Not escalated: receipt during handover is untouched and visible in the inbox (no orphan row), not a worse state than develop's; the diner gets no automatic points for it, which is the ruling's trade"
  - "Migration 114 applied locally by psql -f like 109-113 (local schema_migrations stops at 108)"
  - "AGENTS.md written by next dev during the walk was deleted, not committed (outside files_allowed)"
failed:
  - tried: "walk check conv === '1|t'"
    result: "psql renders a boolean inside a text concat as 'true'; fixed the scratch script, reran on a fresh scratch restaurant (first run's restaurant was cleaned up in finally)"
known_gaps:
  - "Migration 114 applied to the local w4 stack only, not DEV or prod"
  - "A receipt image sent during handover earns no automatic points; staff handle it or the diner resends after resolve"
  - "Thread restart after a >50-message burst between polls drops the loaded older pages (no gap; load older again)"
  - "List polls cost k sequential requests every 10 s when k pages are loaded"
  - "The walk scripts are scratch copies in the evidence folder (scripts/ is outside files_allowed)"
  - "handoffs.md / active/*.md index rows not written (outside files_allowed)"
invariants:
  - "During handover no bot message reaches the diner; only Flow submission, booking confirm code and opt-in YES/NO (no pending receipt) change state"
  - "No receipt row is created during handover"
  - "inbox_unread_total = sum of unread_count over conversations with resolved_at IS NULL"
  - "WHATSAPP_PROVIDER=fake never runs outside development/test (getProvider throws)"
  - "OFF restaurants unchanged (the state handlers run only behind the ON gate)"
unverified:
  - "Migration 114 on DEV or prod"
  - "The paging rules in a real browser session (unit-tested against fake servers that page like read-inbox.ts; hook wiring checked by tsc, eslint and the build only)"
review_focus:
  - "src/hooks/inbox-paging.ts: threadAfterPoll overlap/restart rule; walkListPages + listAfterPoll stale-poll rule"
  - "src/hooks/use-inbox.ts: loadedPages ref synced in an effect"
  - "handover-state-handlers.ts: recordOptinReply pending-receipt precedence"
  - "114_inbox_unread_total_open_only.sql"
scope_drift:
  - "handoffs.md and active/*.md index rows not written (outside files_allowed)"
next_step: "Re-review commit 52951708 on draft PR #269; W3 applies migrations 113 and 114 before switching the pilot on."
