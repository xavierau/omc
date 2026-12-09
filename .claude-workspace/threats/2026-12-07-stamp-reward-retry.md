---
id: threats/2026-12-07-stamp-reward-retry
type: threat-model
author: main
created: 2026-12-07
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-07-stamp-reward-retry, threats/2026-12-05-eats365-pos-stamps, kanban:EATS-005]
---

# Threat Model: Stamp card reward retry (EATS-005)

## Assets
- Reward coupons (free items / discounts = money) and the completed stamp cards that entitle them.

## Trust Boundaries
- Forge scheduler → `/api/cron/*` (Bearer `CRON_SECRET`) → service-role Supabase.
- App → new/changed DB objects (service role).

## STRIDE
- **Spoofing:** an unauthenticated caller triggers the reconcile → R3.
- **Tampering:** retries, overlapping cron runs or the immediate path racing the reconcile mint two coupons for one card → R1. A coupon minted for the wrong member or restaurant → R2.
- **Repudiation:** a retried coupon indistinguishable from a normal one → R4.
- **Information disclosure:** cron logs carry member data → R3 (counts and ids only).
- **Denial of service:** a permanently failing card retried every run, or a large backlog → R5.
- **Elevation of privilege:** a new RPC callable by `authenticated` → R1 (REVOKE/GRANT as 050/107).

## OWASP Top 10 Coverage
- A01: R3, R1 grants. A04 (idempotency): R1. A09: R4.

## Secrets & PII
- No new secrets; `CRON_SECRET` reused by name. No new personal data; no message sent (spec AC-4), so PDPO DPP3 / Part VIA not engaged.

## Auth & Authz
- Cron: Bearer `CRON_SECRET`, unset secret admits no one (as existing routes). Coupon owner and restaurant are read from the card row, never from input.

## Supply Chain
No new dependencies.

## Required Mitigations
| ID | Mitigation | Test that proves it | Phase |
|---|---|---|---|
| R1 | At most one reward coupon per completed card, enforced by a unique DB constraint linking coupon to card (or an atomic claim under row lock); any new RPC is SECURITY DEFINER with search_path set, EXECUTE service_role only | DB test: immediate mint + 2 reconcile runs + 2 concurrent issues for one card → 1 coupon; `has_function_privilege('authenticated', …)` false | EATS-005 |
| R2 | Coupon member, restaurant and reward come from the card row (snapshotted `reward_id`), never from request input | DB/unit test: reconcile mints onto the card's member and restaurant with the reward's till terms | EATS-005 |
| R3 | Cron route rejects a missing or wrong Bearer and an unset secret; logs counts and card ids only | Route test: no header / wrong / unset secret → 401, nothing minted | EATS-005 |
| R4 | A retried coupon is recorded as such (the `reward_redeem` event data carries `retry: true` or equivalent) and emitted once per card | DB test reads the event rows: exactly one per card | EATS-005 |
| R5 | Reconcile is bounded (batch limit, grace period so it doesn't race the immediate path); a card whose reward is missing is marked failed and skipped thereafter | Test: missing reward → marked, second run doesn't retry it; batch limit respected | EATS-005 |
| R6 | Backfill marks existing completed cards issued; no mint on deploy | Migration test: pre-existing completed card → reconcile mints nothing | EATS-005 |

## Open Risks & Acceptance
- OR-1: rewards lost before this change stay lost (owner accepts with the spec's Explicitly Not Handled; main 2026-12-07).
- OR-2: until the Forge Scheduled Job exists, the reconcile never runs; it's a release precondition (roadmap).

## Verdict: APPROVED
## Required Changes
None beyond R1–R6 in the plan.
