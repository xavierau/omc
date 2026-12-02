---
id: threats/2026-12-02-book-016-link-existing-stripe
type: threat
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-016, specs/2026-12-02-book-016-link-existing-stripe, threats/2026-11-27-book-014-booking-deposits]
---

# Threat Model: Link an existing Stripe account (BOOK-016, addendum to BOOK-014 R47-R66)

## Assets
Which Stripe account a restaurant's deposits are paid into (money destination); the OAuth
authorization code; the platform OAuth client ID and secret key.

## Trust Boundaries
- Admin browser → our start route (session, restaurant admin) → Stripe authorize page.
- Stripe → browser redirect → our return route. The query string is attacker-controllable.
- Our server → Stripe token exchange, using the platform secret key.

## STRIDE
- **Spoofing:** an attacker sends an admin a return URL carrying the attacker's own code (login CSRF),
  so the restaurant's deposits would go to the attacker's account. Mitigation R71.
- **Tampering:** a restaurant id in the start or return request body or query. Mitigation R72.
- **Repudiation:** who linked which account and when. Mitigation R73.
- **Information disclosure:** the code, the token response or the secret key in logs, the URL or
  records. Mitigation R74.
- **DoS:** repeated starts. Each start only creates a short-lived state; no provider object is created
  until the return. Accepted; rate limit as for the existing Connect route.
- **Elevation:** a non-admin staff member links an account. Mitigation R72.

## OWASP Top 10 Coverage
- A01 broken access control: R72.
- A04 insecure design: R71 OAuth state.
- A07 identification and authentication failures: R71.
- A09 logging: R73, R74.

## Secrets & PII
- The OAuth client ID is not secret, but it is still referred to by env var name. The platform secret
  key is unchanged (STRIPE_SECRET_KEY).
- The OAuth token response's access/refresh tokens are NOT stored: direct charges use the platform
  key plus the account id.
- No new personal data. PDPO: no new collection; DPP4 security covered by R74; nothing else applies.

## Auth & Authz
Same guard as the existing Connect route: signed-in admin of the restaurant from tenant context.
The return route re-checks the same admin and restaurant against the state.

## Supply Chain
No new dependency (stripe@23.1.0 already pinned; OAuth via its `oauth` helpers or `connect.stripe.com` URLs).

## Required Mitigations
| ID | Mitigation | Test that proves it | Phase |
|---|---|---|---|
| R71 | OAuth `state`: at least 128-bit random, single-use, 10-minute expiry, bound to (user id, restaurant id), stored server-side or HMAC-signed with an httpOnly SameSite=Lax cookie; return refused unless state matches the session's user + restaurant and is unused | route tests: missing / unknown / reused / expired / other user's / other restaurant's state → refused, nothing stored, no token exchange call | BOOK-016 |
| R72 | Start and return use the existing admin guard; restaurant from tenant context only, never from the query/body | route tests: staff (non-admin) → 403; unauthenticated → 401; a `restaurant_id` query param is ignored | BOOK-016 |
| R73 | Linking writes the account record plus an audit row (actor user id, restaurant, provider account id, time) | DB/route test asserts the row | BOOK-016 |
| R74 | Code, token response and secret never logged or persisted; only the provider account id is stored | unit test on the adapter + log-capture test on the return route | BOOK-016 |
| R75 | Linked account checked before storing: currency HKD and the account not already linked by another provider record of the same restaurant; else refused | adapter/use-case tests | BOOK-016 |

## Open Risks & Acceptance
- A real admin may link a Stripe account that is not the restaurant's own, for example a personal
  account. Accepted: it is an admin decision, recorded by R73. Owner: Xavier.

## Verdict: APPROVED
