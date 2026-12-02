---
id: specs/2026-12-02-book-016-link-existing-stripe
type: spec
author: main
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [kanban:BOOK-016, kanban:BOOK-014, specs/2026-11-27-book-014-booking-deposits, threats/2026-12-02-book-016-link-existing-stripe]
---

# PRD: Link an existing Stripe account (BOOK-016)

## Problem Statement

Settings → Booking → Payments has one action, Connect Stripe, which always creates a new Standard
account (`createAccount` + onboarding link). A restaurant that already takes card payments with Stripe
must open a second account, re-verify and split its payouts.

- Owner 2026-11-28: "if the client already has a stripe account? we just go through the new client
  registration", then "how about integreate with client's exsiting account?". This item was ruled as
  the BOOK-014 follow-up.
- Owner 2026-12-02: "complete everything about deposit payment".

Stripe Connect Standard supports this through OAuth: the restaurant signs in to its own Stripe and
approves our platform. The dev confirms the current flow against Stripe's docs before building.

## User Stories

**Story 1** ("integreate with client's exsiting account"): as a restaurant admin who already uses
Stripe, I want to link that account, so deposits land in the Stripe account I already have.

- **AC-1:**
  - Given a restaurant admin on Settings → Booking with no active payment account.
  - Then Payments offers two actions: **Create a Stripe account** (today's flow, unchanged) and
    **Link my existing Stripe account**.
- **AC-2:**
  - When the admin chooses Link, they are sent to Stripe's sign-in and approve page for our platform.
  - After approving, they return to Settings → Booking.
  - The account is stored for that restaurant only, with the same record and status rules as a
    created account. Its status (Active / Restricted) shows as today.
  - Deposits then work through it on every channel exactly as with a created account.
- **AC-3:**
  - When the admin cancels on Stripe, or the return carries an error or an invalid or expired state,
    nothing is stored.
  - Settings shows "Not linked, try again", and Payments is unchanged.
- **AC-4:**
  - A linked account that the restaurant disconnects from its Stripe dashboard is handled like
    today's deauthorized created account: shown Disconnected, and no new deposits start.
- **AC-5:**
  - Only the restaurant's admins can start or finish linking, with the same permission as today's
    Connect action.
  - A return that does not match the admin and restaurant that started it is refused.

## UI Feedback States

- **Settings, Link pressed:** the browser goes to Stripe. If the provider is unavailable, an inline
  "Stripe is unavailable right now, try again later" message, and nothing changes.
- **Returned, success:** status chip Active, or Restricted with the reason Stripe gives, plus the
  toast "Stripe account linked".
- **Returned, cancelled or failed:** inline "Not linked, try again". The two actions are still offered.
- **Returned, state mismatch (another admin, another restaurant, expired):** inline "This link has
  expired, start again". Nothing stored.
- **Account already active:** the Link action is hidden, as Connect is today.

## Scope

- **In:**
  - the Link action;
  - the Stripe OAuth round trip for Standard accounts;
  - storing the linked account on the existing payment-account record;
  - the status display;
  - deauthorization handling;
  - zh-HK / en copy;
  - test ids.
- **Out:**
  - switching an active restaurant from a created account to a linked one, or back;
  - linking accounts on other providers;
  - importing Stripe customers or payments.
- **Future:** switching accounts.

## Explicitly Not Handled

- Two restaurants linking the same Stripe account (for example two brands of one group) is refused
  with "already connected to another restaurant". Nothing is stored and the account is not
  deauthorized. 097's UNIQUE (provider_code, provider_account_id) stays, because webhooks map one
  account to one restaurant (main, 2026-12-02, superseding the first draft's "allowed").
- A linked account whose default currency is not HKD: refused at link time with "This Stripe account
  doesn't use HKD". Nothing stored. (Kept in because a wrong currency would charge the wrong amount.)
- Unlinking from our side: the restaurant disconnects in its Stripe dashboard (AC-4).

## Dependencies & Risks

- Needs the platform's Connect OAuth client ID for test mode, and later for live. It is read from
  the Stripe Dashboard (Connect settings) by the owner and set as an env var, by name only. If the
  test value is missing, the dev builds against the test adapter and stops before the real-Stripe walk.
- Threat model: threats/2026-12-02-book-016-link-existing-stripe.

## Open Questions

- none
