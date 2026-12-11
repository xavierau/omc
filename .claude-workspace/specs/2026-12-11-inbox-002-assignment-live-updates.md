---
id: specs/2026-12-11-inbox-002-assignment-live-updates
type: spec
author: main
created: 2026-12-11
status: active
supersedes: null
superseded_by: null
related: [kanban:INBOX-002, kanban:INBOX-001, kanban:INBOX-003, specs/2026-12-09-inbox-001-operator-inbox, deploys/2026-12-10-inbox-001-pilot-release]
---

# PRD: Restaurant WhatsApp inbox, slice 2: assignment and live updates (INBOX-002)

**Stage:** POC. **Base:** `origin/develop` `189941b7` (INBOX-001 slice 1 released to prod 2026-12-10, `8481b9b3`, switched on for OhMyClient `2e578557…` only).

**Learn-question.** When more than one staff member works the inbox, does assignment stop two people answering the same diner (or nobody answering), and do live updates let staff work it without reloading? We learn this from the pilot restaurant's staff at `/dashboard/inbox`.

**Ask (owner 2026-12-09, INBOX-001 card):** "Slice 2 assignment+SSE". The INBOX-001 spec lists it under Future as "assignment and SSE realtime (ebclub's `inbox-event-hub`)" and lists under Out "assignment, reassignment and the locked composer" and "push realtime". This spec covers exactly those three things.

**Source to port from.** ebclub EB-020 (`/Users/xavierau/code/js/ebclub`, branch `feature/eb-020-inbox`, spec `specs/2026-12-04-eb-020-inbox.md`): F4 "any operator admin can assign to self, reassign and unassign; only the assignee replies", AC9 "non-assignees see a locked composer with 'Assign to me'", views Mine and Unassigned.

## Defaults set here (reversible; the owner may override at the scope check)
- **G1 Who may assign.** Any user with inbox access in the restaurant (tenant `admin` or `staff`, as slice 1) may assign to self, reassign to another inbox user of the same restaurant, or unassign. No admin-only step.
- **G2 Only the assignee sends.** Text, template, quick reply and retry are refused server-side for anyone but the assignee.
- **G3 Replying to an unassigned conversation assigns it to the sender.** The composer of an unassigned conversation is open to everyone; the first send claims it (one click fewer than "Assign to me, then type"). A conversation assigned to someone else is locked.
- **G4 Assignment survives resolve and reopen.** Resolving keeps the assignee; a later diner message reopens it with the same assignee. Handover (slice 1 O1/F1/F2) is unchanged by assignment.
- **G5 Live means "within about 3 seconds".** The open list and the open thread show a new inbound message, a staff or bot send, a delivery status change and an assignment change without a reload. The slice-1 10 s polling stays as the fallback when the live connection is down.
- **G6 Unread stays per restaurant** (slice 1 F6). No per-user read state.

## User Stories

### S1 Assign a conversation ("assignment", "reassignment and the locked composer")
- **AC-1** Given an inbox user of restaurant A on an unassigned or other-assigned conversation, when they choose Assign to me, then they become the assignee; the thread header and the list row show their name; an audit row (ids only) records old and new assignee.
- **AC-2** Given the assignee or any inbox user of restaurant A, when they reassign the conversation to another inbox user of restaurant A, or unassign it, then the assignee changes accordingly and is audited. Reassigning to a user who is not an inbox user of restaurant A is refused (no change).
- **AC-3** Given a conversation assigned to user X, when user Y (not X) sends text, a template, a quick reply or a retry through the API, then it is refused with no WhatsApp send, and Y's composer shows the locked state naming X with an Assign to me action. Given an unassigned conversation, when Y sends, then the message goes out and Y becomes the assignee (G3).
- **AC-4** Given two users who assign or first-reply to the same conversation at the same moment, then exactly one becomes the assignee; the other gets "already assigned to <name>" and their send is not made.
- **AC-5** The list has views **Mine** and **Unassigned** next to the slice-1 views, and every assignment read and write stays inside the user's restaurant (slice 1 AC-4 holds for assignment: a user of restaurant B never sees, sets or is offered a restaurant-A conversation or user).

