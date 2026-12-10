---
id: artifacts/2026-12-10-eats365-completion-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-10
status: active
item: EATS-001
state: done
brief: inline (main, 2026-12-10, EATS-001 completion journey, owner decision 2a)
base: ef36ddb773b9c8ff92f5513ba6bfad085faafc32
head: 54f6199f11672aa59920900c60a5a22d9435a89a
branch: docs/eats365-completion-journey-2026-12-10
pushed: true
stage: poc
gate: {result: n/a, at: null}
next: {owner: main, action: "review the docs PR into develop; relay the result to the owner"}
blockers: []
refs: [deploys/2026-12-10-eats365-completion-journey, deploys/2026-12-09-eats365-release-runbook, forge-job:2246944]
---
ac:
  AC-1: {result: pass, evidence: "deploy § AC-1; box-journeys-db.log S2: card db4b086b completed 10/10, coupon 21db16e4 reward '10% Off' stamp_card_id=card, reward_issued_at == coupon created_at, reward_coupon_id set, reward_failed_at null"}
  AC-2: {result: pass, evidence: "deploy § AC-2; S3 (repeat X1: replay=true, still 1 coupon), S4 (X2 stamped new card 58f98f66 1/10, no coupon)"}
  AC-3: {result: pass, evidence: "box-stamp-rewards-manual.log all zeros exit 0; box-app-log-excerpt.log line 27027 = 02:40Z scheduled tick, all zeros (time inferred from order)"}
  AC-4: {result: pass, evidence: "box-journeys.log C4: 21db16e4 name '10% off', offer_list [{offer_type 1, discount_percentage 10}], condition_list [], end_time 1799462346819"}
  AC-5: {result: pass, evidence: "box-global-db.log G0→G1: only TEST deltas, outbound 0, whatsapp_messages 9258→9258, Lover Card + '10% Off' md5/updated_at unchanged; integration inactive, C5/C6 401; key shredded"}
  AC-6: {result: pass, evidence: "deploys/2026-12-10-eats365-completion-journey in PR into develop; ls-remote == local HEAD (see PR)"}
decisions:
  - "Key rotation and activation through the app's rotateEats365Key / setEats365Status with actorUserId null (audit column is a nullable UUID; the repository accepts null) → 2 audit rows on the TEST integration, actor null; no user impersonated. Deactivation by updatePosIntegrationIfMatches CAS as on 12-09 (no audit row)"
  - "key_last4 kept out of every log (part of the key); key_rotated_at logged instead"
  - "Extra same-day bill X2 run: it shows the completed card gets no second coupon and the new card takes the stamp; a third bill (cap) not sent"
  - "Seed done in SQL through the Management API (one guarded UPDATE, RETURNING), not via the app, since the app has no seed routine"
failed: []
invariants:
  - "TEST rows stay: card db4b086b (completed, issued), card 58f98f66 (1/10), coupon 21db16e4 (active), coupon 09c57718 (active), integration 374711d4 (inactive)"
  - "Box folder /home/forge/backups/2026-12-10-eats365-complete/ kept (helpers, logs, state without key)"
unverified:
  - "Scheduled 02:40Z tick time is inferred from log order; the app log has no timestamps"
review_focus:
  - "Till name for a reward coupon is the discount ('10% off'), not the reward name; here they coincide; EATS-007 owns it"
scope_drift:
  - "handoffs.md row not added: outside files_allowed"
in_flight: []
next_step: "Review and merge the docs PR into develop; decide when to delete the 12-09 and 12-10 box folders"
