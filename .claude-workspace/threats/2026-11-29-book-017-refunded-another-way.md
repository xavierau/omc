---
id: threats/2026-11-29-book-017-refunded-another-way
type: threat
author: main
created: 2026-11-29
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-017, threats/2026-11-27-book-014-booking-deposits, plans/2026-11-29-book-017-refunded-another-way]
---

# Threat Model: "Refunded another way" (BOOK-017, addendum to BOOK-014 R47-R66)

## Assets
The deposit record (who owes the guest money), the audit trail (`deposit_events`), staff trust in the status.

## Trust Boundaries
Staff browser -> dashboard route (session, restaurant membership) -> service-role RPC. Provider -> webhook
(unchanged; R47 still applies).

## STRIDE
- Spoofing: route takes the session user; restaurant from tenant context, never the body. R67.
- Tampering: a foreign booking id, or a deposit not in refund_failed, must not move. R67, R68.
- Repudiation: the move is an attestation with no provider proof; the event row names the user and time. R69.
- Information disclosure: the failure reason is a two-value code, never the provider's raw text or card data. R70.
- DoS: one row per press; CAS makes a second press a no-op 409. R68.
- Elevation: same role check as Keep; no new permission. R67.

## OWASP Top 10 Coverage
A01 broken access control (R67), A04 insecure design (R68 CAS), A09 logging (R69).

## Secrets & PII
No new secret. No new personal data (no note field, no card details). PDPO: no new collection; DPP4
security unchanged; nothing else applies.

## Auth & Authz
Same guard as `/deposit/keep`: signed-in staff of the restaurant; lookup scoped by restaurant in the query.

## Supply Chain
No new dependency.

## Required Mitigations
| ID | Mitigation | Test that proves it | Phase |
|---|---|---|---|
| R67 | Route scoped by restaurant in the query; same auth as Keep | route test: another restaurant's booking id -> 404, no row changed; unauthenticated -> 401 | BOOK-017 |
| R68 | CAS refund_failed -> refunded_elsewhere only | DB test: from paid / refund_pending / refunded / kept -> nothing changes; two concurrent presses -> exactly one event row | BOOK-017 |
| R69 | One deposit_events row with actor user id and time; append-only (R60) | DB test asserts the row; update/delete on it refused | BOOK-017 |
| R70 | Failure stored as `card_unavailable`/`other` from the provider READ, never the webhook payload; raw provider text not stored | unit: a payload claiming a reason is ignored; adapter maps each Stripe reason | BOOK-017 |

## Open Risks & Acceptance
- Staff can mark refunded without paying the guest. Accepted (owner option A is an attestation); the event row
  is the control. Owner: Xavier.

## Verdict: APPROVED
