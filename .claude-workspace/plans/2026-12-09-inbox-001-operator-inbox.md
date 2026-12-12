---
id: plans/2026-12-09-inbox-001-operator-inbox
type: plan
author: main
created: 2026-12-09
status: active
related: [kanban:INBOX-001, specs/2026-12-09-inbox-001-operator-inbox, threats/2026-12-09-inbox-001-operator-inbox]
---

# Plan: INBOX-001 restaurant WhatsApp inbox, slice 1

**Setup.**
- Worktree `../whatsapp-crm--inbox-001`, branch `feature/inbox-001-operator-inbox`, from `origin/develop` `7fc8a240`.
- One PR into develop: W1 opens it and W2 updates it. The two run sequentially, one `dev` at a time.
- Port source: ebclub `feature/eb-020-inbox` @ `4dd9c4f`, read with `git show`, never checked out.

## Task list
1. **W1 storage, ingest, handover, mirror, retention (backend). R2–R6, R9, R10 (ingest), R12, R16.**
   - **Migration 109** (or the next free number) for `inbox_conversations` (restaurant_id + phone unique, contact_name, unread_count, last_message_*, last_inbound_at, resolved_at/by, handoff_at/reason) and `inbox_messages` (kind in/out/system, body ciphertext + key id, purged_at, provider_message_id unique per restaurant, status, status_error, author_user_id, template_name, automated, retry claim), with RLS deny-all. Plus SQL functions for atomic record and mark-read.
   - **Domain** ported from ebclub `domain/inbox/`: keyring, reply-window, delivery-status, handoff, retention-policy, template-variables, quick-replies.
   - **Webhook** (`src/app/api/webhooks/whatsapp/route.ts` and `handlers.ts`):
     - store every inbound message before `routeMessage`;
     - apply statuses to inbox rows, forward only;
     - put the handover gate at the top of `routeMessage` (O1: every reply silenced; STOP still recorded);
     - add a handover keyword route;
     - make the agent's `handoff_to_staff` set handover.
   - **Mirror:** a decorator on the messaging and template ports, wired in `src/infrastructure/whatsapp/provider-factory.ts`, so every automated send appears in the thread.
   - **Cron:** `/api/cron/inbox-prune` (inbox plus `whatsapp_messages` text and raw columns).
   - **Config:** add `INBOX_ENCRYPTION_KEY` to `.env.example`.
2. **W2 API + UI. R1, R7, R8, R10, R11, R13, R14, R15.**
   - **API** `/api/dashboard/inbox/*`: list (views), detail with paged messages, send text, send template, retry, read, resolve, reopen, unread count, approved templates for the restaurant. All behind the tenant guard, scoped by `restaurant_id`, with audit rows.
   - **Page** `/dashboard/inbox`:
     - layout: list, thread and composer, with the template panel when the window is closed and quick replies;
     - banners for window closing or closed, awaiting staff and resolved;
     - every feedback state from the spec;
     - 10 s polling;
     - responsive at 1440, 1024 and 390;
     - test ids per `~/Code/.claude/rules/frontend-testing.md`.
   - **Wiring:** a sidebar entry with an unread badge (`src/components/dashboard/sidebar.tsx`), and i18n keys in zh-HK and en.
   - **Verification:** browser pass on the worktree app with seeded conversations, then `/code-review` (data and PII path).
3. **W3 deploy (separate brief, owner go).**
   - Release to prod with `INBOX_ENCRYPTION_KEY` on the Forge env and a Forge Scheduled Job for `inbox-prune` (R12).
   - Pilot restaurant walk-through per `~/Code/.claude/rules/client-ready.md`.

## Wiring checklist
- sidebar entry and badge
- route guard
- i18n in both locales
- cron route plus the Forge job
- env name in `.env.example`
- handover keywords seeded
- `testid-registry.md`
- kanban INBOX-001 moved to in_progress, then review
