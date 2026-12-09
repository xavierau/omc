---
id: plans/2026-12-04-eats365-dashboard-connect
type: plan
author: main
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-04-eats365-dashboard-connect, threats/2026-12-04-eats365-dashboard-connect, kanban:EATS-002]
---

# Plan: EATS-002 Eats365 connect card (POC task list)

Branch `feature/eats365-p2-dashboard-connect` from the P1 head (after r11), in the same worktree; PR into `develop` stacked on #259 (base = P1 branch until #259 merges).

1. Credentials shape: `credentials = { key_sha256, key_last4, key_rotated_at }` (no migration; jsonb). `createEats365Integration` writes last4 + rotated_at; add `rotateEats365Key(id, restaurantId, actorId)` and `setEats365Status(...)` in `src/application/eats365-crm/`, each scoped by restaurant and writing the activity log (R3, R5).
2. Routes (admin, `no-store`): `POST /api/dashboard/pos-integrations/eats365` (create, returns sid+key+hostUrl once), `POST …/[id]/eats365/rotate-key`, `POST …/[id]/eats365/status` (R1, R2, R4).
3. Generic routes: create refuses `provider: 'eats365'`; update refuses `credentials`/`provider` on eats365 rows; public DTO never carries `credentials` (check `toPublicIntegration`) and adds `eats365: { keyLast4, keyRotatedAt, hostUrl }` for eats365 rows (R1, R2).
4. Host URL from env `EATS365_CRM_PUBLIC_BASE_URL` (default `https://app.ohmyclient.io/api/integrations/eats365`), documented in `.env.example`.
5. UI: "Connect Eats365" button + name dialog on the integrations list (admin); one-time reveal panel (reuse the inbound-credentials show-once pattern); `Eats365ConnectionCard` on the detail page replacing the generic cards for eats365 rows; replace-key and on/off with confirm dialogs; read-only for staff. zh-HK + en strings. Test ids per `rules/frontend-testing.md`.
6. Evidence: route tests per R-id; one end-to-end on the local stack (create in the UI → curl P1 `/member/query` with the shown key 200 → rotate → old key 401, new 200 → off → 401); browser screenshots of the reveal panel and card in zh-HK and en.

Wiring: list-page button, detail-page branch on provider, i18n keys, env var, kanban EATS-002.
