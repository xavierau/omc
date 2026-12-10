---
id: artifacts/2026-12-10-dev-inbox-001-w2d-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W2d
state: done
brief: inline (brief-v1 INBOX-001-W2d, main 2026-12-10)
base: 78f8c899
head: d6fded3c  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: inbox-switch.postgrest.db.test.ts (11), inbox-switch.test.ts (4), W2d cases in inbox-routes, inbox-application, handlers, inbox-ui; changed: existing inbox DB tests insert their restaurants into inbox_enabled_restaurants in setup (store prune test inside its rolled-back txn), the handlers.test 客服 handover case passes { inboxOn: true }, recordAutomatedSend/agentInboxHandover callers pass the new switch dep. Nothing weakened or removed."
gate: {result: "tsc 0; vitest 862 passed / 42 skipped files, 10210 tests; build 0; eslint on 110 files changed vs 7fc8a240: 0 errors, 1 pre-existing warning (sidebar.tsx window.location)", log: artifacts/evidence/2026-12-10-inbox-001-w2d/}
next: {owner: main, action: "review the W2d commit on draft PR #269 (handlers.ts routeMessage options, inbox-http switch order, page.tsx server component, migration 113 prune filter); then W3 runs the switch-on SQL for the pilot row"}
blockers: []
refs: [artifacts/2026-12-10-inbox-001-w2d-impl, specs/2026-12-09-inbox-001-operator-inbox, artifacts/2026-12-10-dev-inbox-001-w2c-handoff, kanban:INBOX-001]
---
ac:
  AC-OFF: {result: pass, red_first: "db-red-at-base.log at 78f8c899: all 8 OFF cases failed on behaviour (sendText ack instead of sendInteractiveButtons menu / sendCtaUrlButton; 1 conversation from handoff_to_staff; 8|16 inbox rows; 2 parked; wa=null/null/null)", evidence: "db-green-switch.log: OFF restaurant (no switch row, AI off) — staff and 人工 get the same sends as free text (fallback menu), no ack, 0|0 inbox rows; 客服 → sendCtaUrlButton; CONTACT + tap → 2× sendCtaUrlButton; handoff_to_staff → 1 agent_silences row, 0 conversations, inboxHandoverActive false; inbound + template send → 0|0; Meta and Kapso v2 receipts → 0 parked; prune (rolled back) keeps 'old text' and both payloads"}
  AC-ON: {result: pass, evidence: "db-green-existing-on.log: inbox-webhook, inbox-w2c, inbox-staff, inbox-store DB files 54/54 with restaurants switched ON; db-green-switch.log ON contrast: 人工 → one zh-HK ack + handover keyword, prune purges ON text; unit suites (inbox-routes, inbox-application, agent race, contact-us, inbox-ui) green in gate-vitest.log"}
  AC-READFAIL: {result: pass, red_first: "db-red-at-base.log (no switch at base; the case failed)", evidence: "db-green-switch.log: SELECT on inbox_enabled_restaurants revoked from service_role → 200, the diner gets today's fallback menu (no ack), inbox rows unchanged, webhook log has exactly [{error, inbox.switch_read_failed, {restaurantId, error: 'inbox.switch_read failed: 42501'}}], no phone digits in webhook or console lines; inbox-switch.test.ts (4) incl. foreign error → name only; inbox-routes READFAIL → 404 + one console line"}
  AC-UI: {result: pass, evidence: "walk-zh-HK/ and walk-en/ (screenshots + walk.json), walk-{zh-HK,en}.log 12/12 each: OFF staff (W2 seed restaurant B) — no Inbox link or badge in the sidebar, /dashboard/inbox 404, GET /api/dashboard/inbox 404 {error: not_found}, /unread 404; ON staff (restaurant A switched on) — Inbox item, badge 3 == DB unread total, list via the sidebar link, API 200; 0 blocking layout findings; console errors only the OFF user's expected 404s"}
  AC-GATE: {result: pass, evidence: "mig113-validate-rollback.log (validated in a rolled-back txn: default off, idempotent on, prune keeps OFF / purges ON, grants service_role SELECT only, RLS on, table gone after ROLLBACK) then mig113-apply.log exit=0; gate-tsc.log tsc_exit=0; gate-vitest.log vitest_exit=0 (862 files / 10210 tests); gate-build.log build_exit=0; gate-eslint.log 0 errors (files: gate-eslint-files.txt, 110)"}
  AC-PR: {result: pass, evidence: "push via rtk proxy git; ls-remote SHA == HEAD; gh pr view 269 isDraft true; body has the W2d section with the table name and the on/off SQL"}
