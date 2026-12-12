---
id: artifacts/2026-12-04-sec-reward-coupon-scope-r2-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
item: SEC-REWARD-COUPON-SCOPE
state: done
brief: inline (SEC-REWARD-COUPON-SCOPE r2)
base: 8f53e20f8b0e810e6b1f9d7bd3063a2b8afb6af2
head: 66518990
branch: fix/scope-reward-coupon-by-restaurant
pushed: true
stage: poc
suite_changed: false
gate: {result: pass, at: 2026-12-04T08:48:13Z}
next: {owner: main, action: "re-review PR #263 r2 (8f53e20f..head); merge into develop is the owner's call"}
blockers: []
related: [reviews/2026-12-04-sec-reward-coupon-scope-review, artifacts/2026-12-04-sec-reward-coupon-scope-dev-handoff, kanban:SEC-006, kanban:SEC-003, github:#263]
---
# SEC-REWARD-COUPON-SCOPE r2 handoff: the four remaining handlers scoped by restaurant

Stage POC (no mature import, no WT_STAGE). Code commit 66518990; this file, the review record and the INDEX lines are in the docs commit after it on the same branch. Tree: `/Users/xavierau/Code/js/whatsapp-crm--scope-fix`. PR: https://github.com/xavierau/omc/pull/263 (base develop).

ac:
  AC-1: {result: pass, evidence: "npx vitest run on coupon-toggle-redemptions-tenant-scope.route.test.ts, flagged-tenant-scope.route.test.ts, coupon-create-tenant-scope.route.test.ts, rewards-tenant-scope.route.test.ts and the r1 coupon-tenant-scope.route.test.ts. RED at 8f53e20f with only the fake extended: 6 failed / 15 passed. The failures: toggle B 'expected 200 to be 404', redemptions B 200, flagged receipt B 200, coupon POST with B's member 'expected 201 to be 400', reward PUT and DELETE non-UUID 'expected 500 to be 404'. GREEN: 7 files incl. create-coupon.test.ts and flagged count test, 29/29. Assertions: B's coupon toEqual its pre-request copy after toggle; redemptions body holds neither B's member name nor B's redemption id; B's receipt status stays 'flagged'; the coupons table stays empty after the refused POST; own rows: toggle flips is_active, redemptions list r-1 with memberName, approve → confirmed, reject → rejected, POST with own member and with no member → 201 and the row written. RED log: scratchpad r2/red.log"}
  AC-2: {result: pass, evidence: "resource-lock heavy npx tsc --noEmit exit 0; resource-lock heavy npm test exit 0: 813 files passed / 27 skipped, 9631 tests passed / 264 skipped / 2 todo, 0 failed (r1: 810 / 9619; +3 files, +12 tests, none removed)"}
  AC-3: {result: pass, evidence: "rtk proxy git push; ls-remote == local HEAD (docs commit on top of 66518990); PR #263 body has an 'r2: remaining handlers' section; rtk proxy grep -rnE '^\\s*await getTenantContext\\(\\)' src/app/api/dashboard → no matches (exit 1)"}

decisions:
  - "Foreign memberId on coupon POST → 400 'Member not found.' (decide_yourself). The check sits in createCouponUseCase (findMemberByIdAndRestaurant) and returns the existing {success:false, message} result, so the route's 400 mapping is reused. A missing member and another restaurant's member get the same answer."
  - "updateReceipt: a scoped variant (decide_yourself), updateReceiptStatusForRestaurant(receiptId, restaurantId, status) → boolean via .update().eq(id).eq(restaurant_id).select('id'). updateReceipt has 5 non-dashboard callers (webhook receipt confirmation, process-receipt, award-points, verify-receipt-layout) where the restaurant id is not in hand, so a required param would have hit escalate_if."
  - "Toggle: 404 on a null find and on a null update (row gone between the two calls). findCouponById and updateCoupon removed from coupon-repository.ts; grep of src and scripts shows no other caller or mock."
  - "Reward minor 1: a local UUID_REGEX in rewards/route.ts, the same constant the admin tenant routes use; a non-UUID id → rewardNotFound() (404), checked after the existing 'id is required' 400."
  - "Fake (in-memory-supabase.ts) gained order (no-op), range (slice), a lazy insert, and an opt-in options.uuidColumns that makes .eq on those columns return 22P02 for a non-UUID value. Opt-in so the r1 tests' non-UUID fixture ids are unaffected; the rewards test opts in and its fixture ids became UUIDs."
failed: []

invariants:
  - "No handler under src/app/api/dashboard discards getTenantContext()."
  - "Every id from the URL or body in the four handlers is resolved with the caller's restaurant_id in the query; no match → 404 (400 for the POST member) with no write."
  - "Own-restaurant responses keep their status and body shape."
unverified:
  - "No real-PostgREST run for r2: updateReceiptStatusForRestaurant's update().select('id') row count, and the redemptions/POST paths, are checked through the in-memory fake only."
  - "Not driven in a browser. The frontend callers (coupons page toggle, coupon detail panel, flagged receipts panel) branch on res.ok or read JSON; not exercised."
review_focus:
  - "updateReceiptStatusForRestaurant: 0 rows decided from the returned array length."
  - "createCouponUseCase now imports member-repository; the member check runs only when memberId is truthy."
  - "The committed review record is the verifier's text unchanged. It is written neutrally but includes 'how to show it fails' lines and one scratchpad path; the repo is public."
scope_drift:
  - "SEC-003 kanban item not touched; only SEC-006 was updated, as the brief named 'the kanban item'."
  - "The r1 handoff (artifacts/2026-12-04-sec-reward-coupon-scope-dev-handoff) has no INDEX line; added lines only for the review and this file."
next_step: "Re-review PR #263 r2, then the owner decides on the merge into develop."
