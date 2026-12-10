---
id: threats/2026-12-09-inbox-001-operator-inbox
type: threat-model
author: main
date: 2026-12-09
related: [kanban:INBOX-001, specs/2026-12-09-inbox-001-operator-inbox, plans/2026-12-09-inbox-001-operator-inbox]
status: active
---

# Threat Model: INBOX-001 restaurant WhatsApp inbox, slice 1

**Scope:** spec `specs/2026-12-09-inbox-001-operator-inbox`. Slice 1 adds:
- storage of every diner message to and from each restaurant's number;
- a per-restaurant staff inbox (read, text reply, template, retry, read, resolve, reopen);
- handover that silences every bot reply;
- encryption at rest;
- retention for the inbox and for `whatsapp_messages`.

There is no media, no assignment and no realtime. Adapted from ebclub's EB-020 threat model (R1–R15). The new dimension is multi-tenancy: one deployment serves many restaurants, so cross-tenant disclosure is the top risk.

This repo is public. The artifact names secrets and tables, never values.

## Assets
- **Diner message bodies.** These are free text and can hold allergy, health, ID or payment details. They are the most sensitive data in OMC.
- **Diner phone numbers, WhatsApp profile names and member status,** per restaurant.
- **Each restaurant's sending capability** (Kapso and WABA) and its quality rating.
- **`INBOX_ENCRYPTION_KEY`,** plus previous keys.
- **The audit trail** of staff actions.

## Trust Boundaries
- **TB1 Kapso → `/api/webhooks/whatsapp`:** public, signature-verified (existing). The restaurant is resolved from the receiving `phone_number_id` (existing).
- **TB2 App → Kapso send API:** a per-restaurant credential (existing).
- **TB3 Staff browser → `/dashboard/inbox` and `/api/dashboard/inbox/*`:** Supabase session, tenant context from `getTenantContext()`.
- **TB4 App → Supabase:** service role for the new tables; app-level tenant checks are the only guard.

## STRIDE
- **Spoofing (HIGH).** These callers must not reach inbox routes: users of another restaurant, users with no tenant, anonymous callers, and the anon or authenticated Supabase keys querying the new tables directly → R1, R2. A forged webhook is stopped by the existing signature check; R4 adds dedupe.
- **Tampering (MEDIUM).**
  - Staff-supplied template variables reaching Kapso payloads → R7.
  - Stored XSS via diner text or contact names → R8.
  - A status replay moving a status backwards → R5.
  - A cross-site POST from another origin → R1.
- **Repudiation (MEDIUM).** Who sent, retried, resolved or reopened what → R11.
- **Information disclosure (CRITICAL for cross-tenant, HIGH otherwise).**
  - **a. Cross-tenant:** restaurant A reads, counts or acts on restaurant B's conversation, through an id taken from a URL, the unread badge or a list query missing its tenant filter → R1, R2.
  - **b. Plaintext at rest:** bodies in plaintext at rest, in logs, error strings or `whatsapp_messages.content_preview` → R3, R10.
  - **c. Retention:** data kept beyond its purpose → R12.
  - **d. Raw payloads:** raw webhook payloads stored anywhere with the text → O1.
