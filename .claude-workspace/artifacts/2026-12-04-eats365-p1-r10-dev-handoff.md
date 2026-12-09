---
id: artifacts/2026-12-04-eats365-p1-r10-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
item: EATS-001
state: done
brief: inline (EATS-001 P1 r10 brief-v1, main 2026-12-04, coupons carry a stored POS offer and condition list, returned as-is)
base: 8f7e7c32
head: d842f700 (code); this handoff follows in a docs commit on the same branch
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, note: "brief's AC-1 vitest command (plus the new script test) green: 2022 passed, 45 skipped; both DB files on the local w4 stack green (45 passed); tsc under the heavy lock exit 0; eslint on touched files clean. Full suite not run"}
next: {owner: main, action: "re-review 8f7e7c32..head; owner runs --reset-coupons on the test integration, then re-runs the test center"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r8-dev-handoff, artifacts/2026-12-04-eats365-p1-r9-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r10]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r10/ac1-red.log: before the change 7 cases fail (4 domain: stored offers replace derived, conditions returned, conditions-only, free-item hasEats365Offer; 3 route: stored lists verbatim + plain coupon unchanged, invalid stored JSON dropped with code 0 and a coupon-id log line, R5 coupon key allow-list) and pos-terms.test.ts fails to load (no module). ac1-db-red.log: the 3 new r10 DB cases fail before 105 is applied. ac1-green.log: the brief's command plus scripts/eats365-crm-setup-coupons.test.ts, 2022 passed, 45 skipped. ac1-db.log: RUN_DB_TESTS=1 PGPORT=55622 with the local env, eats365-crm.db.test.ts and query-member.postgrest.db.test.ts, 45 passed (incl. r10: offer-only coupon listed with both lists as stored and redeemed once; empty list -> unsupported; non-array refused by the CHECKs; the lists come back through real PostgREST)"}
  AC-2: {result: pass, evidence: "ac2-tsc.log: heavy lock, npx tsc --noEmit exit 0"}
  AC-3: {result: pass, evidence: "own app on :3199 (APFS clone of the tree), own restaurant r10-probe, own fake member. ac3-setup.log: --create prints nine coupons. ac3-query.log: member/query by phone -> 0 with 9 coupons, each offer_list/condition_list equal to the brief's definition (script compare: True), all has_end_time true, IX discount_code ref_id. ac3-redeem.log: II and VIII -> 0 + reference_id, again with a new token -> 2001; query then lists 7. ac3-reset.log: --reset-coupons prints nine new ids, retired 7, no Key line; member/query lists exactly the nine new ids with the right lists; old redeemed II -> 2001, old unused V -> 2005 'no longer active', new VIII -> 0. ac3-app-log.log: the app's [eats365] lines"}
  AC-4: {result: pass, evidence: "PR #259 body has a 'Review round 10' section; rtk proxy git ls-remote SHA equals HEAD after the push"}
