---
id: artifacts/2026-12-10-eats365-reward-coupon-name-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
item: EATS-007
state: done
brief: inline
base: ef36ddb773b9c8ff92f5513ba6bfad085faafc32
head: 083110e7
branch: fix/eats365-reward-coupon-name
pushed: true
stage: poc
suite_changed: false
gate: {result: none, at: none}
next: {owner: main, action: "review and merge the PR into develop"}
blockers: []
refs: [kanban:EATS-007, kanban:EATS-001, deploys/2026-12-09-eats365-release-runbook, artifacts/2026-12-09-eats365-release-handoff]
---
ac:
  AC-1: {result: pass, evidence: "npx vitest run src/domain/eats365: 3 files, 39 tests pass; EATS-007 block in src/domain/eats365/__tests__/coupon-offer.test.ts, 2 of its cases red before the fix (no-title reward, reward with store code)"}
  AC-2: {result: pass, evidence: "the brief's git-grep set matches only coupon-offer.test.ts (14/14 pass); also ran member-query.test.ts (43/43, incl. the new EATS-007 route case, red on the old mapper), pos-terms.test.ts, and 2 postgrest.db files (skipped: no local Supabase)"}
  AC-3: {result: pass, evidence: "resource-lock heavy -- npx tsc --noEmit: exit 0"}
  AC-4: {result: pass, evidence: "PR URL and ls-remote SHA in the return block"}
decisions:
  - "Reward name also wins over a POS store code (Store discount <code>) — the brief's precedence puts description before the store-code fallback; a reward coupon with a stored POS code and a name shows the name [brief fixed #2]"
  - "Added one route-level case in member-query.test.ts using the existing couponRow fixture — proves the name survives RPC row → mapRowToCoupon → toEats365Coupon [brief decide_yourself]"
  - "Kanban EATS-007 placed in the Review column — the PR is open, not merged"
failed: []
invariants:
  - "Non-reward coupons never read description for the till name"
  - "eats365_member_coupons returns SETOF coupons (c.*), so type and description reach the mapper (supabase/migrations/105_eats365_coupon_pos_terms.sql)"
unverified:
  - "Not run against the live till or the owner's :3130 app; owner or verifier to check a real reward coupon in /member/query"
  - "The postgrest.db tests (query-member, reward-mint-pos-terms) skipped without a local Supabase"
  - "INDEX / active/artifacts.md not updated: outside files_allowed"
review_focus:
  - "src/domain/eats365/coupon-offer.ts couponName: the reward branch sits before the storeCode fallback"
scope_drift: []
in_flight: []
next_step: "Review and merge the PR into develop, then include it in the next Eats365 release."
---