### S2 Live updates ("SSE realtime", "push realtime")
- **AC-6** Given a user with the inbox list open, when a diner message arrives, a bot or staff message is sent, a delivery status changes or an assignment changes in their restaurant, then the list (order, unread badge, preview, assignee chip) reflects it within about 3 s without a reload.
- **AC-7** Given a user with a thread open, when any of the AC-6 events happens in that conversation, then the thread shows it within about 3 s (new bubble, tick change, locked/unlocked composer), without losing a draft being typed.
- **AC-8** No live event carries message text, phone numbers or names; a client learns only that a conversation of its own restaurant changed and fetches through the existing tenant-checked API. A user never receives events for another restaurant.
- **AC-9** Given the live connection drops, then the page falls back to 10 s polling and says it is reconnecting; when it reconnects, it catches up with one refetch and no duplicate bubbles.

## UI Feedback States
| Action / event | Success | Warning | Rejected |
|---|---|---|---|
| Assign to me | header and row show "Assigned to you"; composer unlocks | — | "Already assigned to <name>" (lost the race); state refreshed |
| Reassign (pick a user) | header and row show the new assignee; own composer locks if it was mine | — | "Couldn't reassign" with retry (user not in this restaurant, or failed) |
| Unassign | header shows "Unassigned"; composer open to all (G3) | — | "Couldn't unassign" with retry |
| Send on an unassigned conversation | message bubble as slice 1; header now "Assigned to you" | — | "Already assigned to <name>"; draft kept, composer locks |
| Open a conversation assigned to someone else | — | locked composer: "Assigned to <name>" + Assign to me | — |
| Live event arrives | list/thread update in place; draft untouched | — | — |
| Live connection lost | — | banner "Reconnecting… updates every 10 s" until back | — |
| Mine / Unassigned view empty | empty state per view | — | — |

Test ids per `rules/frontend-testing.md` (`inbox-assign-me`, `inbox-assignee-chip-<id>`, `inbox-composer-locked`, `inbox-live-status`, …), fixed in the plan.

## Scope
- **In:** assign to self, reassign, unassign (G1); assignee-only sending (G2, G3) with a race-safe claim; Mine and Unassigned views; assignee shown in the list and thread; audit of assignment changes; live updates for list and thread with polling fallback; zh-HK and en strings.
- **Out:** media (INBOX-003); notifications of an assignment (push, email, WhatsApp) to the assignee; auto-assignment rules (round-robin, by load); per-user unread; typing indicators and presence; Business App echoes.
- **Future:** INBOX-003 inbound images and voice notes (blocked on this slice).

## Explicitly Not Handled
- A staff user removed from the restaurant while still assignee: the conversation stays assigned to them until someone reassigns it (anyone can, G1).
- Assignment history view in the UI (the audit rows exist; no screen).
- Bulk assign or reassign of many conversations.
- Live updates of the sidebar unread badge on pages other than the inbox (it keeps its slice-1 refresh).
- A second browser tab of the same user getting a different view: both get the same events.

## Open Questions
1. **Learning needs a second staff member.** The pilot is OhMyClient, our own restaurant, and as of 2026-12-11 it has no inbox rows and the staff checks S1–S6 of slice 1 are not run. Assignment teaches nothing with one person. Do we add a second staff login on OhMyClient for the walk, or switch the inbox on for a real restaurant with two or more staff after this ships? (must answer before release, not before build)
2. **G3 versus ebclub.** ebclub locks the composer for everyone until someone presses Assign to me; G3 lets the first reply claim it. Keep G3? (default: G3)
3. **Transport.** "SSE" is the owner's word from the ebclub port. OMC already pushes dashboard events through Supabase Realtime (`src/lib/supabase-broadcast.ts`), and the bot and agent send from the worker process, not the web process, so an in-process hub like ebclub's would miss worker-side sends. Plan decides the transport; the behaviour above (AC-6..AC-9) is the contract either way.

## Dependencies & Risks
- Needs a threat-model pass before the plan: it changes who may send (authorization) and adds a push channel that must never cross restaurants (AC-8).
- Slice 1's own staff checks (S1–S6 in `deploys/2026-12-10-inbox-001-pilot-release`) are still not run; a slice-1 defect found there lands before or with this slice.