decisions:
  - "New migration 105_eats365_coupon_pos_terms.sql, not an edit of 104: the w4 stack (and any other) already recorded 104, so a 104 edit would never be applied by the CLI. 105 adds nullable jsonb pos_offer_list / pos_condition_list with CHECK jsonb_typeof = 'array', and re-creates eats365_redeem_coupon and eats365_member_coupons with one extra clause each: a non-empty stored offer list counts as an offer (otherwise VIII, a free item with no discount of its own, is 'unsupported' and never listed). The bodies are 104's otherwise (copied by script, then the one clause replaced). Applied with `supabase migration up --db-url ...55622...?sslmode=disable` under the supabase-whatsapp-crm lock; schema_migrations now lists 105"
  - "Domain types (Eats365Offer 1-6, Eats365Condition 1-4, StoredPosTerms) in src/domain/eats365/pos-terms.ts, zod-free. The zod schemas live in src/application/eats365-crm/pos-terms.ts (domain has no zod anywhere) with `satisfies z.ZodType<...>` so the two cannot drift. Strict objects per type: only the YAML's fields for that offer_type / condition_type, so a stored value cannot carry extra data into the response (R5)"
  - "Shapes from the YAML (/member/query coupon_list item): percentage (0,100]; amount (0, MAX_FINAL_PRICE]; quantity / party sizes int >= 1; product_code_list 1-100 strings of 1-64 chars; offers 1-10 (an empty stored offer list is invalid, nothing to apply); conditions 0-10. Offer 6 (amount on one item): discount_amount required, product_code_list optional (the YAML names 3, 4 and 5 for product lists). Condition 4: min_party_size, optional has_max_party_size / max_party_size. The YAML did not contradict any of the nine definitions, so escalate_if did not arise"
  - "Read path: the repository returns { coupon, posTerms (raw) }; query-member validates each value with parseStoredPosTerms. Invalid offers -> fall back to the derived offer (a coupon with nothing else to apply drops out of coupon_list); invalid conditions -> []. One log line per bad value: status=stored_invalid coupon=<id> column=<name>. The shared Coupon entity and coupon-mapper are untouched"
  - "A stored offer list wins over the derived one; is_referring_store_defined_discount and discount_code still come only from pos_discount_code (IX has no stored lists)"
  - "Setup script: TEST_COUPONS holds the nine rows; I-VIII store their offer list (I-IV also keep discount_type/value as before; V-VIII have none, the title says what they are), II, IV, VI their condition list. I-IV and IX keep their pre-r10 titles so --reset-coupons retires the owner's old unused ones. Each list is parsed with the zod schema before the insert. A default run reuses an active unexpired coupon only when its stored lists deep-equal the definition, so a pre-r10 II/IV is never reused"
failed:
  - "My first two AC-3 redeem attempts were shell-quoting errors on my side (zsh did not split a loop variable; then broken JSON quoting): every call answered 2005 Invalid request / logged not_json, nothing written. Redone with a Python driver; noted at the top of ac3-redeem.log"
invariants:
  - "Integration 5db591fd, member cf793669, its 20 coupons and 12 redemptions: md5 identical before (04:23:40Z) and after cleanup (04:26:13Z) (invariants.log). I never called :3130"
  - "Owner's next dev on :3130 (pid 6476) and cloudflared (33265) never signalled; I stopped only my 4 pids whose cwd was the clone"
  - "Cleanup scoped to restaurant 0720f731 (slug r10-probe) in one transaction: coupon_redemptions 3, events 3, coupons 18, members 1, integration_settings 1, pos_integrations 1, tenant_campaign_settings 1, restaurants 1 (cleanup.log). The clone, the setup output holding the key and the curl helper are deleted"
  - "Migration 105 is now applied to the shared w4 stack the owner's app uses (additive columns + two function re-creates; grants kept by CREATE OR REPLACE)"
unverified:
  - "The test center itself: whether II and IV-VIII now match and get called. Needs the owner's --reset-coupons and rerun"
  - "Whether the test center compares offer/condition lists by exact JSON (key order, extra nulls) or field by field. We return exactly the stored fields, in the order jsonb stores them (jsonb reorders keys: shorter first, e.g. quantity before condition_type); JSON consumers ignore key order"
  - "A default run (no flag) of the script on an existing restaurant was not exercised (it mints a new Key); the list-matching reuse is covered by reading only"
  - "eats365_redeem_coupon accepts a coupon whose stored offer list is non-empty but fails the zod check (the DB checks only 'array, non-empty'); member/query would not list it. Only the script writes these columns today"
scope_drift: []
in_flight: []
review_focus:
  - "supabase/migrations/105_eats365_coupon_pos_terms.sql: the two added clauses vs 104's bodies"
  - "src/application/eats365-crm/pos-terms.ts: strictness and bounds per type"
  - "src/application/eats365-crm/query-member.ts: drop-on-invalid then hasEats365Offer filter"
fyi:
  - "Owner command (unchanged from r8): npx tsx scripts/eats365-crm-setup.ts --restaurant <slug> --phone <the test member's phone> --reset-coupons, with the local-supabase.env loaded. It prints nine new ids; SID and Key unchanged. :3130 hot-reloads the code; 105 is already on the local stack, no restart needed"
  - "threats/2026-12-03-eats365-crm-p1 R5 (main-thread artifact, not edited): coupon_list entries may now carry the stored offer / condition fields; main may add a dated note"
next_step: "Main: re-review 8f7e7c32..head. Owner: --reset-coupons on the test integration, then re-run the test center."
---
