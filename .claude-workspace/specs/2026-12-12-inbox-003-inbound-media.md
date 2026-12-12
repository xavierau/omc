---
id: specs/2026-12-12-inbox-003-inbound-media
type: spec
author: main
created: 2026-12-12
status: active
supersedes: null
superseded_by: null
related: [kanban:INBOX-003, specs/2026-12-09-inbox-001-operator-inbox, specs/2026-12-11-inbox-002-assignment-live-updates, deploys/2026-12-12-inbox-002-release]
---

# PRD: Inbound photos and voice notes (INBOX-003, inbox slice 3)

Ask (owner, 2026-12-10): "now we only support whatsapp text message. i want it support audio and images as well".
Owner decisions (2026-12-10, kanban INBOX-003):
- receive only: staff still reply with text;
- both the inbox and the agent;
- "i believe the decision model we run now do support image. so we might use it to make decision as well": the Decisions model routes the media;
- diners' photos and voice notes may go to Google, and the privacy-policy copy is to be updated;
- the prod Gemini key is paid;
- this slice comes after slice 2 (released 2026-12-12).

Base: develop `d3cad276`. Stage POC.

**Learn-question:** when pilot diners send a photo or a voice note instead of typing, do staff and the agent handle it without asking the diner to type it again? The question is for the OhMyClient pilot staff (inbox) and the diners (agent replies), on prod.

## Today (read 2026-12-12, develop d3cad276)
- Every inbound image goes to the receipt handler (`route-resolver.ts`: `type === 'image'` → `receipt-image`), whatever the photo shows.
- A voice note becomes the text `[audio message]` (`domain/inbox/inbound-content.ts`). That text goes through the unknown-text chain: opt-out check, booking router, reply agent. The agent never hears the audio.
- The inbox shows `[image message]` / `[audio message]`; it keeps no media.

## User Stories

**Story 1, staff see what the diner sent** ("i want it support audio and images", inbox half)
- **AC-1** Given a diner sends a photo (with or without a caption) to a pilot restaurant, when staff open the conversation, then the thread shows the photo as a thumbnail with its caption, and tapping it opens the full-size photo. It arrives through the same live update / poll as a text message.
- **AC-2** Given a diner sends a voice note or an audio file, when staff open the conversation, then the thread shows an audio player with its duration that plays the recording in the browser.
- **AC-3** Given the conversation list, when the newest message is a photo or a voice note, then the row preview reads "Photo" or "Voice message" (localized, zh-HK and en), plus the caption when there is one.
- **AC-4** Given a media link that staff opened, when it is used by anyone not logged into that restaurant, or after its short lifetime, then it does not return the media. Opening the photo again from the thread still works for the restaurant's staff.

**Story 2, the right handler gets the photo** (revised 2026-12-12: owner "no more FlowForge" and "we didnt have the reciept feature use by any tenant now"; receipt reading moves to its own work item, kanban RCPT-001)
- **AC-5** *(moved to RCPT-001: the Decisions model telling receipts from other photos belongs with the receipt feature, which no restaurant uses today.)*
- **AC-6** Given a diner of a pilot restaurant sends a photo (a dish, a menu, a booking screenshot, or a receipt), when it is routed, then the receipt handler does NOT run: no "receipt received" or "not a member" reply, and nothing goes to FlowForge. It goes through the same chain as an unmatched text (opt-out check, booking router, reply agent), with the photo attached.
- **AC-7** *(moved to RCPT-001, with AC-5.)*

**Story 3, the agent understands it** ("both inbox and agent")
- **AC-8** Given a diner sends a voice note, when it is routed, then it is treated as if the diner had typed what they said. The opt-out check, the booking router and the reply agent all receive the audio. Example: a voice note saying "table for 4 at 7 tonight" gets the same kind of reply as that text would.
- **AC-9** Given a non-receipt photo reaches the reply agent, when the agent answers, then the answer reflects the photo's content (e.g. a photo of a menu item and "幾錢?" gets an answer about that item, or the agent's normal "I'll ask staff" path). The handover, silence and opt-out rules apply exactly as for text.

**Story 4, kept safely and not forever** (consequence of storing diner media; omitting it would leak PII)
- **AC-10** Given an inbound photo or voice note for a pilot restaurant, when it is received, then the media is downloaded once from WhatsApp (Kapso) and stored privately, readable only through the restaurant-scoped links of AC-4. It is deleted with the inbox message by the existing 90-day prune.
- **AC-11** Given the media download fails (expired id, Kapso error, over the size limit), when the message is stored, then the thread shows "Photo could not be loaded" / "Voice message could not be loaded". The routing still runs, with the caption only, and the failure is logged without the diner's phone or the media.

