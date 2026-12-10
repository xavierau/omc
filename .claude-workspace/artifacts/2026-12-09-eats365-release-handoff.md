---
id: artifacts/2026-12-09-eats365-release-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-09
status: active
item: EATS-001
state: done
brief: inline (main, 2026-12-09, EATS-001 release)
base: 7fc8a2406ec371b11576151126ee2cb0230ba61e
head: 31f68524007d46e5c450ee25d5e1528cab0cfd5e
branch: docs/eats365-release-2026-12-09
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-09T04:25Z}
next: {owner: main, action: "relay the Decide items (completion journey on Lover Card, till coupon name) to the owner"}
blockers: []
refs: [deploys/2026-12-09-eats365-release-runbook, github:268, forge-job:2246944]
---
ac:
  AC-1: {result: pass, evidence: "runbook § Pre-flight; evidence gate-*.exit (0/0/0), box-pf-ledger.json (max 103), box-pf-acl.json, box-SHA256SUMS, box-managed-backup-latest.json (2503243025 COMPLETED 2026-12-08T19:31Z)"}
  AC-2: {result: pass, evidence: "runbook § Migration results + § Post-deploy; box-post-db.json, post-deploy-routes.log; pids 820678/820749 stable at 5:42"}
  AC-3: {result: pass, evidence: "forge-job.json (2246944), forge-job-status.json (installed, next 05:00Z), stamp-rewards-manual.log (all zeros); 04:55Z tick logged all zeros"}
  AC-4: {result: fail, evidence: "runbook § Journeys: every step that ran answered correctly (repeat close and repeat redeem idempotent, void reverses, refund leaves stamps, no send, integration revoked → 401). NOT run: card completion minting the till-terms coupon. OhMyClient's active Lover Card needs 10 stamps at 2/day, and only one active stamp campaign is allowed, so no TEST campaign. The mint routine was verified on its own (J7)"}
  AC-5: {result: pass, evidence: "deploys/2026-12-09-eats365-release-runbook on docs/eats365-release-2026-12-09, PR into develop"}
decisions:
  - "No TEST stamp campaign: OhMyClient has the active campaign 'Lover Card' and uq_stamp_campaigns_one_active allows one — the brief made the TEST campaign conditional on none [runbook § Journeys]"
  - "Completion step replaced by mintRewardCoupon on the TEST reward (same routine completePosStampCard calls, no card link); fabricating stamps or pausing Lover Card were not done (non-TEST row / fabricated data)"
  - "TEST reward created is_active=false so it never shows in OhMyClient's 'View Rewards' menu"
  - "TEST integration created with createEats365Integration (as scripts/eats365-crm-setup.ts, whose local-only guard refuses prod), revoked via updatePosIntegrationIfMatches CAS active→inactive (no actor id for the audited setEats365Status)"
  - "coupons ACL before 108 = hosted defaults (anon/authenticated arwdDxtm, no column ACLs) = what review 2026-12-07 r2 expected → not escalated"
  - "Extra step J6x (close D) added to show the 2/day cap still holds after the void freed a slot"
failed: []
invariants:
  - "TEST rows stay (owner choice): member a4feb399…, reward ab56933e… (inactive), integration 374711d4… (inactive), coupon 09c57718… (active, unredeemed), card db4b086b… (Lover Card 2/10), 6 pos_transactions, 1 rolled-back redemption"
  - "Rollback handle: local ref release-backup-dc66403 (dc664039)"
unverified:
  - "Card completion → coupon with stamp_card_id + trigger + reconcile on prod (owner decision, see next)"
  - "Authenticated dashboard Eats365 UI on prod (connect/rotate/status) — not walked"
  - "stamp-reward-retry*.db.test.ts ran in the gate — probably skipped without local Supabase (unconfirmed)"
review_focus:
  - "src/domain/eats365/coupon-offer.ts couponName: a reward coupon has title null, so the till shows the reward's own discount ('10% off') even when its till terms are a free item; the reward name sits in description"
scope_drift: []
in_flight: []
next_step: "Ask the owner whether the completion journey should run on prod (seed the TEST card to 9/10 on Lover Card, or wait 5 days at 2 stamps/day) and whether the till should show the reward name."
