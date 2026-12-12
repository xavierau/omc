---
id: plans/2026-12-12-inbox-003-inbound-media
type: plan
author: main
created: 2026-12-12
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-12-inbox-003-inbound-media, threats/2026-12-12-inbox-003-inbound-media, artifacts/2026-12-12-inbox-003-privacy-policy-draft, kanban:INBOX-003, kanban:RCPT-001]
---

# Plan: Inbound photos and voice notes (INBOX-003)

Stage POC. Base develop `d3cad276` (branch `feature/inbox-003-inbound-media`, tree `../whatsapp-crm--inbox-003`, slot 15). Code facts are from a code map run on 2026-12-12; file:line references are in the decisions below.

## Objective
Pilot restaurants (`inbox_enabled_restaurants`, today OhMyClient) store inbound photos and voice notes privately, show them in the inbox, stop sending photos to the receipt path, and let the opt-out check, the booking router and the reply agent see and hear the media (spec AC-1–4, AC-6, AC-8–12). Threat model: R1–R11 (CONDITIONAL; OR-1 gates media-to-Gemini on prod).

## Context
- **Ingest:** `ingestInboxWebhook` (`src/application/inbox/ingest-inbox-webhook.ts:43`) runs synchronously in the webhook POST (`src/app/api/webhooks/whatsapp/route.ts:58`). It uses its own extractor, `extractInboxEvents` (`src/domain/inbox/extract-inbox-events.ts:105`), and today stores `[<type> message]` (`inbound-content.ts:34-48`) through RPC `record_inbox_inbound` (109:106).
- **Routing:** `routeMessage` (`handlers.ts:47`). The parser knows only image id/url and maps audio to `'unknown'` (`webhook-parser.ts:10,108,117`). Images always go to `handleReceiptImage` (`route-resolver.ts:40`). The classification session (opt-out + booking router share one Decisions call) and the agent are text-only gates (`opt-out-handler.ts:56`, `agent-handler.ts:35,47`).
- **Gemini:** `decisions-client.ts:78` builds a string `input`. `agent-client.ts:114,296` sends text parts only. The port `AgentTurn = {role,text}` (`domain/ports/agent-model.ts:17`).
- **Queue:** BullMQ, one file per queue in `src/infrastructure/queue/`, registered in `scripts/start-worker.ts:34-56`. Without Redis, the receipt path runs inline (`gcp/queue-client.ts:14`). The pattern to copy is the handler-injection variant, `agent-reply-queue.ts`.
- **Storage:** no private bucket exists in migrations (`consent-proof` is manual). The new bucket is created by migration.
- **Kapso:** `media.download({mediaId, phoneNumberId, as})` returns an ArrayBuffer by default with no mime and no `res.ok` check. `media.get` returns `{mimeType, sha256, fileSize}`. Use `get` first, then `as:'response'` to stream with a cap.
- **Encryption:** `InboxKeyring` AES-256-GCM (`domain/inbox/inbox-keyring.ts:59,67`), key `INBOX_ENCRYPTION_KEY`.
- **Prune:** `run_inbox_prune` (113:37) via `src/app/api/cron/inbox-prune/route.ts`; 90 days = `INBOX_BODY_RETENTION_DAYS` (`domain/inbox/retention-policy.ts:7`).
- **UI:** `MessageBubble` (`components/dashboard/inbox/inbox-message.tsx:36`); list `PreviewLine` (`inbox-list.tsx:37`) shows `preview.text` literally. DTOs: `inbox-dto.ts:15,41`. Guard: `inboxGet` (`app/api/dashboard/inbox/inbox-http.ts:44`).

## Domain Model
- `InboundMedia` (VO): `kind: 'image'|'audio'`, `declaredMime`, `voice: boolean`, `providerMediaId` (job data; never logged, R8). Revised 2026-12-13 (W1a-fix1): while the row is `pending` it is also kept sealed with the inbox keyring (`media_ref_ciphertext`, `media_ref_key_id`) so the stale-pending sweep can rebuild a job lost in Redis; cleared on stored / failed / purge.
- `StoredMedia` (on the inbox message): `media_kind`, `media_mime` (sniffed, allow-listed), `media_bytes`, `media_status: 'pending'|'stored'|'failed'|'purged'`, `media_key_id`. The object path is derived as `<restaurant_id>/<message_id>`, never client-supplied.
- `MediaTypePolicy` (pure): magic-number sniff, allow-list, caps (5 MB image / 16 MB audio) (R3, R5).

