---
id: artifacts/2026-12-04-eats365-p2-connect-impl
type: artifact
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-04-eats365-dashboard-connect, threats/2026-12-04-eats365-dashboard-connect, plans/2026-12-04-eats365-dashboard-connect, kanban:EATS-002]
---

# EATS-002 P2 slice 1: implementation note

Stage: POC (`WT_STAGE=poc` in this worktree). Branch `feature/eats365-p2-dashboard-connect` from f05fbad1.

## Files Changed

| file | purpose |
|---|---|
| `src/application/eats365-crm/credentials.ts` (new) | credentials shape `{key_sha256, key_last4, key_rotated_at}` + reader (plan step 1) |
| `src/application/eats365-crm/host-url.ts` (new) | `EATS365_CRM_PUBLIC_BASE_URL`, default `https://app.ohmyclient.io/api/integrations/eats365` (step 4) |
| `src/application/eats365-crm/connection.ts` (new) | `connectEats365`, `rotateEats365Key`, `setEats365Status`: scoped by restaurant + provider, audited (R3 R4 R5) |
| `src/application/eats365-crm/create-integration.ts` | writes the new credentials shape |
| `src/app/api/dashboard/pos-integrations/eats365/route.ts` (new) | admin create, 201 `{data:{sid,key,hostUrl}}`, no-store (R1 R2) |
| `src/app/api/dashboard/pos-integrations/[id]/eats365/rotate-key/route.ts` (new) | admin replace key, no-store, 404 cross-restaurant (R1-R4) |
| `src/app/api/dashboard/pos-integrations/[id]/eats365/status/route.ts` (new) | admin on/off (R1 R3 R4) |
| `src/app/api/dashboard/pos-integrations/route.ts` | generic create refuses `provider: eats365` and any `credentials` (R1) |
| `src/app/api/dashboard/pos-integrations/[id]/route.ts` | generic PATCH refuses `credentials` and `status` on eats365 rows (R1) |
| `src/application/configure-pos-integration.ts` | generic create no longer accepts `credentials` (orphan after the route change) |
| `src/application/dtos/public-integration.ts` | eats365 rows add `eats365: {keyLast4, keyRotatedAt, hostUrl}`; other rows unchanged (R2) |
| `src/hooks/eats365-client.ts` (new), `src/hooks/integrations-client.ts` | fetch helpers (`cache: no-store`); `PublicIntegration.eats365?` |
| `src/components/dashboard/integrations/eats365-key-reveal.tsx` (new) | one-time SID/Key/host URL panel, confirm before closing an uncopied key |
| `src/components/dashboard/integrations/eats365-connect.tsx` (new) | Connect Eats365 on the list (name, connect, reveal) |
| `src/components/dashboard/integrations/eats365-connection-card.tsx` (new) | detail card: SID, host URL, last 4, replaced-at, status; replace key / on-off for admins |
| `src/components/dashboard/integrations/integration-list.tsx` | `connectEats365` slot, admins only |
| `src/app/dashboard/integrations/[id]/page.tsx` | eats365 rows render header + Eats365 card only (AC-2) |
| `src/messages/{en,zh-HK}.json`, `src/messages/__tests__/integrations-i18n-keys.test.ts` | `integrations.eats365.*` (39 keys); the pin test now tracks nested keys by leaf path |
| `.env.example` | `EATS365_CRM_PUBLIC_BASE_URL` |

## Components
Reused: `Card`, `Button`, `Input`, `Badge`, `IntegrationDetailHeader`, the amber show-once callout of `inbound-credentials-card`, the render-tree test utils. New: the three components above, each a pure `*View` plus a container (repo has no jsdom).

## Hooks & State
Local `useState` only, matching the integrations area. `useEats365Reveal` holds the key in memory until the panel closes. The list reloads only after the panel closes (its reload unmounts the panel). A status change calls the page's `mutate()` so the header badge follows.

## Key Decisions
- Activity log for R5 = `integration_settings_audit` (field-level, has `actor_user_id`); field `eats365_key` stores old/new last 4, `status` stores old/new. The Activity tab (member jobs) does not show it; no UI for it in this slice.
- Generic PATCH also refuses `status` on eats365 rows, not only `credentials`: threat R1 says only dedicated routes change its status, and the dedicated route is the one that audits.
- A failed audit write after a committed rotate is logged (`eats365.audit_failed`, no key) and the new key is still returned: losing the key would leave the till dead.
- Rotate replaces the whole credentials document in one UPDATE (atomic; old hash gone on commit). Two concurrent rotates: last writer wins and the other admin's shown key is dead (they rotate again). Accepted for POC.
- The detail card's status uses `common.active/inactive` so it matches the header badge.
- Help text stays generic about where the SID/Key go (spec Open Question 1).
- Integrations made before this slice have no `key_last4`: the card shows "Not shown" / "—".

## Tests
AC-1 command: 32 files, 355 passed, 49 skipped (DB-gated P1 suites). New: connection (9, in-memory table read by the real `authenticateEats365`), host-url (2), three new route files (12), generic route additions (7), three view files (15). Red logs: `tests/evidence/2026-12-04-eats365-p2-connect/ac1-red-*.log`.

## Design Gate
`impeccable detect --json` on the five changed UI files: exit 0, 0 findings (`design-detector.log`). Rendered pass not run (routes need a session). Layout audit desktop 0 blocking; mobile 390 two input-clip findings downgraded (read-only inputs scroll, Copy gives the full value) (`layout-audit.md`).

## Visual Verification Hand-off
Entry path: sidebar 整合 / Integrations → "Connect Eats365" (admin) → name → Connect → panel → "I've saved the key" → row → detail card. Screenshots 01-09 in the evidence folder, Key redacted.

## Review Hand-off
- R2 at the edge: the key is in the create/rotate response bodies only; check nothing caches them (`no-store` both ways).
- The DTO adds `eats365` only for eats365 rows; existing allowlist tests for other providers are unchanged.
- `scripts/eats365-crm-setup.ts` still creates integrations without an audit row (local dev tool).

## Deferred / Tech Debt
- `eats365-connection-card.tsx` is 182 lines (target 150); split AdminControls out if it grows.
- No audit UI; no e2e spec (repo has no Playwright).
- Mobile: long SID/URL scroll inside the inputs.