- **Denial of service (MEDIUM).** Unbounded list and thread queries → R13. Staff send storms that lower a restaurant's quality rating → R14.
- **Elevation of privilege (MEDIUM).**
  - Free text sent outside the 24 h window → R14.
  - Marketing templates sent to diners without consent, or any template to an opted-out diner → R15.
  - A bot reply sent while the conversation is handed over (the owner's O1 rule) → R6.

## OWASP Top 10 Coverage (applicable categories only)
- **A01 Broken access control:** R1, R2.
- **A02 Cryptographic failures:** R3.
- **A03 Injection / XSS:** R7, R8.
- **A04 Insecure design:** R4, R5, R6, R14, R15.
- **A05 Security misconfiguration:** R2, R3 (fail closed), R16.
- **A09 Logging failures:** R10, R11.

## Secrets & PII
- **New secret:** `INBOX_ENCRYPTION_KEY` (32 bytes, base64), with optional `INBOX_ENCRYPTION_PREVIOUS_KEYS`.
  - Code, `.env.example` and the deploy env notes carry the names only.
  - Tests generate a random key at runtime.
  - The prod value is set on the Forge site env by the deploy brief, never printed.
- **PDPO (Cap. 486).** In OMC the restaurant is the data user and OMC is its processor.
  - **DPP1, purpose:** met. Diners write to the restaurant to be answered, and storing the message to answer it is within that purpose.
  - **DPP2, retention:** met by R12. Bodies are purged at 90 days, conversations deleted at 12 months, and `whatsapp_messages` text and raw payloads purged at 90 days.
  - **DPP3, use:** met. Staff read messages only to answer them. The inbox makes no marketing use of the content and adds no new LLM processing; the existing AI agent path is unchanged.
  - **DPP4, security:** met once R1–R3, R7, R8 and R10 are in place.
  - **DPP5, openness:** a gap at the restaurant level. Each restaurant's privacy notice should say that staff read WhatsApp messages → O2.
  - **DPP6, access and correction:** not in slice 1 (no DSAR tooling exists in OMC) → O3.
  - **Part 6A (direct marketing):** met by R15.
  - **Cross-border:** nothing new. Content already transits Kapso and Meta.

## Auth & Authz
- **Every inbox page and route:**
  - `getTenantContext()`; roles `admin` and `staff` of the current restaurant;
  - every query scoped by `restaurant_id` in the WHERE clause (find-by-id-for-restaurant), never fetched and then compared;
  - a foreign or unknown id answers 404;
  - `Cache-Control: no-store`.
- **Platform admins** get no inbox access in slice 1.
- **State-changing routes:** POST only, `Content-Type: application/json` required (a cross-site form cannot send it without a preflight), body validated with zod.
- **New tables:** RLS enabled with no policies for `anon` or `authenticated`; service role only (the OMC 082/083 pattern).

## Supply Chain (new deps + scanner / native-audit result)
- **No new dependency is planned:** AES-GCM comes from `node:crypto`, validation from the installed `zod`. Any new dependency is escalated to the main thread, which runs the `supply-chain-guard` scanner and `npm audit` before it is added.
- **No scan was run** for this artifact because the lockfile does not change.

## Required Mitigations
| ID | Mitigation | Test that proves it | Phase |
|---|---|---|---|
| R1 | Every `/api/dashboard/inbox/*` route and `/dashboard/inbox`: tenant guard (admin or staff of the current restaurant); queries scoped by `restaurant_id` in SQL; a foreign or unknown id → 404; no tenant → 401/redirect; `no-store`; POST requires a JSON content type. | Route tests per route: user of restaurant B with A's conversation id → 404 and no write; anonymous → 401; a non-JSON POST → 415. The unread count for B excludes A's rows. Page test: no session → redirect to login. | W2 |
| R2 | New tables `inbox_conversations` and `inbox_messages` have RLS enabled and no anon/authenticated policies. Conversation uniqueness is on (`restaurant_id`, `phone_e164`); a message's `restaurant_id` must equal its conversation's (FK on the composite or a CHECK via trigger). | Integration on the test stack: anon and authenticated clients get 0 rows or an error; inserting a message whose restaurant differs from its conversation's → error; the same phone at two restaurants → two conversations. | W1 |
| R3 | Bodies are encrypted with AES-256-GCM under `INBOX_ENCRYPTION_KEY` (random IV per value, key id stored, previous keys decrypt). No plaintext body column. Missing or invalid key → inbox routes 503 `inbox_unavailable`, ingest stores the row without a body, and the bot and webhook are unaffected. Never a plaintext fallback. | Unit: round trip; tamper → error; previous-key decrypt. Integration: a raw select of `inbox_messages` after ingesting a sentinel text does not contain it; with the key unset the webhook returns 200, a row exists with a null body, and the route returns 503. | W1 |
| R4 | Ingest processes every entry, change and message in a POST. Dedupe on unique (`restaurant_id`, `provider_message_id`). Conversation find-or-create is safe under concurrency (upsert). Timestamps only move forward; a future timestamp is clamped to now. | Integration: one POST with 2 messages and 1 status → 2 rows and the status applied; the same POST twice → no new rows; two parallel first messages from one phone → one conversation. | W1 |
| R5 | Status updates are forward-only (sent < delivered < read). `failed` applies unless the message is already failed. The error is stored as code plus title, ≤200 chars. | Unit on the rule. Integration: read then delivered → stays read. | W1 |
| R6 | Handover gate: one domain function `botReplySilenced(conversation)` checked once at the top of `routeMessage`, after the inbound row is stored and the window is bumped, before any route. While handover is set, no route sends a reply. STOP and opt-out are still recorded (consent write) without a reply. A lookup error logs and lets the bot reply (accepted, O4). | Integration over `routeMessage` with handover set, for free text, JOIN, CLAIM, a button tap, a Flow reply, a booking code and an image: zero calls on the messaging port. STOP writes the consent row and sends nothing. After resolve, free text gets the normal reply. | W1 |
| R7 | Staff inputs validated server-side: text 1–4096 chars; template variables non-empty, with no newline or tab and ≤4 consecutive spaces, and the count equals the template's; the template must be APPROVED and belong to the current restaurant. | Route tests for each rejection: 422 with a code; another restaurant's template id → 404. | W2 |
| R8 | All message text and contact names render as React text: no `dangerouslySetInnerHTML`, no auto-linking. | Component test: `<img src=x onerror=…>` and `javascript:alert(1)` render literally, and no `<img>` or anchor is created. | W2 |
| R9 | Automated outbound mirroring happens in one place: a decorator on the messaging and template ports that records every successful automated send to the (restaurant, phone) conversation. A mirroring failure never fails the send. | Unit: decorator records on success and does not throw when the recorder fails. Integration: a command reply, the fallback menu and a campaign send each appear in the thread as automated. | W1 |
| R10 | No plaintext body in logs, error messages, audit metadata or `whatsapp_messages.content_preview` for staff sends; `content_preview` stores `[staff message]` or the template name. | Log-capture test over ingest, staff send and status: the sentinel body and phone are absent. Integration: after a staff text send, `content_preview` lacks the sentinel. | W1, W2 |
| R11 | Audit row (ids only: actor, restaurant, conversation, message) for send text, send template, send failed, retry, resolve, reopen. | Route tests assert exactly one audit row per action with those ids. | W2 |
| R12 | Daily sweep `inbox-prune`: nulls inbox bodies after 90 days and deletes conversations 12 months after the last message; nulls `whatsapp_messages.content_preview` and raw payload columns after 90 days, keeping status and metadata. It is a real Forge Scheduled Job calling the cron route with the cron secret. | Integration with backdated rows: purged and deleted as stated, fresh rows untouched. Cron route: wrong secret → 401. Deploy evidence: the Forge job is listed and its first run is logged. | W1 (code), deploy brief (Forge job) |
| R13 | The list does not load every message (denormalised last-message fields). The thread is paginated (latest 50, then load older). List p95 ≤300 ms with 1,000 conversations × 20 messages for one restaurant on the test stack. | Perf integration test with that budget. | W2 |
| R14 | Free text is sent only while the window is open (`conversation_windows`, existing). Error 131047 maps to `window_closed`. Staff sends are limited to 30 per minute per user (429). Retry is claimed atomically, so a double click or two tabs send once. | Unit on the window check. Route tests: closed window → 422 `window_closed`; 131047 → `window_closed`; the 31st send in a minute → 429; two concurrent retries → one provider call. | W2 |
| R15 | Templates from the inbox: refused (422) to a phone whose consent is `opted_out`; MARKETING-category templates refused unless the diner has an `opted_in` marketing consent; UTILITY is allowed. | Route tests: opted-out → 422; marketing template without consent → 422; utility → 200. | W2 |
| R16 | Tests never reach Kapso: the inbox tests run against the fake provider, asserted in the test setup. | The setup throws if the provider resolves to anything but the fake. | W1, W2 |

## Open Risks & Acceptance (risks not mitigated, who owns acceptance)
- **O1 Payload snapshots.** `whatsapp_messages` raw payload columns hold send and status payloads in plaintext until the 90-day purge (R12). The existing `processed_webhooks` stores ids only, and the dev confirms that. Accepted for the pilot. Owner: Xavier.
- **O2 DPP5 openness** is each restaurant's notice to its diners. OMC should provide suggested wording in onboarding. Owner: Xavier; not tracked yet.
- **O3 DPP6 access requests.** OMC has no DSAR tooling, and inbox data adds to that gap. Owner: Xavier; candidate kanban card.
- **O4 Handover lookup failure.** If the handover lookup fails, the bot replies (availability over the O1 rule), and the error is logged. Accepted because such a lookup failure means the database is failing and most routes fail anyway. Owner: Xavier.
- **O5 Staff see full phone numbers** in the inbox; they need them to recognise diners. Accepted. Owner: Xavier.

## Verdict: CONDITIONAL
Approved once the plan maps R1–R16 to work items and each dev brief carries its R-ids as acceptance items.

## Required Changes (if BLOCKED/CONDITIONAL)
- R1–R16 go into the W1 and W2 briefs as listed in the Phase column.
- The deploy brief carries the R12 Forge job and the `INBOX_ENCRYPTION_KEY` env setup.
