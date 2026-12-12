---
id: threats/2026-12-11-inbox-002-assignment-live-updates
type: threat
author: main
created: 2026-12-11
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-09-inbox-001-operator-inbox, kanban:INBOX-002]
---

# Threat Model: Inbox slice 2, assignment and live updates (INBOX-002)

Delta on `threats/2026-12-09-inbox-001-operator-inbox` (R1–R16 stay in force and are not repeated). This model covers only what slice 2 adds: who may send (assignment), the assignment write paths, and a push channel to the browser.

Facts used (read on `origin/develop` `189941b7`):
- Dashboard users are Supabase Auth users; `getTenantContext()` (`src/infrastructure/supabase/guards/tenant-guard.ts`) resolves `{userId, restaurantId, role}` from `user_tenants` and the `x-tenant-id` cookie. `user_tenants.role` is `admin | staff` only, and the inbox admits both (`INBOX_ROLES`, `src/app/api/dashboard/inbox/inbox-http.ts:23`).
- Server code uses the service-role client, so RLS is not a backstop on server paths; app-level scoping is the guard (memory: authorize by scoped query).
- The browser already subscribes to Supabase Realtime `postgres_changes` on `events` with the anon key plus the user's session (`src/lib/supabase-broadcast.ts`), and tenant tables carry the RLS policy `restaurant_id IN (SELECT user_restaurant_ids())` (migration 011).
- Bot and agent replies are sent from the worker process, not the web process.
- Prod Redis is passwordless and shared by 17 sites on the box (memory: prod runtime facts).

## Assets
- A1 The right to send WhatsApp messages as the restaurant to a diner (now narrowed to the assignee).
- A2 Assignment state per conversation, and its audit trail.
- A3 Inbox users of a restaurant (ids and display names) offered in the reassign picker.
- A4 The live-update stream: which conversations of which restaurant changed, and when.
- A5 Slice-1 assets (message bodies, phones, names) must not leak through A4.

## Trust Boundaries
- TB1 Browser → `/api/dashboard/inbox/*` (assign, reassign, unassign, send): authenticated staff of one restaurant; every input is untrusted (conversation id, target user id).
- TB2 Push channel → browser: whatever the browser receives must already be authorized for that user and restaurant.
- TB3 Web process and worker process → the channel's publisher: both emit change signals.
- TB4 If a Redis pub/sub hop is used: shared, passwordless Redis is not a trusted bus.

