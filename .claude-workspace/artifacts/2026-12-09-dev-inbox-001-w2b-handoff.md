---
id: artifacts/2026-12-09-dev-inbox-001-w2b-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-09
status: active
supersedes: null
superseded_by: null
item: INBOX-001-W2b
state: done
brief: inline (brief-v1 INBOX-001-W2b, main 2026-12-09)
base: 13e471a7
head: 09b30a97  # code commit; the records commit on top is verified in the returned handoff block
branch: feature/inbox-001-operator-inbox
pr: https://github.com/xavierau/omc/pull/269 (draft, base develop)
pushed: true
stage: poc
suite_changed: "new: contact-us-handover.test.ts (16), contact-us-handler.test.ts (7), 8 DB tests in inbox-webhook.postgrest.db.test.ts; changed: W1 DB keyword test now expects the one ack (O4), handoff_to_staff/staff-send test asserts no ack, inbox-application.test.ts gate deps object, handlers.test.ts CONTACT tests pin AI on"
gate: {result: "tsc 0, vitest 858 files / 10179 passed, build 0, eslint on 100 files changed vs 7fc8a240: 0 errors, 1 pre-existing warning", log: artifacts/evidence/2026-12-09-inbox-001-w2b/}
next: {owner: main, action: "review W2b commit 09b30a97 on draft PR #269 (mig 111 transition, shadow = AI on); decide the contact_us banner label"}
blockers: []
refs: [specs/2026-12-09-inbox-001-operator-inbox, artifacts/2026-12-09-inbox-001-w2b-impl, artifacts/2026-12-09-dev-inbox-001-w2-handoff, kanban:INBOX-001]
---
ac:
  AC-10b-OFF: {result: pass, red_first: "ac-10b-db-red-at-base.log (base 13e471a7: 7 failed); ac-10b-unit-red.log", evidence: "ac-10b-db-green.log: AI-off restaurant, typed CONTACT → handoff_reason contact_us, sends [sendText], text = zh-HK ack, decrypted automated out row = zh-HK ack; tapped list_reply CONTACT from an en member → [sendText], EN ack, thread row EN ack; 0 sendCtaUrlButton/sendInteractiveFlow"}
  AC-10b-ON: {result: pass, evidence: "ac-10b-db-green.log: AI-on (mode auto) restaurant, typed CONTACT + tap → [sendCtaUrlButton, sendCtaUrlButton] (handleContact redirect), handover none; contact-us-handler.test.ts shadow and auto → handleContact, no handover write"}
  AC-10b-ONCE: {result: pass, evidence: "ac-10b-db-green.log: two concurrent taps → 1 ack, then tap + CONTACT while handed over → 0 more sends; SQL race (first start held open 1 s, second call) → ['t','f']; tap + keyword at once → 1 ack; keyword at AI-on restaurant → 1 ack (reason keyword), 人工 + tap after → 0; handoff_to_staff → 0 sends; staff send → 0 sends"}
  AC-10b-FAIL: {result: pass, evidence: "ac-10b-db-green.log: EXECUTE on start_inbox_handover revoked for the call → [sendCtaUrlButton] (handleContact), no ack, handover none, one log {level error, event inbox.handover_set_failed, data {restaurantId, reason contact_us, error 'inbox.handover_start failed: 42501'}}, no phone digits in any log"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log exit 0 (empty); gate-vitest.log 858 passed / 40 skipped files, 10179 tests; gate-build.log exit 0; gate-lint.log 0 errors, 1 pre-existing warning (sidebar.tsx window.location, also in W2)"}
  AC-PR: {result: pass, evidence: "ls-remote SHA == HEAD after the records push (ade6beed, then this file's fix commit); PR #269 isDraft true, body has the W2b summary and test plan"}
decisions:
  - "AI off = agent_config.mode 'off', the check admitInboundForAgent uses before queueing the agent; shadow counts as AI on (the webhook queues the agent in shadow) [brief fixed: same check]"
  - "Unreadable agent setting → today's handleContact, not a handover (getAgentConfig would read an error as off) [fixed: fall back to today]"
  - "The decision lives in application/inbox/contact-us-handover.ts, called from the CONTACT route only; route resolver untouched [decide_yourself]"
  - "Ack copy in system-replies.ts (key handoverAck), where command replies live [decide_yourself]"
  - "New SQL function start_inbox_handover (migration 111) instead of changing set_inbox_handover; handoff_to_staff keeps the old function so it can never send the ack [fixed: SQL change in 111]"
  - "Spec copy: the tree's spec already equals the main checkout's (identical, committed in de2b898f); nothing to copy or commit"
failed:
  - tried: "first bash to stash the impl files for the red run, from zsh with unquoted multi-path variables"
    why: "zsh does not word-split; tar/checkout did nothing (status unchanged, verified)"
    evidence: "transcript only"
    replaced_by: "the same steps under bash -c; impl restored from a tar in the scratchpad and the suite re-run green"
invariants:
  - "Only the call that moves a conversation from not handed over to handed over (start_inbox_handover returns true) sends the ack"
  - "handoff_to_staff and staff sends never go through start_inbox_handover"
  - "Contact-us never leaves the diner without a reply: AI on, unreadable setting or a failed write all run handleContact"
  - "Logs carry ids, reason and pg code only"
unverified:
  - "Real Kapso/Meta send of the ack (fake provider only, by brief)"
  - "Migration 111 on DEV/prod (applied to the shared local stack with psql -1 only, not recorded in schema_migrations, as 109/110)"
  - "Ack send failure leaves the diner handed over with no message (logged inbox.handover_ack_failed); not retried"
review_focus:
  - "supabase/migrations/111_inbox_contact_us_handover.sql: ON CONFLICT … WHERE handoff_at IS NULL transition, replaced CHECK"
  - "src/application/inbox/contact-us-handover.ts + src/app/api/webhooks/whatsapp/contact-us-handler.ts: shadow = on, read failure = today"
  - "src/application/inbox/handover-gate.ts: keyword now acks once"
scope_drift:
  - "src/test-utils/fake-whatsapp-provider.ts gained a texts list (sendText bodies) so tests can assert the ack copy; sends unchanged"
next_step: "Review 09b30a97; add contact_us to HANDOFF_REASONS in src/components/dashboard/inbox/inbox-thread.tsx (outside this brief) if the banner should name it."
fyi:
  - "Banner: contact_us shows as the generic 'handed over' label; mapping it needs inbox-thread.tsx + one i18n key per language"
  - "The contact-us row in the fallback menu only appears when a redirect number is configured (unchanged); typed CONTACT always routes"
---

Notes:
- Local stack `whatsapp-crm-w4` (:55622); every lock taken with `--keep`. Migration 111 validated in a rolled-back transaction first, then applied with `psql -1`.
- DB tests create two extra restaurants (AI off / AI on, own phone-number ids, redirect `+99900000099`) and delete only those in `afterAll`. Phones are `+999…`.
