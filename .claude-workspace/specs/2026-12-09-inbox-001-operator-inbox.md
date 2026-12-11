---
id: specs/2026-12-09-inbox-001-operator-inbox
type: spec
author: main
created: 2026-12-09
status: active
supersedes: null
superseded_by: null
related: [kanban:INBOX-001, kanban:AGENT-002, threats/2026-12-09-inbox-001-operator-inbox, plans/2026-12-09-inbox-001-operator-inbox]
---

# PRD: Restaurant WhatsApp inbox, slice 1 (INBOX-001)

**Stage:** POC. **Base:** `origin/develop` `7fc8a240`.

**Learn-question.** Will restaurant staff answer diners' WhatsApp messages from the OMC dashboard, both inside the 24 h window and with a template after it? And does a handover to a person stop the bot from talking over them? We learn this from one pilot restaurant's staff at `/dashboard/inbox`.

**Source to port from.** ebclub EB-020, at `/Users/xavierau/code/js/ebclub`, branch `feature/eb-020-inbox` @ `4dd9c4f` (draft PR #27; not merged and never run against real Meta).
- **Reuse:** the generic parts:
  - `domain/inbox/` modules: `reply-window`, `delivery-status`, `inbox-keyring`, `operator-send-rules`, `template-variables`, `inbox-views`, `retention-policy`, `quick-replies`, `handoff`;
  - the webhook extractors;
  - the application use cases, as the shape to follow.
- **Rewrite:**
  - Key everything by `restaurant_id` + phone. ebclub's phone is globally unique.
  - Access goes through OMC's tenant guard, not ebclub's `requireAdmin`.
  - The customer panel reads OMC members.
  - Templates come from OMC's `whatsapp_templates`.

## Owner decisions (2026-12-09)
- **O1 Handover means only human messages.** Once a conversation is handed over, the bot sends nothing in reply to that diner's inbound messages: no AI agent, fallback menu, command replies or Flow replies. Staff messages are the only replies until handover ends.
- **O2 Staff reply only from our web interface.** Replies sent from the WhatsApp Business App on the same number (coexistence echoes) are out of scope.
- **O4 Contact-us hands over when the AI is off** (owner 2026-12-09, after W1). For a restaurant with the AI auto-reply agent turned off, the contact-us button (and the typed CONTACT command) is a handover trigger instead of the redirect or contact-form flow. Restaurants with the AI on keep today's contact-us behaviour; there the agent's `handoff_to_staff` is the handover path.
  - Default (reversible): at the moment of handover, from the button or a keyword, the bot sends exactly one acknowledgement: "已轉交我們的同事，他們會盡快在此回覆你。 / We've passed you to our team; they'll reply here." After that, only staff messages go out (O1).
- **O3 Defaults accepted:**
  - tenant `admin` and `staff` roles use the inbox;
  - slice 1 has no media and no assignment;
  - message bodies are encrypted at rest and purged after 90 days;
  - `whatsapp_messages` text and raw payloads get a purge;
  - the port starts now from the PR #27 branch.

## Defaults set here (reversible; the owner may override)
- **F1 Handover triggers:**
  - the AI agent's `handoff_to_staff` tool (it now sets handover instead of the 12 h AI-only silence for this conversation);
  - handover keywords (`真人`, `人工`, `客服`, `human`, `staff`, `agent`);
  - any staff reply from the inbox.
- **F2 Ending handover.** Resolving the conversation ends handover. A later diner message reopens the conversation with the bot re-armed.
- **F3 Scheduled sends are not bot replies.** Campaigns, booking reminders and other scheduled sends keep going during handover; O1 covers replies to inbound messages only.
- **F4 STOP during handover.** STOP or opt-out during handover is still recorded. The confirmation reply is not sent; see Open Questions.
- **F5 Conversation membership.** Non-members (phones that are not members of the restaurant) still appear in the inbox, with the chip "not a member".
- **F6 Views:** Open, Awaiting staff, Window closed, Failed, Resolved. Unread counts are per restaurant, not per staff user.
- **F7 Quick replies** are a small zh-HK/en list in code config.
- **F8 Live updates are polling only in slice 1:** the list and an open thread refresh every 10 s.

## User Stories

### S1 Every message in one thread ("answer members' WhatsApp messages from the dashboard")
- **AC-1** Given a Kapso webhook POST with one or more inbound messages, when it is processed, then each message lands once in its restaurant's conversation keyed by (restaurant, sender E.164). This covers text, button and list replies (stored by title), and any other message type stored as a "[type] message" placeholder. A duplicate wamid is a no-op. The contact name comes from the payload profile.
- **AC-2** Given the bot or system sends anything to that diner, then it appears in the thread as an automated message. This covers command replies, the fallback menu, AI agent replies, welcome, campaign, booking and Flow sends.
- **AC-3** Given a status webhook (`sent`, `delivered`, `read`, `failed`) for an inbox message, then its status moves forward only, and `failed` stores the error code and title.
- **AC-4** Given a staff user of restaurant A, then they never see, count or act on a conversation of restaurant B. This covers the list, detail, send, read and resolve, and the unread badge.

### S2 Staff reply ("reply in the 24 h window, send a template after it")
- **AC-5** `/dashboard/inbox` lists the restaurant's conversations by last message. Each row shows the unread count and chips for awaiting staff, window state (open, closing ≤4 h, closed), failed and not a member. The sidebar entry shows the restaurant's total unread.
- **AC-6** The thread shows day-grouped bubbles with time, direction, author (staff name, or "Automated"), delivery ticks, a template badge and a purged placeholder. Text renders as plain text only.
- **AC-7** Inside the window, staff send text (and quick replies). When the window is closed, the composer becomes the template panel. It lists the restaurant's approved templates with body-variable inputs; pending ones are shown but cannot be sent. Templates are refused to opted-out diners.
- **AC-8** A failed send keeps the draft and shows the provider's error inline. Retry resends a failed staff message once per click; a double click or two tabs do not send twice.
- **AC-9** Mark read (up to the newest inbound message shown), resolve and reopen work. Resolved conversations are read-only until reopened.

### S3 Handover ("bot fully silent, only human messages")
- **AC-10** Given any F1 trigger, then the conversation is "awaiting staff". While it is set, no automated reply of any kind is sent in answer to that diner's inbound messages (O1). The messages are still stored and counted unread, and STOP is still recorded (F4).
- **AC-10b** Given a restaurant with the AI agent off, when a diner taps contact-us or sends CONTACT, then the conversation becomes "awaiting staff". The diner gets the one acknowledgement and no redirect or form. With the AI on, contact-us behaves as before. A handover keyword also sends the one acknowledgement (O4). A repeat tap while already handed over sends nothing.
- **AC-11** Given staff resolve a handed-over conversation, then handover ends, and the diner's next message gets normal bot handling (F2).

### S4 Data protection ("encrypt bodies, purge")
- **AC-12** Message bodies are stored encrypted under a dedicated key with a key id. If the key is missing, the inbox page says the inbox is unavailable and shows no data, while the webhook and bot keep working.
- **AC-13** A daily sweep purges inbox bodies after 90 days and deletes conversations 12 months after their last message. It also purges `whatsapp_messages.content_preview` and raw payload text after 90 days, keeping status and metadata.
- **AC-14** Every staff send, retry, resolve and reopen writes an audit row carrying ids only.

## UI Feedback States
- **List:**
  - loading;
  - empty (no conversations yet);
  - error with retry;
  - inbox unavailable (key missing).
- **Thread:**
  - loading;
  - empty;
  - error with retry;
  - banners for window closing (≤4 h) and window closed (composer becomes the template panel);
  - awaiting-staff banner;
  - resolved (read-only, with Reopen).
- **Send text or template:**
  - success: the bubble appears with a pending tick, then server ticks;
  - rejected: an inline error under the draft, with the draft kept;
  - template with missing variables: inline validation, send disabled;
  - opted-out diner: template refused with a message.
- **Retry:**
  - success: the bubble updates;
  - rejected: the inline error stays;
  - in flight: the button is disabled.
- **Resolve and reopen:** success updates the chip and moves the conversation between views; failure shows an inline error.

## Product Context
- **Primary user:** restaurant floor or front-desk staff and owners in Hong Kong, on a shared tablet or desktop during service, answering diners who asked for a person (allergies, complaints, changes the bot cannot make).
- **What it makes possible:** the bot handles routine traffic, and the moment a diner needs a human, staff answer in the same WhatsApp thread from the CRM without the bot interrupting.
- **Platform:** web, responsive (desktop first, usable at 390 px).
- **Languages:** zh-HK and en.

## Scope
- **In:**
  - inbound and outbound storage per restaurant (S1);
  - the inbox list, thread and composer with text, quick replies, templates, retry, read, resolve and reopen (S2);
  - handover with O1 silence (S3);
  - encryption, retention and audit (S4);
  - sidebar entry with an unread badge;
  - i18n in zh-HK and en.
- **Out:**
  - media in and out;
  - assignment, reassignment and the locked composer;
  - customer panel beyond name, member status and a link to the member page;
  - push realtime;
  - Business App echoes (O2);
  - starting a new conversation from the inbox.
- **Future:**
  - slice 2: assignment and SSE realtime (ebclub's `inbox-event-hub`);
  - slice 3: media (first check whether Kapso's proxy carries media upload and download);
  - Business App echoes, together with AGENT-002.

## Explicitly Not Handled
- Notes, labels, per-user read state, server-side search, typing indicators, editing or deleting a sent message.
- LLM handover classification beyond the existing agent tool.
- Backfilling messages from before go-live into the inbox.
- Auto-retry of failed staff sends.
- Pre-existing `agent_messages` stays on its own 72 h purge and is not migrated into the inbox.

## Open Questions
- **Q1 STOP during handover (F4):** should the opt-out confirmation still be sent? The default is no, under O1.
- **Q2 Scheduled sends during handover (F3):** should a campaign blast reach a diner who is mid-handover? The default is yes.
- **Q3 Which pilot restaurant,** and does its number use coexistence with the Business App? If it does, staff replies from the phone will be missing from the thread (O2).
