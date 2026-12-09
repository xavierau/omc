---
id: artifacts/2026-12-04-eats365-p1-r11-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
item: EATS-001
state: done
brief: inline (EATS-001 P1 r11 brief-v1, main 2026-12-04, fix review S1, S2, S3, N1, N2)
base: 12ae582039142352ac8ffc2825c29ac48d55771e
head: 36e4a763 (code); this handoff follows in a docs commit on the same branch
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, note: "AC-1 command plus scripts/eats365-crm-setup-coupons.test.ts: 182 passed, 49 skipped (DB-gated); DB file on the local w4 stack 44/44; tsc under the heavy lock exit 0; eslint on touched files clean. Full suite not run"}
next: {owner: main, action: "re-review S1/S2 and their regressions on 12ae5820..head (review Next Steps 3)"}
blockers: []
refs: [reviews/2026-12-04-eats365-p1-r4-r10-review, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r10-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r11]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r11/ac1-red.log: before the change 7 cases fail: S2 x3 (phone-shaped identifier_type, name-shaped identifier_type, phone-shaped key), N2 x3 (CouponPosTermsWrite missing), N1 x1 (redeemed coupon reused). ac1-green.log: 9 files passed, 182 passed, 49 skipped. The route-level S1 wire tests (transactions.test.ts: p_reference_id sale:<ref>, p_target_id sale:<target>, two S1 cases) were red (8 failing) before transactions.ts changed; that run was not saved to a file"}
  AC-2: {result: pass, evidence: "ac2-db-red.log: the 3 new S1 DB cases against the base RPCs and base keying: close 'refund:r-9' then refund r-9 -> duplicate (no reversal); void o-1 then close 'void:o-1' -> duplicate (no earn); unprefixed sale key / target accepted. ac2-db-green.log: RUN_DB_TESTS=1 PGPORT=55622 under the supabase-whatsapp-crm lock, 44/44 (40 existing re-keyed + 3 S1 + 1 N2 CHECK). 0 eats001-* restaurants left"}
  AC-3: {result: pass, evidence: "ac3-tsc.log: heavy lock (waited for another repo's CI holder), npx tsc --noEmit exit=0"}
  AC-4: {result: pass, evidence: "ac4-member-query.log: own next dev on :3199 (APFS clone of the tree), own probe restaurant r11-probe with a fresh integration seeded by the setup script (this ran the new N1 lookup and N2 write schema for real), one POST /api/integrations/eats365/member/query -> HTTP 200 message_code 0, 9 coupons. ac4-app-log.log: the [eats365] line. Run after the re-apply. invariants.log: the owner's integration, member, its 29 coupons, 21 redemptions and 10 pos_transactions md5-identical before (04:46:14Z) and after (04:51:46Z). :3130 never called"}
  AC-5: {result: pass, evidence: "PR #259 body has a 'Review round 11' section; rtk proxy git ls-remote SHA equals HEAD after the push"}
decisions:
  - "S1 option (b) as ruled. Keys come from one pure module, src/domain/eats365/transaction-keys.ts (saleKey, reversalKey), used by transactions.ts and by the DB tests' helpers, so the tests use the same key mapping the app does. close: p_reference_id = sale:<reference_id>. void: key void:<ref>, target sale:<ref>. refund: key refund:<ref>, target sale:<target_reference_id>. So target_external_transaction_id now stores the sale key, and eats365_lock_order and eats365_apply_pending_reversals match it as is (no change to either)"
  - "RPC guards: eats365_close_transaction refuses a key that is NULL, lacks 'sale:', or is bare 'sale:' ('key must be sale:<reference>'); eats365_reverse_points refuses the same for p_target_id ('target must be sale:<reference>'), after its existing key check"
  - "Which migration: the two function bodies are edited in place in 104, where they are defined (104/105 are on neither DEV nor PROD, per the brief). The N2 CHECK coupons_pos_offer_list_or_discount_code (pos_offer_list IS NULL OR NULLIF(btrim(pos_discount_code), '') IS NULL) goes in 105, next to the column's other CHECKs. A blank code counts as none, matching coupon-offer.ts and the RPCs"
  - "S2: describeInvalidBody now takes the route schema's top-level keys (knownKeysOf: Object.keys of a ZodObject's shape; any other schema = none known). Unknown keys log as '(other)', and the list is sorted after masking so its order says nothing about the hidden name. identifier_type: absent -> '-', 'phone_number'/'member_id' -> itself, any other value (any type, any length) -> 'other'. Issue paths are unchanged: they come from the schema"
  - "Two r6 assertions changed with S2 by design (member-query.test.ts 'unknown keys and nested objects ...'): a 33-character identifier_type now logs 'other' (was '-'), and the unknown key 'name' now logs '(other)' (was 'name:string'). The test now also checks that 'name' and 'bad' never appear"
  - "N2 write path: CouponPosTermsWrite in src/application/eats365-crm/pos-terms.ts, a zod object {posDiscountCode, offers (PosOfferList), conditions (PosConditionList)} with a refine. The setup script's insertCoupon parses through it, so the lists keep their YAML check"
  - "N1: seedCoupons' lookup adds .eq('status', 'active'). Tested with a small in-memory fake that applies the lookup's eq/gt filters: a redeemed coupon I -> a new one is seeded; an active one is reused"
  - "S3: three dated bullets under the R8 amendment in threats/2026-12-03-eats365-crm-p1 (R1 note: sale: prefix and the RPC guards; R5 note: stored offer/condition lists, strict per-type schema on write and read, invalid dropped per coupon, not both with a POS code; R10 note: tokenless redeem atomic, one live redemption per member and coupon, no idempotent replay, retry answers 2001, open question for Eats365). No table row or other section rewritten"
