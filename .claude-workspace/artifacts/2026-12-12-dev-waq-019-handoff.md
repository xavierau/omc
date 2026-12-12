---
id: artifacts/2026-12-12-dev-waq-019-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-12
status: active
item: WAQ-019
state: blocked
brief: inline (WAQ-019 brief-v1, 2026-12-12)
base: d3cad276
head: 6d93b8f5
branch: fix/waq-019-unsubscribed-pos-and-import-optout
pushed: true
stage: poc
suite_changed: true
gate: {result: pass, at: 2026-12-12T16:07Z}
next: {owner: main, action: "owner rulings on the two blockers; review PR (migration 117 vs 105, trigger early return, import fail-closed order); release with migration 117"}
blockers:
  - "escalate_if (status gate ambiguous): staff inbox template send (inbox-staff-repository.ts:131 → staff-send-rules.ts:68 consentStateFrom) refuses EVERY template, UTILITY included, for an unsubscribed member or any category's latest opted_out row. Loyalty/service or marketing? Not changed."
  - "escalate_if (fixed item looks wrong): 'block the import source value(s)': the import source is free text from the wizard, so no fixed value exists. Implemented as import_batch_id IS NOT NULL (only the import sets it; START/JOIN leave it NULL). Confirm."
refs: [artifacts/2026-12-12-waq-019-impl, tests/evidence/2026-12-12-waq-019, investigations/2026-12-12-member-lifecycle-tracking, kanban:WAQ-019, github:291, github:292]
---
ac:
  AC-1: {result: pass, evidence: "ac1-eats-red.log → ac1-eats-green.log (87 passed); ac1-marketing.log + ac1-marketing-db.log (unsubscribed still excluded)"}
  AC-2: {result: pass, evidence: "ac2.sql + ac2-transcript.log on slot DB 001..116 + 117, rolled back: redeem redeemed, import insert raises consent_opted_out_absorbing, START insert ok"}
  AC-3: {result: pass, evidence: "ac3-import-red.log → ac3-import-green.log (94 passed); ac3-db-red.log → ac3-db-green.log (73 passed)"}
  AC-4: {result: pass, evidence: "01..08 in tests/evidence/2026-12-12-waq-019: zh 1440/390 + en 1440 preview with the opted-out line and count, commit result bucket, DB unchanged for the STOP member, repeat import writes nothing"}
  AC-5: {result: pass, evidence: "ac5-vitest-tail.log 875 files / 10654 tests passed (no flaky webhook failures); tsc exit 0 after the fixture fix (ac5-tsc.log, ac5-fixture-rerun.log); lint.log exit 0"}
  AC-6: {result: pass, evidence: "impl § Status gate sweep; debugging_journals/2026-12-12-unsubscribed-pos-and-import-optout.md; kanban WAQ-019"}
  AC-7: {result: fail, evidence: "pushed (ls-remote = HEAD), PR #299 into develop opened with the required title/body; CI not green because the repo has no CI workflows (gh pr checks 299: no checks reported)"}
decisions:
  - "guard key import_batch_id IS NOT NULL instead of a source string [escalated: blocker 2]"
  - "opted-out phones resolved by a STABLE service_role RPC returning TEXT[] (no row cap, no URL overflow) [decide_yourself: query shape]"
  - "commit fails closed on a lookup error; preview degrades to no line [decide_yourself]"
  - "F7 DB test (unsubscribed → not_found) replaced by unsubscribed → redeemed [fixed: loyalty for unsubscribed]"
  - "zero-write QA test allows one read-only RPC by name, pinned STABLE by a contract test [decide_yourself]"
failed: []
invariants:
  - "marketing audiences (067/079/086, execute-campaign, decide-welcome) still exclude members.status = 'unsubscribed'"
  - "START/JOIN consent inserts carry import_batch_id NULL and are never blocked by consent_partner_guard"
unverified:
  - "ui-layout-audit script not run on the wizard (one text line added to two existing lists; 390 shot shows no overflow)"
  - "no CI exists on the repo, so PR #299 has no remote check run"
review_focus:
  - "supabase/migrations/117_unsubscribed_pos_and_import_opt_out.sql vs 105: only the member check changes in eats365_redeem_coupon"
  - "consent_partner_guard early return: source <> 'partner_api' AND import_batch_id IS NULL"
  - "src/application/import-contacts-batch.ts: opted-out lookup runs before insertImportBatch and fails closed"
scope_drift:
  - "preview-contacts-batch-zero-write.test.ts (QA test) now allows one read-only RPC by name, pinned STABLE by a contract test"
  - "EATS-001 F7 DB test (unsubscribed → not_found) replaced by unsubscribed → redeemed"
  - "cleanup removed the slot-0 throwaway container wt0-inbox-slot-pg (WT_SLOT unset); rebuilt at migration 116 on :55002, peer test data lost"
next_step: "Get the owner's rulings on the inbox utility gate and the import guard key, then review PR #299."

## r1 review fix (code-review #299 finding 1, brief WAQ-019 review fix r1)
r1_ac:
  AC-1: {result: partial, evidence: "r1-ac1-red.log (base: 5 failed / 6 passed) → r1-ac1-green.log (11 passed). '+852 9111 0001', '(852)91110001', '85291110001' and the valid dotted '+852.9123.4567' are blocked in preview and commit, no consent row, opted-out bucket. '+852.9111.0001' is NOT in the opted-out bucket: libphonenumber rates 9111 xxxx invalid for HK, so resolveLegacyMemberE164 throws and the row is rejected invalid_phone (no member, no consent). New dotted phone '+852.9123.4568' imports with consent stored as '+85291234568'."}
  AC-2: {result: pass, evidence: "r1-ac2-vitest.log 876 files / 10665 tests passed, no flaky failures; r1-ac2-tsc.log exit 0 (2026-12-12T16:07Z)"}
  AC-3: {result: pass, evidence: "fix commit 6d93b8f5 + records commit pushed to origin/fix/waq-019-unsubscribed-pos-and-import-optout; ls-remote SHA == HEAD; PR #299 updated"}
r1_decisions:
  - "shared key importContactPhoneKey (new file) replaces both preflight tryNormalize copies; resolve-legacy-member-e164.ts was already the single normaliser, no register-* change [decide_yourself]"
  - "AC-1's '+852.9111.0001' asserted as invalid_phone, not opted out; the dotted opted-out case is proven with '+852.9123.4567' [deviation, flagged]"
r1_scope_drift:
  - "dotted + clean copies of one number in one file now give duplicate_phone_in_batch; resolver-unresolvable phones are rejected at preflight/preview instead of fan-out"
