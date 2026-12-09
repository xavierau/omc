---
id: threats/2026-12-04-eats365-dashboard-connect
type: threat-model
author: main
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-04-eats365-dashboard-connect, threats/2026-12-03-eats365-crm-p1, kanban:EATS-002]
---

# Threat Model: Eats365 connect card on the dashboard (EATS-002)

## Assets
- The Eats365 Key: whoever holds it plus the SID can look up members (name, phone, points, coupons), redeem coupons and add or remove points for that restaurant (P1 endpoints).
- `pos_integrations.credentials.key_sha256` and the new last-4.
- Integration status (on/off) — availability of the till lookup.

## Trust Boundaries
- Browser (restaurant admin or staff, cookie session) → dashboard API routes (`getTenantContext`, `requireTenantAdmin`).
- Dashboard API → Supabase service role (app checks are the only guard; memory principle_authorize_by_scoped_query).
- Eats365 POS → P1 endpoints (unchanged; they read the hash and status this slice writes).

## STRIDE
- **Spoofing:** a staff user (not admin) creates an Eats365 integration or sets its key, then calls `/transaction/close` to mint points for a friend. Today the generic `POST /api/dashboard/pos-integrations` needs only `getTenantContext` and passes `provider` and `credentials` from the body → R1.
- **Tampering:** a request edits another restaurant's integration by id → R3. A client supplies its own `key_sha256` → R1.
- **Repudiation:** who created, rotated or switched off a key → R5.
- **Information disclosure:** the Key reappears in a later GET, a log, an error, the activity log or a cached response → R2.
- **Denial of service:** a staff user switches the integration off during service → R1 (admin only); accepted that an admin can.
- **Elevation of privilege:** non-admin reaches rotate/status routes → R1.

## OWASP Top 10 Coverage
- A01 Broken access control: R1, R3. A02 Cryptographic failures: R2 (hash only, 256-bit random key, constant-time compare unchanged from P1). A04 Insecure design: show-once + immediate invalidation, R4. A09 Logging failures: R5.

## Secrets & PII
- The Key is generated server-side (existing `generateEats365Key`), returned in exactly one response body (create, rotate), with `Cache-Control: no-store`. Stored: SHA-256 and last 4 only.
- Never in logs, error messages, the activity log, analytics or GET payloads.
- PDPO: no new personal data collected; the Key gates existing member data (DPP4 security) — R1–R4.

## Auth & Authz
- Create, rotate, on/off: `requireTenantAdmin`, scoped by `restaurant_id` in the query.
- Read: any tenant member of that restaurant; response carries SID, host URL, last 4, status, `key_rotated_at`.
- The generic create/update routes refuse `provider: 'eats365'` and refuse any `credentials` for eats365 rows.

## Supply Chain
No new dependencies.

## Required Mitigations
| ID | Mitigation | Test that proves it | Phase |
|---|---|---|---|
| R1 | Only dedicated admin routes create an Eats365 integration, rotate its key or change its status; the generic create refuses `provider: eats365`, and generic update refuses `credentials`/`provider` changes on eats365 rows | Route tests: staff → 403 on create/rotate/status; generic POST with provider eats365 → 400; generic PATCH with credentials on an eats365 row → 400 | slice 1 |
| R2 | Key returned only in the create and rotate responses (`no-store`); stored as SHA-256 + last 4; never in GET, logs, activity log or errors | Tests: GET list/detail JSON contains no key and no `key_sha256`; log spy over create/rotate has no key; response header no-store | slice 1 |
| R3 | Every query by integration id is scoped by the caller's `restaurant_id` | Route test: admin of restaurant A rotating B's integration id → 404, B unchanged | slice 1 |
| R4 | Rotate replaces the hash atomically; the old key answers 401 on the very next POS call; switch-off makes P1 auth answer 401 | Route/DB test: old key 401, new key 200 after rotate; inactive → 401, active again → 200 | slice 1 |
| R5 | Create, rotate, on/off are recorded in the existing integration activity log with actor user id and time, never the key | Test: activity entries exist with actor; no key text | slice 1 |

## Open Risks & Acceptance
- OR-1: an admin can switch off or rotate during service and break the till. Accepted (owner's own restaurant's admin); confirm dialog only.
- OR-2: the one-time panel is shown in the admin's browser; screen-sharing or shoulder-surfing exposes it. Accepted; same as every API-key UI.

## Verdict: APPROVED
## Required Changes
None beyond R1–R5 in the plan.
