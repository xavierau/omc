---
id: artifacts/2026-12-04-sec-reward-coupon-scope-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: SEC-REWARD-COUPON-SCOPE
state: done
brief: inline (SEC-REWARD-COUPON-SCOPE)
base: 966ae089a12932f0baeae0b193dad5de890ac3ca
head: 1154e7ffc61b614891c392cad39043c88235d7e5
branch: fix/scope-reward-coupon-by-restaurant
pushed: true
stage: poc
suite_changed: false
gate: {result: pass, at: 2026-12-04T07:24:39Z}
next: {owner: main, action: "review PR #263 966ae08..1154e7f (code-review on the auth/data path); merge into develop is the owner's call"}
blockers: []
refs: [kanban:SEC-006, kanban:SEC-003, github:#263, debugging_journals/2026-12-04-reward-coupon-tenant-scope.md]
---
# SEC-REWARD-COUPON-SCOPE handoff: reward and coupon routes scoped by restaurant

Stage POC (no mature import, no WT_STAGE). Code commit 1154e7ff; this file is in a later docs commit on the same branch. Tree: `/Users/xavierau/Code/js/whatsapp-crm--scope-fix`. PR: https://github.com/xavierau/omc/pull/263 (base develop).

ac:
  AC-1: {result: pass, evidence: "npx vitest run of rewards-tenant-scope.route.test.ts + coupon-tenant-scope.route.test.ts. RED at base 966ae089: 4 failed / 5 passed, each 'expected 200 to be 404' (PUT reward B, DELETE reward B, GET coupon B, PATCH coupon B). GREEN after fix: 4 touched files, 16/16. Assertions: B's row toEqual its pre-request copy (PUT, PATCH), B is_active stays true (DELETE), GET body has neither B's code nor B's restaurant id; own rows 200 with the changed field written; PATCH maxUses 0 on own coupon still 400"}
  AC-2: {result: pass, evidence: "resource-lock heavy npx tsc --noEmit exit 0; resource-lock heavy npm test exit 0: 810 files passed / 27 skipped, 9619 tests passed / 264 skipped / 2 todo, 0 failed. No test removed: get-coupon-detail.test.ts 2→2 it(), update-coupon.test.ts 4→5"}
  AC-3: {result: pass, evidence: "rtk proxy git push; ls-remote refs/heads/fix/scope-reward-coupon-by-restaurant = 1154e7ffc61b614891c392cad39043c88235d7e5 = HEAD at push; PR #263 open into develop; gh pr checks 263: CodeRabbit pass (review skipped, base develop); state OPEN, MERGEABLE; repo has no .github/workflows"}

decisions:
  - "Reward: changed updateReward's signature (id, restaurantId, changes) → Reward | null instead of adding a second function; its only caller is the rewards route. restaurantId dropped from the accepted changes (the route never passed it), so a scoped update cannot move a reward between restaurants."
  - "Coupon: added findCouponByIdForRestaurant and updateCouponForRestaurant and kept findCouponById/updateCoupon, because coupons/[id]/toggle (out of scope) still calls them. Shared column mapping moved into a private toCouponUpdate helper so both updates write the same columns."
  - "findCouponByIdForRestaurant keeps findCouponById's semantics (any error or no row → null), so a malformed UUID still answers 404 as before rather than 500. updateReward/updateCouponForRestaurant use maybeSingle: a DB error throws (500, as before); zero rows → null → 404."
  - "UpdateCouponResult failure gained reason: 'not_found' | 'invalid'; the route maps not_found → 404, invalid → 400. Error bodies are unchanged ({error: message})."
  - "Route tests mock only the tenant guard and createServerSupabaseClient; the fake (src/app/api/dashboard/__tests__/in-memory-supabase.ts) applies every .eq filter and the update patch, so the test sees the real row state. src/test-utils/fake-postgrest-table.ts was not usable (no .single(), its maybeSingle ignores updates) and is outside files_allowed."
  - "Installed with npm ci: the repo has package-lock.json and no pnpm lock, so the brief's pnpm install --frozen-lockfile failed (ERR_PNPM_NO_LOCKFILE). Full suite ran as npm test (= vitest run)."
failed:
  - "pnpm install --frozen-lockfile → ERR_PNPM_NO_LOCKFILE; replaced by npm ci"

invariants:
  - "Every id-based query in the four handlers carries .eq('restaurant_id', <getTenantContext().restaurantId>); no match → 404 with no write."
  - "Own-restaurant responses keep their status and body shape; error bodies stay {error: message}."
  - "Unscoped findCouponById/updateCoupon remain only for coupons/[id]/toggle."
unverified:
  - "No run against real PostgREST/local Supabase: .eq + .maybeSingle on update().select() is checked through the in-memory fake only."
  - "Not driven in a browser; dashboard reward/coupon screens were not exercised."
  - "No independent review yet: CodeRabbit skipped (reviews disabled for base develop)."
review_focus:
  - "updateReward signature change (id, restaurantId, changes) and removal of restaurantId from accepted changes."
  - "findCouponByIdForRestaurant maps any DB error to null (404), matching findCouponById, so a malformed UUID keeps its old 404."
  - "UpdateCouponResult.reason mapping in coupons/[id]/route.ts PATCH: not_found → 404, invalid → 400."
scope_drift:
  - "npm ci / npm test used instead of pnpm: the repo has package-lock.json, and pnpm install --frozen-lockfile failed with ERR_PNPM_NO_LOCKFILE."
  - "Test fake added at src/app/api/dashboard/__tests__/in-memory-supabase.ts, because src/test-utils/fake-postgrest-table.ts lacks .single() and is outside files_allowed."
  - "Not updated (outside files_allowed): .claude-workspace INDEX.md/active/*.md, poc-log.md."
  - "Same-pattern handlers listed, not fixed (for SEC-003): coupons/[id]/toggle/route.ts PATCH (findCouponById + updateCoupon); coupons/[id]/redemptions/route.ts GET (getRedemptionsForCoupon); receipts/flagged/route.ts PATCH (updateReceipt). A grep for `^\\s*await getTenantContext()` over dashboard route.ts files returned exactly these 3 after the fix."
next_step: "Run /code-review on PR #263, then decide on the merge into develop."
