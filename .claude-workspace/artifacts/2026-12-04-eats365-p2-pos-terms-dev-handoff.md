---
id: artifacts/2026-12-04-eats365-p2-pos-terms-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-003
stage: poc
state: done
brief: inline
base: ae010f43d1f6992e135eacaf6cb4461591335cfc
head: 460b2155
branch: feature/eats365-p2-pos-terms-forms
pushed: true
gate: {result: none, at: none}
next: {owner: main, action: "review the stacked PR into feature/eats365-p2-dashboard-connect"}
blockers: []
refs: [artifacts/2026-12-04-eats365-p2-pos-terms-impl, tests/evidence/2026-12-04-eats365-p2-pos-terms, specs/2026-12-04-eats365-pos-terms-forms, plans/2026-12-04-eats365-pos-terms-forms]
---
ac:
  AC-1: "pass: /dashboard/rewards on own app :3197 (local Supabase): section with 3 choices; free-item reward (ICE01, ICE02, min spend 80) saved in the form, row tag 'Eats365：免費貨品' / 'Eats365: free item' (screenshots 02, 03, 09, 10); inline error 01; restaurant without Eats365 integration has no section (08, DOM check); 390 layout audit 0 blocking (06, layout-reward-form-390.json)"
  AC-2: "pass: red-db.log then green-db.log (reward-mint-pos-terms.postgrest.db.test.ts); live walk ac2-live-walk.log: UI-saved rewards redeemed with points, /member/query -> offer_list [{offer_type:5, product_code_list:[ICE01,ICE02]}], condition_list [{condition_type:2,total_price:80}]; code reward -> discount_code VIP10, is_referring_store_defined_discount true"
  AC-3: "pass: coupon form edit (row Edit action) and create walked (04, 05, 11); ac3-live-walk.log: edited member coupon -> /member/query offer_type 3 20% ICE01 + condition_type 1 buy 2 BUN1; created shared coupon stored with offer_type 4; coupons pos-terms.postgrest.db.test.ts create/edit + query"
  AC-4: "pass: red-unit.log / red-db.log red first; green: pos-terms-input + pos-terms 43, form 23, DB 37 (invalid POST/PUT/PATCH -> 400, row unchanged; DB CHECK refuses code + offer on rewards)"
  AC-5: "pass: red-db.log (cross-tenant coupon PATCH returned 200 before); green-db.log: tenant A PUT reward / PATCH coupon of tenant B -> 404, B unchanged; own row 200"
  AC-6: "pass: ac6-gate.log, heavy-locked tsc --noEmit exit 0; pnpm test 830 files passed, 33 skipped (DB-gated), 9923 tests passed"
  AC-7: "pass: step-0 commit ae010f43 on feature/eats365-p2-dashboard-connect, ls-remote == HEAD; slice branch pushed, ls-remote == HEAD; PR into feature/eats365-p2-dashboard-connect"
decisions:
  - "Product codes: one textarea, split on commas/spaces/new lines, de-duplicated"
  - "Stored terms the form cannot show (setup-script coupons) open as 'keep current terms' and save without posTerms"
  - "Coupon table gains an Edit row action: the existing edit dialog had no entry point, and AC-3 needs one"
  - "DTO field posTerms {posDiscountCode, offers, conditions}; absent = unchanged, null = clear"
  - "Migration filename 106_reward_pos_terms.sql"
failed:
  - "First walk redeem stopped at the QR upload (local stack has no storage service) after minting coupon GK95R5; walk re-run with the upload faked; GK95R5 deleted with the walk data"
invariants:
  - "Owner app :3130 never stopped or called; integration 5db591fd and member cf793669 untouched (read-only presence check, cleanup.log)"
  - "Walk data (2 restaurants, 2 users, 1 integration, 1 member, 2 rewards, 4 coupons) deleted by id; 0 left"
  - "Eats365 keys minted in-process only; none in logs, evidence or commits"
unverified:
  - "Migration 106 on DEV/PROD (local only)"
  - "Real Eats365 POS applying offer types 3/4/5 and conditions 1/2 to a bill"
  - "Rendered Impeccable pass; source pass exit 0, no findings"
review_focus:
  - "updateRewardForRestaurant / updateCouponForRestaurant: restaurant filter in the query, maybeSingle -> 404"
  - "parsePosTermsInput: absent vs null vs invalid; strictObject"
  - "Form 'kept' mode never sends posTerms"
scope_drift:
  - "AGENTS.md and supabase/.temp/cli-latest were modified/untracked before this work; not committed"
next_step: "Review the stacked PR; apply migration 106 before any deploy that carries this code."
