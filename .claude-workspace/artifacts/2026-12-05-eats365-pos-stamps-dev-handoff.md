---
id: artifacts/2026-12-05-eats365-pos-stamps-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-05
status: active
item: EATS-004
state: done
brief: inline (brief-v1 EATS-004, main 2026-12-05) + main ruling 2026-12-05 (option B)
base: 435a13a8a0a3527910d1d2540f27dec12e220af0
head: 3abcf4099b8dc3458e080736d7fd10657c78c698  # code commit; the docs commit on top is in ac9-push.log
branch: feature/eats365-p2-pos-stamps
pushed: true
stage: poc
suite_changed: false
gate: {result: pass, at: 2026-12-05T04:04:29Z}
next: {owner: main, action: "review PR #266 (stacked on feature/eats365-p2-pos-terms-forms); /code-review on the stamp/mint path if wanted"}
blockers: []
refs: [specs/2026-12-05-eats365-pos-stamps, threats/2026-12-05-eats365-pos-stamps, plans/2026-12-05-eats365-pos-stamps, artifacts/2026-12-05-eats365-pos-stamps-impl, tests/evidence/2026-12-05-eats365-pos-stamps, ruling:main-2026-12-05-option-B]
---
ac:
  AC-1: {result: pass, evidence: "pos-stamps.db.test.ts 'AC-1' (5 tests) + pos-stamps.postgrest.db.test.ts 'AC-1'; red-db.log 16/16 red before mig 107, green-db.log"}
  AC-2: {result: pass, evidence: "pos-stamps.db.test.ts 'AC-2' (3) + pos-stamps.postgrest.db.test.ts 'AC-2 (R6)' (stamp RPC rejects once -> 0 + points, retries -> exactly 1); transactions.test.ts 'the stamp RPC fails -> still 0'"}
  AC-3: {result: pass, evidence: "pos-stamps.db.test.ts 'AC-3' (5: once, retry-after-void, unknown/other integration, completed card kept, refund) + postgrest 'AC-3'"}
  AC-4: {result: pass, evidence: "pos-stamps.db.test.ts 'AC-4' (event rows actor NULL/source/integration/sale key; B's member via A's integration; has_function_privilege authenticated/anon false)"}
  AC-5: {result: pass, evidence: "pos-stamps.postgrest.db.test.ts 'AC-5 (R7)' (coupon minted + listed by /member/query, every messaging fn not called) and 'AC-5: a staff-scan completion still sends'"}
  AC-6: {result: pass, evidence: "tests/evidence/2026-12-05-eats365-pos-stamps/ac6-live-walk.log + ac6-app-log.log (curl, own :3197, cleanup 0 rows)"}
  AC-7: {result: skipped, evidence: "dropped by main ruling 2026-12-05 (option B): the dashboard has no stamp-history list to label; no UI or i18n in this slice; moves to slice 5"}
  AC-8: {result: pass, evidence: "ac8-gate.log: tsc exit 0; npm test 832 files / 9943 tests passed, 0 failed, exit 0; no test removed"}
  AC-9: {result: pass, evidence: "tests/evidence/2026-12-05-eats365-pos-stamps/ac9-push.log"}
decisions:
  - "Stamp/unstamp call apply_stamp / reverse_stamp (050) inside the new SECURITY DEFINER RPCs and tag the event they wrote; no divergent copy of the cap/dedup logic [fixed R1-R3]"
  - "pos_transactions.stamp_outcome records the per-sale decision; replays return it, a NULL outcome (failed step) is decided by the duplicate-close retry [fixed R2, AC-2]"
  - "Campaign resolved in TS by findStampableCampaignForMember and passed in; RPC re-checks restaurant + sale member [fixed]"
  - "Only the RPC call that completed the card mints (no double mint on replay); completePosStampCard shares completeCard with the staff path, mintRewardCoupon has no delivery [fixed R7]"
  - "extra_information: one item, title Stamps/印花, value '<count>/<required> — <campaign name>' (api.yaml 20250410 member schema, maxItems 5) [fixed R5]"
  - "AC-7 and the stamp-history label dropped [ruling main 2026-12-05 option B]"
failed:
  - tried: "first curl walk script (sh) built JSON inside $( ) with escaped quotes"
    why: "brace expansion split the body at commas -> 400 not_json, nothing written"
    evidence: "ac6-live-walk.log header"
    replaced_by: "printf into a variable before the substitution"
invariants:
  - "Every stamp RPC call takes eats365_lock_order(integration, sale key), the lock close/void/refund already take"
  - "A voided POS stamp keeps its day's dedup slot (reverse_stamp never frees it, as for staff corrections)"
  - "Refund paths never call the stamp RPCs"
unverified:
  - "Eats365 sandbox/till display of extra_information (spec OQ-3) - owner, in the test center"
  - "A mint failure after a POS completion is logged, not retried (same as the staff path) - main to decide if a mint-state column is wanted"
review_focus:
  - "supabase/migrations/107_eats365_pos_stamps.sql eats365_pos_unstamp: the stamp_reversal event is identified by created_at = now() + card id + actor NULL + no sale_key under the card lock"
  - "src/application/eats365-crm/transactions.ts close: stamp step now runs on 'duplicate' too (only with member and final_price > 0)"
  - "src/application/complete-stamp-card.ts: staff path refactored onto completeCard; behaviour unchanged (apply-stamp/complete-stamp-card tests + postgrest staff test)"
scope_drift: []
in_flight: []
next_step: "Review PR #266; then slice 5 (POS bills + stamp history on the member page)."
---

Notes:
- Step 0: `reviews/2026-12-04-eats365-p2-pos-terms-r2-rereview` + its INDEX line committed on `feature/eats365-p2-pos-terms-forms` as 5952d6ed, pushed, ls-remote equal. The superseded `reviews/2026-12-04-eats365-p2-pos-terms-review` still says `status: active`, because that file is outside files_allowed. Main should flip it.
- Migration 107 is applied to local Supabase (127.0.0.1:55622) only, recorded in `supabase_migrations.schema_migrations`.
- I ran one whole-project `tsc --noEmit` without the heavy lock during development (exit 0). The gate runs used the lock.
- `handoffs.md` row not written (not in files_allowed).