## Decisions
- **D1 Schema (migration 116):**
  - `inbox_messages` gains `media_kind`, `media_mime`, `media_bytes`, `media_status`, `media_key_id`, with CHECKs on the allow-list and the status enum.
  - A private bucket `inbox-media` (`public=false`) is inserted in the migration. There are no storage policies for anon/authenticated (service role only).
  - `record_inbox_inbound` takes the media kind and sets `media_status='pending'`. The body stores the caption (encrypted as today), or null.
- **D2 Ingest:**
  - `extractInboxEvents` / `buildInboundContent` read `image`/`audio` (`id`, `mime_type`, `caption`, `voice`).
  - For a pilot restaurant, a media message enqueues an `inbox-media` job `{restaurantId, messageId, providerMediaId, phoneNumberId, kind}` after the row is stored. Dedupe is the existing unique key (R4).
  - Without Redis, the job runs after the response, never awaited by the webhook (`after()` or a fire-and-forget with error logging).
- **D3 Media job (new queue `inbox-media`):**
  1. `media.get` checks the size against the cap.
  2. Download with `as:'response'`, streaming, abort past the cap.
  3. Sniff and allow-list.
  4. Seal with `InboxKeyring` (binary).
  5. Upload to `inbox-media/<restaurant>/<message>`.
  6. Set `stored` (or `failed`); ≤3 attempts with backoff.
  7. Then run **media routing** (D4) for that message, once (R11: a retry never re-routes a routed message; a `routed_at` marker or the job's idempotent step).
- **D4 Media routing (pilot only, R10):**
  - In `routeMessage`, a pilot restaurant's `image`/`audio` is not dispatched in the webhook. No receipt path, no `[audio message]` text routing (AC-6): the D3 job routes it.
  - The job runs the same unmatched chain as text (opt-out → booking router → reply agent) through a `MediaRoutingInput {caption, media:{mime, base64}}`.
  - `buildDecisionsRequest` accepts input blocks (text + image/audio). The `ClassificationSession` takes the media input.
  - The agent port's current inbound turn gets an optional `media` part (inline_data, R9). History turns carry only a text stand-in (`[photo]` / `[voice message]` + caption), never re-sent bytes (R11).
  - With media AI off (D8) or the Decisions call failing, the chain runs on the caption / stand-in text only.
  - If storage failed, routing uses the caption only (AC-11).
- **D5 Media route:**
  - `GET /api/dashboard/inbox/media/[messageId]` via `inboxGet`, using a query scoped by restaurant (R1).
  - It opens the stored object, decrypts, and returns the bytes with the R2 headers.
  - `?download=1` sets `Content-Disposition: attachment` with a fixed name (for the iPhone "can't play" fallback).
  - The DTOs gain `media: {kind, status, mime, bytes} | null` with no path or id beyond the message id.
- **D6 UI:**
  - `MessageBubble` renders by type: an image thumbnail (fixed max box, a same-size skeleton, `<img src=route>`, opens a full-size dialog with a focus trap, Esc and back); audio as `<audio controls preload="metadata">` with an error state and a download link.
  - Failed/unavailable states per spec UI Feedback States.
  - `PreviewLine` shows a localized "Photo" / "Voice message" (+ caption) from `preview.type`.
  - zh-HK + en.
  - Test ids: `inbox-media-image-<id>`, `inbox-media-viewer`, `inbox-media-audio-<id>`, `inbox-media-failed-<id>`, `inbox-media-retry-<id>`, `inbox-media-download-<id>`.
- **D7 Prune (R6):**
  - The prune use case first deletes storage objects of messages past 90 days (via the Storage API, service role), then the RPC nulls the body and media fields (`media_status='purged'`).
  - An orphan sweep in the same run: objects under `inbox-media/` with no live `stored` row, older than 24 h.
  - The log line carries counts only.
- **D8 Media-AI switch (OR-1):**
  - Env `INBOX_MEDIA_AI=on|off`, default **off**.
  - Off: pilot media is stored and displayed, kept off the receipt path, and routed on caption/stand-in text only (no bytes to Gemini).
  - On: D4 sends the bytes.
  - Prod stays off until the owner confirms the approved policy wording is live.

## Subtasks
| id | owner | scope | spec AC | threat R |
|---|---|---|---|---|
| W1a | dev | D1, D2, D3 steps 1–6, D5 route + DTO, D7, D8 flag plumbing; the routing hand-off stub (the webhook no longer dispatches pilot media; the job calls a routing port) | AC-4, AC-10, AC-11 (server), AC-6 (no receipt path) | R1–R6, R8, R10 |
| W1b | dev | D4: Decisions input blocks, classification session with media, agent port media part + `agent-client` inline_data, history stand-ins, the routing port implementation, once-only routing | AC-6 (chain), AC-8, AC-9 | R7, R9, R11 |
| W2 | dev | D6 UI + i18n + test ids + registry; a two-locale browser walk at 1440/390 with seeded media, including a long accented caption and a failed media row | AC-1, AC-2, AC-3, AC-11 (UI) | R2 (browser check), R3 (render path) |
| W3 | dev | Release: migration 116 before the restart, bucket check, worker restart (new queue registered), `INBOX_MEDIA_AI` per the OR-1 ruling, prod checks, a real phone photo + voice note (AC-12) once OR-1 clears | AC-12 | OR-1 gate, R1/R2 on prod |

Order: W1a → (W1b ∥ W2, both on W1a's DTO/route contract) → W3. At most 2 dev agents at once.

## Integration Map
| item | subtask |
|---|---|
| migration 116 (columns, bucket) | W1a |
| `extractInboxEvents` / `inbound-content.ts` media fields | W1a |
| new queue file `src/infrastructure/queue/inbox-media-queue.ts` + registration in `scripts/start-worker.ts` (start + shutdown) | W1a |
| `routeMessage` pilot-media branch (no webhook dispatch) | W1a |
| route `src/app/api/dashboard/inbox/media/[messageId]/route.ts` | W1a |
| `inbox-dto.ts` media field; `read-inbox.ts` preview type | W1a |
| prune use case + orphan sweep (`prune-inbox.ts`, RPC) | W1a |
| env `INBOX_MEDIA_AI` in `.env.example` + config reader | W1a |
| `decisions-client.ts` input blocks; `ClassificationSession` media | W1b |
| `domain/ports/agent-model.ts` media part; `agent-client.ts` inline_data; `process-agent-reply.ts` current-turn media load | W1b |
| `inbox-message.tsx`, `inbox-list.tsx`, new viewer component; `messages/en.json`, `zh-HK.json` | W2 |
| `.claude-workspace/ui-map/testid-registry.md` | W2 |
| Forge worker restart picks up the new queue; prod env `INBOX_MEDIA_AI` | W3 |

## Acceptance Criteria
- Each subtask's spec ACs and threat R-tests above, as `evidence:` items in its brief.
- Reachable end to end: sidebar → Inbox → a conversation with a photo and a voice note → thumbnail opens full size, audio plays (W2 walk). On prod, a real phone photo + voice note (W3, AC-12).
- Non-pilot restaurants: today's behaviour unchanged (R10 test).

## Performance Budgets
- Media job: stored (or failed) within 10 s p95 of the webhook for a 5 MB photo / 1-minute voice note on the prod box. The webhook response time is unchanged (no download in the request).
- Media route: first byte ≤500 ms p95 for a 5 MB image (decrypt in memory).
- Voice-note agent reply: within 20 s p95 of receipt (download + Gemini audio).
- Thread with 20 thumbnails: no layout shift (fixed boxes); images load lazily (`loading="lazy"`).

## Out of Scope
Everything in the spec's Explicitly Not Handled list. Receipts (RCPT-001): the Decisions receipt check, Gemini receipt reading, FlowForge removal, the receipts switch. Transcoding (spec OQ2) unless the W2 iPhone check fails, which then needs a threat-model addendum.

## Risks & Open Questions
- Kapso `media.download` does not check `res.ok` (SDK `index.js:1335`). W1a must use `as:'response'` and check the status itself.
- Decisions API input blocks were read in its docs (2026-12-10) but never called with media from this code. W1b's first act is a real call with one image and one Ogg/Opus clip (local, paid key, no diner data: a synthetic photo and a TTS clip).
- iPhone Safari Ogg/Opus playback: checked on a real device in W2. Fallback: the download link.
- OR-1 is owner/counsel. Prod ships with `INBOX_MEDIA_AI=off` unless the approved wording is live.
- Found while mapping (RCPT-001, not this slice): the receipt queue drops `imageId`/`phoneNumberId` on the Redis path (`receipt-queue.ts:6-11,60`).