## STRIDE
| Cat | Threat | Disposition |
|---|---|---|
| S | A user of restaurant B forges a request (or a stale tab with a switched tenant cookie) to assign or send in restaurant A | R1 (scoped write), slice-1 R1 tenant guard |
| S | Forged live events (e.g. injected through shared Redis) | R6: events carry ids only and only trigger a tenant-checked refetch; a forged event can cause a refetch, never show data |
| T | Client sends an arbitrary `assigneeUserId` (another restaurant's user, a deleted user, a platform admin) | R2 |
| T | Non-assignee sends via API, bypassing the locked composer | R3 |
| T | Time-of-check / time-of-use: assignment changes between the check and the WhatsApp send | R3 (check and claim in one statement, before the provider call) |
| T | Two simultaneous claims both succeed | R4 |
| R | Assignment changes with no trace ("who took this diner?") | R5 |
| I | Event payload carries message text, phone or name to every subscribed tab | R6 |
| I | User receives events of a restaurant they don't belong to, or keep receiving after removal | R7 |
| I | Reassign picker exposes staff emails or users of other restaurants | R2 (picker returns id + display name of same-restaurant users only) |
| D | Event table grows without bound; event bursts (a campaign mirrors thousands of sends) flood tabs | R8 |
| D | Assignment ping-pong spam | Accepted (Open Risks): same-restaurant staff only, audited |
| E | Staff role elevates by assigning to self in a restaurant where inbox is off | R1: assignment routes reuse the slice-1 inbox switch check (`inbox_enabled_restaurants`) |
| E | Retry or template route skips the assignee check | R3 covers send text, send template, quick reply and retry |

## OWASP Top 10 Coverage (applicable categories only)
- A01 Broken Access Control: R1, R2, R3, R7.
- A04 Insecure Design (race on claim): R4.
- A05 Security Misconfiguration (Realtime publication / RLS on a new table): R7.
- A09 Logging & Monitoring Failures: R5.

## Secrets & PII
- No new secret. The browser keeps using the existing anon key plus user session; no service-role key reaches the client.
- New personal data: none collected. Staff display names are shown to colleagues of the same restaurant (existing processing for operating the restaurant's own service). The event stream holds conversation ids and event kinds only (R6), and its rows are deleted within 24 h (R8).
- PDPO (Cap. 486): DPP1 collection — no new collection, met. DPP2 retention — event rows ≤24 h (R8), assignment audit follows the existing audit retention, met. DPP3 use — staff names used only to show who handles a conversation, within purpose, met. DPP4 security — R1–R7. DPP5 openness — no change. DPP6 access/correction — no change. Part 6A direct marketing — not applicable (no new marketing). Cross-border — no new processor or region (Supabase, same project), not applicable.

## Auth & Authz
- Who may assign / reassign / unassign: an inbox user (`admin|staff`) of the current restaurant, with the inbox switched on for it. Target user must be an `admin|staff` of the same restaurant.
- Who may send: the assignee; or anyone when unassigned, in which case the send claims it (spec G3). Enforced server-side in one atomic step (R3), never by the UI alone.
- Read, resolve, reopen and mark read stay open to every inbox user of the restaurant (spec scope; unchanged from slice 1).
- Live updates: authorized per restaurant at the channel (R7), and the data itself is fetched through the slice-1 tenant-checked API.

## Supply Chain (new deps + scanner / native-audit result)
No new dependency is needed: `@supabase/supabase-js` and `@supabase/ssr` already ship and already do Realtime. R9 forbids adding one without a scan. Scanner not run (nothing new to scan); the plan's dev brief runs `scan_advisories.py` and `npm audit` if a dependency is added after all.

## Required Mitigations
| ID | Mitigation | Test that proves it | Phase |
|---|---|---|---|
| R1 | Assign, reassign and unassign routes use the slice-1 tenant guard and inbox switch; every write is a single SQL statement scoped by `restaurant_id = ctx.restaurantId` AND conversation id; a foreign or unknown conversation → 404, no change. | Route tests: user of B on A's conversation id → 404 and the row unchanged; inbox switched off → same refusal as slice-1 routes; no tenant → 401/403. | build |
| R2 | The target assignee must be a `user_tenants` row of the same restaurant with role `admin|staff`; otherwise 422 and no change. The picker API returns only `{userId, displayName}` of that restaurant's inbox users (no email). | Route tests: target in another restaurant → 422 and no change; target unknown → 422; picker response for A contains no B user and no `email` key. | build |
| R3 | Every staff send path (text, template, quick reply, retry) runs one atomic statement before calling the provider: claim-or-verify `UPDATE … SET assignee = me WHERE id = $c AND restaurant_id = $r AND (assignee IS NULL OR assignee = me) RETURNING …`. Zero rows → 409 `assigned_to_other` with the assignee's display name, no provider call, no outbound row, no handover change. | Route tests per path: assigned to X, Y sends → 409 and the fake provider received nothing; unassigned, Y sends → 200 and assignee = Y; reassigned between load and send → 409. | build |
| R4 | Concurrent claims (Assign to me or first reply) resolve to exactly one assignee via the same conditional update; the loser gets 409 with the winner's name. | Real-Postgres integration test: two parallel claims on one unassigned conversation → exactly one 200, one 409, one audit row, and for sends exactly one provider call. | build |
| R5 | Audit row (ids only: actor, restaurant, conversation, old assignee, new assignee) for assign, reassign, unassign and for the implicit claim by first reply. | Route tests assert exactly one audit row per action with those ids and no name or body. | build |
| R6 | Live events carry only `{restaurantId, conversationId, kind, at}` where `kind ∈ {message, status, assignment, state}`. No text, phone, name or message id. The client treats an event only as a cue to refetch through the slice-1 API. | Unit test on the event builder: input carrying a sentinel body, phone and name → event JSON contains none of them. Component test: an event for a conversation id the API does not return produces no new bubble or row. | build |
| R7 | The channel is authorized per restaurant at the server or database boundary, never by a client-side filter alone. If Supabase Realtime: the event table has RLS on with a SELECT policy `restaurant_id IN (SELECT user_restaurant_ids())` and no INSERT/UPDATE/DELETE policy for `anon` or `authenticated`; the client also filters by the current tenant. If SSE: the endpoint runs the tenant guard and the inbox switch, and emits only events of `ctx.restaurantId`. | Realtime: SQL test as an `authenticated` user of B → selecting A's event rows returns 0; as `anon` → 0; insert as `authenticated` → denied. SSE: route test, user of B receives no A event; no tenant → 401/403. Either: a user removed from `user_tenants` receives no further events (Realtime re-checks RLS per change; SSE stream closes at the next guard check ≤60 s). | build |
| R8 | Event storage is bounded: either one signal row per conversation (upserted, so it never grows beyond the conversation count) or append-only rows deleted after 24 h by `inbox-prune`. The client coalesces refetches to at most one list refetch and one thread refetch per second however many events arrive. Restaurants with the inbox off emit no event. | Integration: 50 changes to one conversation leave exactly one signal row (or: rows >24 h removed by the prune run). Hook test: 100 events within 1 s → ≤2 list refetches. Integration: a write for a restaurant with the inbox off emits no signal. | build |
| R9 | No new dependency, unless the dev brief records a clean `scan_advisories.py` and `npm audit` for it. | Gate: `package.json` diff empty, or the scan output is in the handoff evidence. | build |
| R10 | Shared Redis is never the authorization boundary: if a pub/sub hop is used, its payload is the R6 event only and subscribers re-derive authorization (R7). | Code review item; unit test that the SSE emitter drops an event whose `restaurantId` ≠ the stream's tenant. | build |

## Open Risks & Acceptance (risks not mitigated, who owns acceptance)
- Assignment ping-pong between colleagues of one restaurant (no rate limit on assign). Low impact, audited. Owner: Xavier (default accept).
- Supabase Realtime concurrency limit of the plan tier: the pilot is one restaurant, well under any limit. Revisit before switching the inbox on for many restaurants. Owner: Xavier.
- Local `supabase start` runs without realtime (memory: no browser env for DB features), so the Realtime path's end-to-end proof is on a target environment, not local; R7's SQL test runs locally. Owner: dev, recorded in the handoff.

## Verdict: CONDITIONAL

## Required Changes (if BLOCKED/CONDITIONAL)
- The plan picks the transport (Supabase Realtime on a PII-free event table, recommended; or SSE) and maps every R-id to a work item; the `dev` acceptance suite has a test per R-id as listed.