local_reapply:
  - "Local w4 stack (port 55622), under resource-lock supabase-whatsapp-crm, one transaction at 04:46:24Z: CREATE OR REPLACE of public.eats365_close_transaction and public.eats365_reverse_points with the bodies from the new 104, then DROP CONSTRAINT IF EXISTS + ADD CONSTRAINT coupons_pos_offer_list_or_discount_code from 105. Nothing else. Exact SQL: tests/evidence/2026-12-04-eats365-p1-r11/r11-reapply.sql; output: reapply.log (service_role EXECUTE kept, anon/authenticated none, both bodies carry the guard)"
  - "0 coupons violated the new CHECK before it was added (checked)"
  - "schema_migrations is unchanged (104 and 105 were already recorded); the stack now matches the edited files"
  - "Rollback copy of the two previous function bodies: rollback-functions-before.sql (pg_get_functiondef). Undo: run it, then ALTER TABLE coupons DROP CONSTRAINT coupons_pos_offer_list_or_discount_code"
failed: []
invariants:
  - "Integration 5db591fd, member cf793669, its coupons, redemptions and pos_transactions: md5 identical before and after (invariants.log)"
  - "Owner's next dev on :3130 (pid 6476 still listening) and the tunnel never signalled. I stopped only my 3 pids whose cwd was the clone"
  - "Cleanup scoped to restaurant b8037450 (slug r11-probe) in one transaction: coupons 9, members 1, integration_settings 1, pos_integrations 1, tenant_campaign_settings 1, restaurants 1, nothing else (cleanup.log). The clone and the setup output that held the key are deleted"
  - "Existing local rows were not rewritten (escalate_if did not fire): the only eats365 pos_transactions are 7 sale+void pairs (5 on 5db591fd, 2 on d357a2d2), every reference a fresh UUID and every sale already voided in full, nothing pending. Under the new keys a re-sent close of one of those exact UUIDs would earn again; the test center mints new references per run, so this does not arise"
unverified:
  - "The Eats365 test center has not been re-run against the new keys. The owner's :3130 picks up the code by hot reload and the RPCs are already re-applied, so close/void/refund from the test center now write sale:<ref> rows"
  - "query-member.postgrest.db.test.ts not re-run (S1/N2 do not touch its path; its fixtures never set both a code and an offer list)"
  - "Full vitest suite not run (brief asks for touched files + tsc)"
scope_drift: []
in_flight: []
review_focus:
  - "supabase/migrations/104_eats365_crm.sql: the two added guards in eats365_close_transaction and eats365_reverse_points"
  - "src/application/eats365-crm/transactions.ts + src/domain/eats365/transaction-keys.ts: every key and target"
  - "src/application/eats365-crm/invalid-shape.ts: knownKeysOf on the seven route schemas (all z.object)"
fyi:
  - "Pending reversals and target lookups now store/compare sale:<ref>. Reporting that reads pos_transactions.external_transaction_id for Eats365 sales will see the prefix"
  - "Review N3, N4, N5 were not in this brief and are untouched"
next_step: "Main: re-review S1/S2 and their regressions on 12ae5820..head. Owner: nothing to run; :3130 already serves the new code and the local stack has the new RPCs"
---