decisions:
  - "Switch = presence table inbox_enabled_restaurants (row = ON), read by readInboxSwitch's own query; inboxSwitch wrapper never throws, failure → OFF + one ids-only line [decide_yourself]"
  - "Webhook reads once per POST and threads { inboxOn } into routeMessage (default OFF); the gate, CONTACT handover, ingest (inbound, receipts, parking) all hang off that one value [decide_yourself]"
  - "Mirror reads per automated send (after the restaurant lookup); agent worker reads before each handover read/write; FlowForge before its handover read; staff API in inboxActor after the role check; page server-side; sidebar via the mandated unread 404 [decide_yourself]"
  - "Sidebar: client-side from the unread 404 rather than a server layout read (a layout read would make every dashboard route dynamic + an auth round trip per load for every tenant); cost: OFF tenants make one 404 XHR per full load (console 'Failed to load resource'), polling stops [decide_yourself]"
  - "run_inbox_prune: only the whatsapp_messages update is filtered by the switch; inbox bodies/conversations keep their retention for every restaurant (one switched off later still gets purged) [fixed: prune leaves OFF whatsapp_messages untouched]"
  - "AGENTS.md written by next dev during the walk was deleted, not committed (outside files_allowed)"
failed:
  - tried: "nav label lookup '收件匣' in the walk script"
    result: "the zh-HK nav key is '收件箱'; fixed in the scratch script before the run"
known_gaps:
  - "Migration 113 applied to the local w4 stack only, not DEV or prod"
  - "OFF restaurants still pay one PK read per webhook POST and per successful automated send (plus the existing phone-number lookup in the mirror)"
  - "A restaurant switched OFF after being ON keeps its inbox rows until normal retention; its open handovers stop gating the bot at once"
  - "No tenant session → /dashboard/inbox renders the client screen (API 401/403) instead of 404"
  - "The AC-UI walk script is a scratch file (scripts/ is outside files_allowed); the W2 seed + dev-app scripts were reused unchanged"
  - "handoffs.md / active/*.md index rows not written (outside files_allowed)"
invariants:
  - "No row in inbox_enabled_restaurants = OFF; a failed or missing switch read = OFF (never throws)"
  - "OFF: no writes to inbox_conversations, inbox_messages or inbox_status_parked; no handover gate; CONTACT = handleContact; whatsapp_messages left out of run_inbox_prune"
  - "routeMessage without options runs OFF; only route.ts passes { inboxOn } from its one read per POST"
  - "The switch is never added to RESTAURANT_COLUMNS or any shared restaurant select"
unverified:
  - "Migration 113 on DEV or prod (local w4 stack only)"
  - "Real Kapso/Meta traffic against an OFF or ON restaurant (fake provider only)"
review_focus:
  - "handlers.ts: routeMessage options and the CONTACT branch"
  - "inbox-http.ts: the switch check after the role check (404 for OFF, 403 for a role-less user)"
  - "dashboard/inbox/page.tsx: now a server component; without a tenant session it renders the screen instead of a 404"
  - "113_inbox_restaurant_switch.sql: the run_inbox_prune EXISTS filter covers only the whatsapp_messages update"
  - "use-inbox.ts useInboxNav: the item stays hidden until the first answer; a 404 stops polling"
scope_drift:
  - "handoffs.md and active/*.md index rows not written (outside files_allowed)"
next_step: "Review commit d6fded3c on draft PR #269, then have W3 run the switch-on SQL for the pilot restaurant after migration 113 is applied."
