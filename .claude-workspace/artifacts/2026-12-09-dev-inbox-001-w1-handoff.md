---
id: artifacts/2026-12-09-dev-inbox-001-w1-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-09
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W1
state: done
brief: inline (brief-v1 INBOX-001-W1, main 2026-12-09)
base: 7fc8a240
head: 47a8738807d09b0a28a4ad97f132f3e4d6a7c5f7  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: 73 unit + 27 DB tests; handlers.test.ts (客服 now hands over; CONTACT synonym test uses 聯絡我們) and book-routing.test.ts (mocks the new gate as may-reply)"
gate: {result: "tsc pass, vitest pass (851 files / 10073 tests), lint red: pre-existing only", log: artifacts/evidence/2026-12-09-inbox-001-w1/}
next: {owner: main, action: "review PR #269 (7fc8a240..head); then W2 on the same branch"}
blockers: []
refs: [specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox, plans/2026-12-09-inbox-001-operator-inbox, artifacts/2026-12-09-inbox-001-w1-impl, kanban:INBOX-001]
---
ac:
  AC-R2: {result: pass, evidence: "inbox-store.postgrest.db.test.ts 'AC-R2 isolation' (anon 0 rows/error + rpc refused, authenticated permission denied, foreign-restaurant insert → FK error, staff send to a foreign conversation → null, same phone at two restaurants → two conversations)"}
  AC-R3: {result: pass, evidence: "inbox-keyring.test.ts (round trip, tamper, previous key); inbox-store 'AC-R3' (sentinel absent from row_to_json, opens with the key); inbox-webhook 'AC-R3 no key' (200, null body, bot reply sent)"}
  AC-R4: {result: pass, evidence: "inbox-webhook 'AC-R4 ingest': one Meta POST 2 inbound + 1 status → 2 rows + status read, repeat adds 0; two parallel first POSTs → 1 conversation; future timestamp ≤ now(); contact name from profile; button/list/location rows"}
  AC-R5: {result: pass, evidence: "delivery-status.test.ts forward-only rule; inbox-store 'AC-R5' read→delivered stays read, failed stores '131047 …' ≤200 via a real status payload, foreign restaurant's status changes nothing"}
  AC-R6: {result: pass, evidence: "red: evidence/…/ac-r6-red-gate-disabled.log (10 failed with the gate line removed); green: db-suites-green.log — free text, JOIN, CLAIM, button tap, Flow reply, confirm code, image, keyword → 0 sends, stored, unread 1; STOP → consent opted_out + member unsubscribed, 0 sends; resolve → normal reply; handoff_to_staff (agentWorkerDeps wiring), keyword and staff send each set handover"}
  AC-R9: {result: pass, evidence: "inbox-mirror.test.ts (records on success, result unchanged when the recorder rejects/throws, not delayed); inbox-webhook 'AC-R9' HELP reply + fallback menu + campaign template → automated out rows"}
  AC-R10: {result: pass, evidence: "inbox-webhook 'AC-R10': webhook logger + console captured over inbound ingest, automated send and a v2 status echoing the text: no sentinel, no phone digits"}
  AC-R12: {result: pass, evidence: "inbox-store 'AC-R12' backdated rows in BEGIN…ROLLBACK; cron-route test 401 for missing/wrong/unset secret"}
  AC-R16: {result: pass, evidence: "src/test-utils/fake-whatsapp-provider.ts throws unless the base ports are the fakes; inbox-mirror.test.ts proves the guard throws for a non-fake"}
  AC-GATE: {result: fail, evidence: "tsc exit 0 (gate-tsc.log), vitest exit 0 (gate-vitest.log), lint exit 1 (gate-lint.log): 171 errors/39 warnings, all in 111 files byte-identical to 7fc8a240 under an unchanged eslint.config.mjs/package*.json except one warning of mine (fixed after the gate, re-linted clean); base-content lint of those 111 files at 7fc8a240 (git show | eslint --stdin at the same path): 171 errors / 38 warnings, identical to the branch minus my warning (gate-lint-base-7fc8a240.log)"}
  AC-PR: {result: pass, evidence: "draft PR #269 into develop; ls-remote SHA == HEAD checked after the last push"}
