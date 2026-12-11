---
id: plans/2026-12-11-inbox-002-assignment-live-updates
type: plan
author: main
created: 2026-12-11
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-11-inbox-002-assignment-live-updates, kanban:INBOX-002]
---

# Plan: Inbox slice 2, assignment and live updates (INBOX-002)

POC stage (≤10-line task list + wiring). Base `origin/develop` `189941b7`, branch `feature/inbox-002-assignment-live`, tree `../whatsapp-crm--inbox-002` (slot 16).

## Objective
Spec AC-1..AC-9 with threat mitigations R1..R10, reachable from the sidebar 收件箱 entry.

## Design decisions
- **D1 Assignee column.** `inbox_conversations.assigned_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL` plus `assigned_at`. Migration 115.
- **D2 One atomic claim.** A Postgres function `inbox_claim_conversation(p_restaurant, p_conversation, p_actor, p_mode)` (`mode`: `claim` = assign-to-me or send-claim, `verify` = already mine) runs the conditional UPDATE from threat R3/R4 and returns `{ok, assigneeId}`. REVOKE from anon and authenticated; service role only. Every staff send path (`sendStaffText`, `sendStaffTemplate`, quick reply via text, `retryStaffMessage`) calls it before the provider; reassign and unassign are scoped UPDATEs that check the target user in `user_tenants` (R2) in the same statement.
- **D3 Transport: Supabase Realtime, not SSE.** The bot and agent send from the worker, so an in-process hub misses them; Supabase Realtime is already used by the dashboard (`src/lib/supabase-broadcast.ts`) and needs no new dependency (R9). Signal table `inbox_live_signals (conversation_id PK, restaurant_id, kind, changed_at)`, RLS on, SELECT policy `restaurant_id IN (SELECT user_restaurant_ids())`, no write policy (R7), added to `supabase_realtime`. AFTER INSERT/UPDATE triggers on `inbox_messages` and `inbox_conversations` upsert the one row per conversation, so web and worker writes both signal with no app change and storage stays bounded (R8). The row holds ids and kind only (R6).
- **D4 Client.** A `useInboxLive(restaurantId)` hook subscribes with `filter: restaurant_id=eq.<current tenant>` and debounces: at most one list refetch and one thread refetch per second (R8). When the channel status is not SUBSCRIBED it shows the reconnecting state and keeps the slice-1 10 s poll (AC-9); on reconnect it refetches once. The thread merge keys bubbles by id, so a refetch never duplicates and never touches the composer draft (AC-7).
- **D5 Names.** The picker and chips reuse `staffNameLookup` (`src/infrastructure/supabase/repositories/inbox-staff-lookups.ts`); the picker returns `{userId, displayName}` only (R2).

## Subtasks
| ID | Work | Serves |
|---|---|---|
| W1 | Migration 115 (D1, D2 function, D3 table + RLS + publication + triggers); domain + application: assign/reassign/unassign use cases with audit (R5), claim in every send path (R3/R4), list views Mine and Unassigned, DTO assignee fields; routes `POST /api/dashboard/inbox/[id]/assign` (body `{userId|null}`, `me` shortcut) and `GET /api/dashboard/inbox/assignees`; tests per R1–R8 incl. real-Postgres claim race and RLS SQL tests | AC-1..AC-5, AC-8; R1–R8, R10 |
| W2 | UI: assignee chip in list rows and thread header, Assign to me, reassign picker, unassign, locked composer, 409 states, Mine/Unassigned view tabs, `useInboxLive` (D4) + reconnecting banner, zh-HK/en strings, test ids; local walk with two staff users on the slot DB (Realtime off locally → prove the poll fallback locally, Realtime on DEV or prod later) | AC-1..AC-7, AC-9; R6, R8 |
| W3 | Release (separate brief, after the owner names the tester, spec Open Question 1) | release |

## Integration Map
| Point | Subtask |
|---|---|
| Migration 115 in `supabase/migrations/` and the schema-contract test (memory: fakes hid schema mismatch) | W1 |
| Routes `assign`, `assignees` under `src/app/api/dashboard/inbox/` with the slice-1 guard + inbox switch | W1 |
| `StaffInboxDeps` wiring for claim, assign and names (`src/application/inbox/staff-inbox-deps.ts`) | W1 |
| Realtime publication + RLS on `inbox_live_signals` | W1 |
| View tabs and composer states in `src/components/dashboard/inbox/*`; `useInboxLive` used by `inbox-screen.tsx` | W2 |
| i18n keys in `src/messages/en.json` and `src/messages/zh-HK.json` (or the repo's message files) | W2 |
| Test ids `inbox-assign-me`, `inbox-assignee-chip-<id>`, `inbox-reassign-picker`, `inbox-unassign`, `inbox-composer-locked`, `inbox-view-mine`, `inbox-view-unassigned`, `inbox-live-status` | W2 |

## Acceptance Criteria
Spec AC-1..AC-9 and threat R1..R10, each with the test the threat model names. Reachable: sidebar 收件箱 → list → Mine/Unassigned → thread → assign → send, with two staff users.

## Performance Budgets
- Assign and claim: one SQL round trip; route p95 ≤200 ms on the test stack.
- Live: event to visible update ≤3 s (spec G5) on a target environment; list refetch keeps the slice-1 list budget (R13, p95 ≤300 ms).

## Out of Scope
Spec Out and Explicitly Not Handled, unchanged.

## Risks & Open Questions
- Realtime is excluded from local `supabase start`; the live path is proven on DEV Supabase or on prod at release (threat Open Risks). Local proves the poll fallback and the RLS SQL.
- Triggers fire on every inbox write including mirrored campaign sends; one upsert per write is cheap, and only inbox-enabled restaurants have inbox rows.
- Spec Open Question 1 (who tests with two staff) gates W3, not W1/W2.