**Release acceptance (first item, owner 2026-12-10)**
- **AC-12** On prod, a real voice note and a real photo sent from a phone to the OhMyClient number: each shows in the inbox (AC-1/2), the photo gets no receipt reply (AC-6), and the voice note gets a reply that matches what was said (AC-8).

## UI Feedback States
| action | success | warning | rejected / failed |
|---|---|---|---|
| thread shows a photo | thumbnail + caption; a placeholder of the same size while it loads (no layout jump) | — | "Photo could not be loaded" + Retry (link expired or fetch failed); "Photo unavailable" when the download at receipt failed (AC-11, no Retry) |
| open full size | full-size view, closable with Esc / back / tap outside, keyboard-focus trapped | — | same failed text inside the viewer |
| play a voice note | player with duration; play/pause; progress | — | "Can't play this voice message here" + a download link when the browser can't decode the format; "Voice message unavailable" when the download at receipt failed |
| list row preview | "Photo" / "Voice message" (+ caption) | — | — |
| media link opened by a non-member or after it expired | — | — | 401/403/404, no media bytes |

## Scope
- **In:**
  - inbound `image` and `audio` (voice notes and audio files) on any conversation of an inbox-enabled restaurant (today OhMyClient only): storage, inbox display, photos taken off the receipt path, media passed to the opt-out check / booking router / reply agent (Google Gemini only);
  - zh-HK + en copy;
  - the 90-day purge of stored media.
- **Out:** staff sending media; video, documents, stickers, location (they keep the `[type message]` placeholder); restaurants not in the inbox pilot (Open Question 1).
- **Future:** staff-facing transcript of voice notes; outbound media; video.

## Explicitly Not Handled
- Staff sending photos/voice (owner: receive only).
- Receipts: reading them with Gemini instead of FlowForge, a per-restaurant receipts switch, the Decisions receipt check, and the misfiring receipt reply in non-pilot restaurants all belong to RCPT-001.
- Video, document, sticker, location, contacts messages: unchanged placeholder.
- A transcript shown to staff (default per kanban: none; the agent hears the audio directly).
- Backfill of media received before this release.
- Media forwarded/viewed outside the inbox (download button beyond the AC-4 link, sharing).
- Virus/malware scanning of the stored files (the files are only ever rendered as image/audio by the browser).
- Media in the member profile or the campaign tools.
- A diner deleting or editing the media on WhatsApp after sending.

## Product Context
- **Primary user:** restaurant staff (pilot: OhMyClient's own staff) answering diners on desktop and phone; diners on WhatsApp who send photos (receipts, dishes, screenshots) and Cantonese voice notes instead of typing.
- **What it makes possible:** the inbox shows what diners actually sent, and the automated replies stop treating every photo as a receipt and every voice note as nothing.
- **Durable constraints:** diner media is PII. It is kept private, restaurant-scoped and purged with the inbox at 90 days. It goes only to Google (Gemini), which the owner approved 2026-12-10, with the privacy policy to say so.
- **Platform:** web, adaptive (1440 desktop, 390 phone), as slices 1–2.

## Open Questions
1. **Pilot only or every restaurant for the routing/agent half?** Default: only inbox-enabled restaurants (OhMyClient) get any new behaviour; every other restaurant keeps today's routing (every photo → receipt, voice → `[audio message]`). This keeps the slice reversible and the media in one tenant. Widening is a later flag change.
2. **Voice notes on iPhone Safari.** WhatsApp voice notes are Ogg/Opus. Whether the staff's iPhone Safari plays them is unverified. Default: the plan verifies playback at 390 on a real iPhone; transcoding is added only if it fails. Until then the UI's "can't play" state + download link covers it.
1–2: owner reply 2026-12-12 skipped them, so the defaults stand (pilot only; verify iPhone playback, transcode only if needed).
3. **Privacy-policy copy.** Resolved (owner 2026-12-12): main drafts the update first, then the owner takes professional (legal) advice. The policy is the OMC Technology Limited policy at ohmyclient.io/privacy-policy.html (Cloudflare-hosted, not in this repo; the app links it via `PRIVACY_URL`). Draft: `artifacts/2026-12-12-inbox-003-privacy-policy-draft`. The approved wording must be live before AC-12 runs on prod.
4. **Size limits.** Resolved (owner 2026-12-12: yes): store up to WhatsApp's caps (5 MB images, 16 MB audio); anything larger → AC-11 failed state.