decisions:
  - "客服 is now a handover keyword, no longer a CONTACT alias — the brief's keyword list is fixed [brief fixed: handover triggers]"
  - "handoff_to_staff keeps its agent_silences write; resolve_inbox_conversation deletes that row — removing it would change the worker's latest-wins/fallback behaviour [decide_yourself]"
  - "Decorator maps phone_number_id → restaurant by restaurants.kapso_phone_number_id (10-min cache); 0 or ≥2 matches → not recorded [decide_yourself]"
  - "Keyword match lives in src/domain/inbox/handover.ts (whole trimmed message, case-insensitive), called by the gate [decide_yourself]"
  - "Ingest runs in route.ts for every message/status of the POST before classifyWebhookKind; existing whatsapp_messages status handling unchanged"
  - "CTA/Flow mirrors record the button label, not the URL (tokens stay out); plain text replies are mirrored as sent, links included"
  - "Repository errors carry 'inbox.<op> failed: <pg code>' only — PostgREST details can echo the row"
  - "Migration 109 applied to the shared local stack (:55622) with psql -1 and NOT recorded in schema_migrations (the eats365 tree owns that stack)"
failed:
  - tried: "AC-R5 test feeding an over-long error straight into applyStatuses"
    why: "bypasses formatStatusError; the CHECK constraint (≤200) rejected it — the real path always formats"
    evidence: "first run of inbox-store.postgrest.db.test.ts (23514)"
    replaced_by: "the test sends a real status payload through ingest"
invariants:
  - "Every inbox query/function is scoped by restaurant_id in SQL; a message's restaurant equals its conversation's (composite FK)"
  - "Nothing below the gate in routeMessage runs while handover is set; scheduled sends never pass the gate"
  - "Automated sends are recorded only via the decorator; staff sends must use getBase*Provider + recordInboxStaffSend"
  - "No plaintext body is ever stored; no body, name or phone in logs or errors"
unverified:
  - "Kapso v2 shape of interactive button/list replies is assumed to follow Meta's interactive.button_reply.title (no real capture) — main/W2"
  - "Worker race: an AI reply already queued before a staff handover can still go out once (the worker does not read inbox handover) — main"
  - "Pre-existing: parseKapsoWebhook logs contactName in webhook logs (not added here, not fixed) — main"
  - "Forge Scheduled Job for /api/cron/inbox-prune and the INBOX_ENCRYPTION_KEY on the box — W3"
review_focus:
  - "supabase/migrations/109_inbox.sql: record_inbox_inbound (upsert/dedupe/reopen), set/resolve handover, run_inbox_prune"
  - "src/app/api/webhooks/whatsapp/handlers.ts:55 gate placement; handover-gate.ts; member-handlers.ts recordUnsubscribe split"
  - "src/infrastructure/whatsapp/inbox-mirror.ts + provider-factory.ts (detached recording, base ports)"
  - "src/app/api/webhooks/whatsapp/route.ts:54 ingest before classify"
scope_drift: []
in_flight: []
next_step: "Review PR #269; W2 then builds the inbox API and /dashboard/inbox on the same branch."
---

Notes:
- Inputs (spec, threat model, plan) are untracked files in the main checkout, not on this branch; cited by id.
- Local stack: `whatsapp-crm-w4` (eats365 tree), every lock taken with `--keep`. Scratch DB `scratch_inbox109` (migrations 001..108 + 109 assertions) dropped after use.
- DB tests use `+999…` phones (unassigned country code); unit tests use the repo's standard fixture number.
- After the gate run: removed one unused eslint-disable comment (inbox-phone.ts) and swapped a test fixture number; touched files re-linted clean and the inbox unit tests re-run (62 pass).
