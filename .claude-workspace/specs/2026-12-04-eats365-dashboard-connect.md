---
id: specs/2026-12-04-eats365-dashboard-connect
type: spec
author: main
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [kanban:EATS-002, specs/2026-12-03-eats365-crm-p1, plans/2026-12-03-eats365-roadmap, threats/2026-12-04-eats365-dashboard-connect]
---

# PRD: Restaurant connects Eats365 from the dashboard (EATS-002, P2 slice 1)

## Problem Statement

Owner, 2026-12-04: "once the verifier process is completed then move on to next phase", default slice 1 first ("Eats365 card on the dashboard"). Today a restaurant's Eats365 SID and Key exist only when a developer runs `scripts/eats365-crm-setup.ts` on a Mac against local Supabase. A real restaurant needs to create, see and replace them itself.

**Learn-question (POC):** can a restaurant admin connect Eats365 without our help, i.e. get a SID and Key from the dashboard that the Eats365 POS accepts? From: the owner acting as a restaurant admin, then one pilot restaurant. Where: `/dashboard/integrations` on the app, and the Eats365 test center / sandbox POS.

## User Stories

### Story 1: "Eats365 card on the dashboard: create, show the key once, rotate, SID"
- **AC-1** Given a restaurant admin on `/dashboard/integrations`, when they choose "Connect Eats365" and name it (e.g. the outlet), then an Eats365 integration is created for their restaurant and a one-time panel shows its **SID**, its **Key** and the **CRM host URL** to give Eats365, each with a copy button. After the panel is closed the Key is never shown again, anywhere.
- **AC-2** Given an Eats365 integration, its detail page shows the SID, the host URL, the Key's last 4 characters, status (active / inactive) and when the Key was last replaced. It does not show the generic webhook-secret, welcome-template, consent or outbound-webhook cards, which don't apply to Eats365.
- **AC-3** Given an admin on that page, when they choose "Replace key" and confirm, then a new Key is shown once and the old Key stops working immediately (POS calls with it answer 401).
- **AC-4** Given an admin, when they switch the integration off, POS calls with its SID answer 401; switching it on again restores them with the same Key.
- **AC-5** Given a non-admin staff user, they can see the Eats365 integration (SID, host URL, last 4, status) but cannot create, replace the key or switch it on/off; the controls are absent and the API refuses with 403. No route other than these creates an Eats365 integration or sets its key.

## UI Feedback States

| Action | Success | Warning | Rejected |
|---|---|---|---|
| Connect Eats365 | One-time panel: SID, Key, host URL, copy buttons, "I've saved the key" to close | Closing without copying: confirm "The key won't be shown again" | Name missing: inline error. Server error: "Couldn't connect Eats365, try again" |
| Replace key | One-time panel with the new Key | Confirm step: "The POS stops working until you enter the new key in Eats365" | Server error message; old key still works |
| Switch off / on | Status badge changes | Confirm before switching off: "The POS can't find members until you switch it back on" | Server error message; status unchanged |
| Non-admin view | Read-only card | none | API 403 if called directly |

## Scope

**In:** a "Connect Eats365" entry on the integrations list (admin only); the Eats365 detail card (SID, host URL, last 4, status, key replaced at); replace key; switch on/off; zh-HK and en copy; the existing generic create route refuses `provider: eats365` and client-supplied credentials.

**Out:** POS terms on reward/coupon forms (slice 2), production deploy and certification (slice 3), stamps, POS bill lists, WhatsApp after a bill, per-restaurant earning rules.

## Explicitly Not Handled

- Deleting an Eats365 integration (switch off instead; delete stays the generic admin delete if it already exists).
- Showing POS bills or redemptions on this page (slice 5).
- Several Eats365 projects per app (booking, P3).
- Telling Eats365 the SID/Key automatically; the restaurant or Eats365 enters them.

## Open Questions

1. Where does a live restaurant enter the SID and Key: its own Eats365 back office, or does Eats365 staff enter them after certification? Ask Eats365; the panel's help text depends on it.
2. Host URL to show: the production host `https://app.ohmyclient.io/api/integrations/eats365` (as entered in the portal). Confirm Eats365 appends `/member/query` etc. to it.
3. One Eats365 integration per outlet: is the Sid per Eats365 store, so a group with 3 outlets needs 3 integrations? P2 allows several, each named.
