---
id: artifacts/2026-12-09-dev-inbox-001-w2-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-09
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W2
state: done
brief: inline (brief-v1 INBOX-001-W2, main 2026-12-09)
base: 20b7b803
head: 72b90070e788ee76db07c9f048d1c9fde5bbad82  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: inbox-routes (47), inbox-staff DB (5), inbox-ui (21), staff-send-rules (7), agent-inbox-handover-race (6), dev-fake-provider (2); agent-fakes.ts harness gains inboxHandoverActive (default false)"
gate: {result: "tsc pass, vitest pass (856 files / 10156 tests), build pass, eslint on 93 changed files: 0 errors, 1 pre-existing warning (sidebar logout window.location)", log: artifacts/evidence/2026-12-09-inbox-001-w2/}
next: {owner: main, action: "review PR #269 W2 commit 72b90070 (security + /code-review on the auth/send paths), then owner walk; migration 110 not applied to DEV/prod"}
blockers: []
refs: [specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox, plans/2026-12-09-inbox-001-operator-inbox, artifacts/2026-12-09-inbox-001-w2-impl, artifacts/2026-12-09-dev-inbox-001-w1-handoff, kanban:INBOX-001]
---
ac:
  AC-R1: {result: pass, evidence: "inbox-routes.test.ts AC-R1 (anonymous 401 on all 10 routes; no-tenant/unknown role 403; B with A's ids → 404 on every route, no write/send/audit; non-UUID 404; 415 for 3 content types on 6 POSTs; no-store; unread/list scoped); inbox-staff.postgrest.db.test.ts AC-R1 on real SQL (A's rows md5-identical after B's 6 calls); browser walk: B's conversation never listed, ?c=<B id> → not found"}
  AC-R7: {result: pass, evidence: "inbox-routes AC-R7: empty/blank/4097 → 422, 4096 emoji ok, schema 422 invalid_body, foreign/unknown/non-UUID template → 404, pending/rejected/paused/draft → 422 template_not_approved, variable count/empty/newline/tab/5 spaces → 422, unsupported → 422, 4 spaces ok"}
  AC-R8: {result: pass, evidence: "inbox-ui.test.tsx AC-R8: HTML in diner text, staff name and contact name renders escaped, no <a>; source scan: no dangerouslySetInnerHTML/linkify in components/dashboard/inbox"}
  AC-R10: {result: pass, evidence: "inbox-staff DB AC-R10: sentinel absent from whatsapp_messages (content_preview '[staff message]'), inbox row JSON, audit details, console; no phone digits in logs (db-suite-green.log); walk: preview '[staff message]' and 'order_ready'"}
  AC-R11: {result: pass, evidence: "inbox-routes AC-R11: exactly one row each for send_text, send_template, send_failed, retry, resolve, reopen, ids only; audit failure logged not thrown; DB: one inbox.send_text / inbox.retry / resolve+reopen row; walk audit counts per action"}
  AC-R13: {result: pass, evidence: "inbox-staff DB AC-R13: 1,000 conversations × 20 messages, 40 list calls through the route p95 8 ms (p50 6, max 10); page 2 disjoint; thread 50/50/20 with olderCursor null at the end (db-suite-green.log)"}
  AC-R14: {result: pass, red_first: "ac-r14-red-mitigations-disabled.log (window check, rate limit, claim and 131047 mapping removed → 4 failed)", evidence: "inbox-routes AC-R14: closed window 422 no call; 131047 → 422 window_closed with the failed message; 31st send 429 (real limiter); composition root 30/min/user; concurrent retries → [200, 409], 1 provider call; DB: 3 concurrent retries on the SQL claim → 1 send, sent, 1 audit; walk: two-tab retry → 1 resend"}
  AC-R15: {result: pass, evidence: "inbox-routes AC-R15: opted_out → 422; unsubscribed member → opted_out; MARKETING without/pending → 422 marketing_consent_required; opted_in → 200; UTILITY with no row → 200; later opt-in wins"}
  AC-RACE: {result: pass, red_first: "ac-race-red.log (4 of 6 failed before the fix)", evidence: "agent-inbox-handover-race.test.ts: handover set during the model call → nothing sent (no reply, no fallback); set before deliver → skipped inbox_handover; own handoff_to_staff still sends its handoff; read error → bot replies (O4)"}
  AC-KAPSO-SHAPE: {result: pass, evidence: "docs.kapso.ai/docs/platform/webhooks/message-events (interactive.button_reply/list_reply {id,title}); webhook-parser.ts:148-151; fixture kapso-v2-received.json (Meta fields + conversation.contact_name): matches W1, no change"}
  AC-UI: {result: pass, evidence: "walk-zh-HK/ and walk-en/: 28/28 checks each (badge = DB unread, isolation, empty/long/Chinese names, emoji, exact typed reply, double click 1, reload mid-send 1, two-tab retry 1, draft kept + 131026 inline, template on closed window, resolve/reopen); screenshots list, thread-awaiting-staff, thread-window-closed-template, thread-send-failed, composer-send-failed, thread-resolved at 1440/1024/390 (+ window-closing 1440/390); layout audit 0 blocking; inbox-unavailable-{1440,390}.png (no rows, no badge); inbox-ui.test.tsx 21 tests incl. en/zh-HK key existence; Impeccable source detector 0 findings (detector-src.json)"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log exit 0; gate-vitest.log 856 files / 10156 passed; gate-build.log exit 0 (all inbox routes built); eslint on the 93 files changed vs 7fc8a240: 0 errors, 1 pre-existing warning"}
  AC-PR: {result: pass, evidence: "pushed to feature/inbox-001-operator-inbox, ls-remote SHA == HEAD, PR #269 still draft, body updated (summary, test plan, screenshot paths)"}
decisions:
  - "Audit reuses admin_audit_logs (012), resource_type 'inbox_conversation', ids only; no audit migration [brief fixed: reuse an existing table]"
  - "Migration 110 adds list/unread/claim/finish functions + one partial index; 109 untouched [brief fixed: migration 110]"
  - "Retry = failed staff text only; failed templates resend from the panel (422 retry_text_only) [decide_yourself]"
  - "Opted out = latest row of any consent category opted_out, or member unsubscribed [decide_yourself]"
  - "Templates needing media header, header/URL variable or COPY_CODE are listed, not sendable in slice 1 [decide_yourself]"
  - "Provider failure 502 send_failed, 131047 422 window_closed, resolved 409; the failed message is stored and returned [decide_yourself]"
  - "Rate limit uses the in-process limiter (per Next process; prod runs one) [decide_yourself]"
  - "Member link opens the existing MemberDetailPanel in place (members page has no deep link and is outside files_allowed) [decide_yourself]"
  - "WHATSAPP_PROVIDER=fake (dev/test only, refused in production) for the browser walk; Kapso base URL is hard-coded so no local fake server was possible [decide_yourself]"
  - "Ctrl/⌘+Enter sends, Enter is a newline (IME safety) [decide_yourself]"
failed:
  - "First zh-HK walk run: 2 of 28 checks failed on walk-script bugs (emoji text also in the list preview; pending-template check ran before the list loaded); fixed the script, re-seeded, re-run 28/28"
  - "Seed script first run under node type-stripping failed (parameter properties); switched to npx tsx with extensionless imports"
invariants:
  - "Every inbox read and write filters restaurant_id in SQL; a foreign or unknown id is 404 and writes nothing"
  - "Staff message text never leaves inbox_messages ciphertext: whatsapp_messages.content_preview is '[staff message]' or the template name; audit rows carry ids only"
  - "A retry makes at most one provider call (claim_inbox_retry); the agent worker sends nothing once handover is set"
  - "WHATSAPP_PROVIDER=fake is refused unless NODE_ENV is development or test"
unverified:
  - "Migration 110 on DEV/prod (applied only to the shared local stack, not recorded in schema_migrations)"
  - "Route-level Impeccable detector (authenticated routes redirect to /login); layout audit used instead"
  - "Behaviour with more than one Next process (the 30/min limiter is in-process)"
  - "Real Kapso/Meta send of a staff text or template (fake provider only, by brief)"
review_focus:
  - "src/app/api/dashboard/inbox/inbox-http.ts (role gate, 415, zod, error mapping) and every route's requireUuid"
  - "supabase/migrations/110_inbox_staff_read.sql claim/finish retry and list view filters"
  - "src/application/inbox/send-staff-message.ts check order (window, consent, rate limit before the provider call)"
  - "src/application/agent/process-agent-reply.ts handedOver() placement and the silencedByThisRun exception"
  - "src/infrastructure/whatsapp/provider-factory.ts fake-provider production refusal"
scope_drift:
  - "provider-factory.ts gained WHATSAPP_PROVIDER=fake (dev/test only) for the browser walk; within files_allowed, not named in the brief"
  - "Removed the untracked AGENTS.md that next dev generated during the walk (it is re-created by next dev)"
next_step: "Review commit 72b90070 on draft PR 269 with /code-review and a security pass on the auth and send paths, then run the owner walk."
fyi:
  - "Not done: route-level Impeccable detector (authenticated routes redirect to /login); layout audit used instead"
  - "Migration 110 applied only to the shared local stack (psql, not recorded in schema_migrations, as W1); DEV/prod untouched"
  - "No INBOX-001 card in .claude/kanban.json in this tree; left to main"
  - "Pre-existing: src/infrastructure/kapso/client.ts logs message text when KAPSO_API_KEY/phoneNumberId is missing"
  - "Untracked AGENTS.md (Next.js tooling output) left uncommitted"
