---
id: artifacts/2026-12-12-inbox-003-w1a-fix1-impl
type: artifact
author: dev
created: 2026-12-12
status: active
supersedes: null
superseded_by: null
related: [artifacts/2026-12-12-inbox-003-w1a-impl, artifacts/2026-12-12-dev-inbox-003-w1a-handoff, threats/2026-12-12-inbox-003-inbound-media, plans/2026-12-12-inbox-003-inbound-media, tests/evidence/2026-12-12-inbox-003-w1a-fix1, kanban:INBOX-003]
---

# INBOX-003 W1a-fix1: the seven review findings on PR #301 (implementation note)

Stage POC (slot 15, `WT_STAGE=poc`). Base `def4455d`, branch `feature/inbox-003-inbound-media`, PR #301 (draft, into develop, not merged). Evidence: `tests/evidence/2026-12-12-inbox-003-w1a-fix1/`.

## Findings → commit → test

| Finding | Fix | Commit | Test (red first, `red-first.log`) |
|---|---|---|---|
| F1 media deferred only when its job was handed off | `hand-off-inbox-media.ts`: defer only when the row was recorded, the phone is E.164, `phoneNumberId` is set and the enqueue succeeded. Otherwise the webhook routes the message as today and takes the routing claim. A pilot photo routes as the unmatched chain on its caption or `[photo]`, never the receipt path (`handlers.ts` `routePilotPhoto`). A redelivery of a queued message stays deferred (`media_queued_at`). `inbox.media_no_phone_number_id` is logged with ids only. | `86479803` | `ingest-inbox-media.test.ts` (F1 describe, 8 tests), `inbox-media-routing.test.ts` (F1 describe, 3 tests); walk step 8 |
| F1 backstop: stale pending re-enqueued | `sweep-stale-media.ts` re-enqueues `pending` rows older than 10 min (newer than 48 h, at most 100 per run) under the same job id (`requeueInboxMediaJob` keeps a live job and replaces a finished one). It runs on the worker (BullMQ job scheduler, every 5 min, `scripts/start-worker.ts`) and in the daily `/api/cron/inbox-prune`, which covers the no-Redis path. Logs carry ids and counts only. | `86479803` | `ingest-inbox-media.test.ts` (backstop describe, 3 tests), `inbox-media-queue.test.ts` (requeue and scheduler tests), `cron/inbox-prune/__tests__/route.test.ts`; walk step 7 |
| F2 fail-fast producer | The producer `Queue` connection uses `enableOfflineQueue:false`, `maxRetriesPerRequest:1`, `connectTimeout:2000`, and each `add` is raced against 2500 ms. The worker connection keeps `maxRetriesPerRequest:null`. | `86479803` | `inbox-media-queue.test.ts`: options asserted; real BullMQ against a refused port and a blackhole TCP server rejects in about 2.5 s (< 3 s); walk step 8: webhook 200 in 209 ms with Redis down, `inbox.media_enqueue_failed`, fallback route |
| F3 storedIds on real PostgREST | Probe first: local PostgREST 14.14 returns a flat `["uuid"]` for `RETURNS SETOF uuid`, so the SQL is unchanged. `storedIds` now fails closed (throws `unexpected_shape`) on any non-string element, so a shape drift cannot read as "no stored rows" and delete live objects. | `86479803` (guard), `ceb4514d` (test) | `inbox-media.postgrest.db.test.ts` (5 tests, real PostgREST + Storage): `f3-postgrest.log` |
| F4 transient route error retries | `process-inbox-media.ts` `onRouteError`: on a non-final attempt it releases `media_routed_at` and rethrows, so BullMQ retries. On the final attempt it logs `inbox.media_route_failed` `gave_up` and stops. The claim stays the at-most-once guard (R11). | `86479803` | `process-inbox-media.test.ts` (rethrow + release + one route on attempt 2; inline runner; final attempt gives up without throwing) |
| F5 no reopen when routed | `mediaFor()` reopens the stored object only when the row is `stored` and not yet routed. | `86479803` | `process-inbox-media.test.ts` (already-routed stored row: no `objects.get`, no `openBytes`) |
| F6 storage listing paging | `listFolders(offset, limit)` / `listObjects(folder, offset, limit)` return `{items, listed}`, where `listed` is the raw page length before folder entries are dropped. `prune-inbox.ts` `listAll` stops on `listed < limit` (folders 1000 per page, objects 100). | `86479803` | `prune-inbox-media-paging.test.ts` (1500 folders; short filtered page keeps paging), `inbox-media-store.test.ts` |
| F7 JPEG trailer, audio MP4 brands | `jpeg-structure.ts`: SOI → segments by length → SOS entropy scan (FF00 and RSTn skipped) → EOI. A trailer after EOI is accepted, a file cut before EOI is refused. `mp4-brands.ts`: allow-list below. | `660e88e9` | `inbox-media-domain.test.ts` (trailer 40 B and 120 KB accepted; truncated with an EXIF thumbnail refused; M4A, M4B, mp42+soun, isom+soun accepted; HEIC, mif1, AVIF, `qt  `, mp42 video, isom with no tracks, M4A with a video track, 3gp4 video refused) |
| Impl note correction | The W1a note's Contract section now says a caption-less media message has `text: null`, and that W1b (not W2) swaps the media-AI implementation. | this docs commit | n/a |

Walk tooling (structural JPEG bytes, the BullMQ mode, steps 7 and 8): `b01c88d1`.

## Key decisions (decide_yourself)
- **Where the sweep runs:** on the worker, as a BullMQ job scheduler (`inbox-media-stale-sweep`, every 5 min, upserted at worker start), plus once in the existing daily prune cron. Neither needs a new Forge scheduled job. Without Redis there is no worker, so the cron is the only sweep.
- **Producer timeouts:** connect 2000 ms, call bound 2500 ms, 1 retry, no offline queue. The webhook answers within 3 s when Redis is down (walk: 209 ms on a refused port; test: about 2.5 s against a blackhole).
- **The audio/mp4 ftyp allow-list.** Only the major brand admits a file; compatible brands never do.
  - `M4A `, `M4B `, `F4A `, `F4B ` are audio-only brands. They are accepted unless a `vide` track is present.
  - `isom`, `iso2`, `mp41`, `mp42` are generic brands. They are accepted only with at least one `soun` handler track and no `vide` track.
  - Everything else is refused: HEIC/HEIF (`heic`, `heix`, `mif1`, `msf1`), AVIF, QuickTime `qt  `, 3GP, and every video brand.
  - The box walker handles 64-bit and to-end (size 0) boxes and is bounded by the buffer.

## Not as asked
1. **The provider media id is now persisted, sealed, while the row is pending.** The plan (line 31) and threat R8 say the id lives in the job payload only and is never persisted. The backstop must be able to rebuild a job lost in Redis (step 7), and that needs the id. Mig 118 therefore adds:
   - `media_ref_ciphertext` / `media_ref_key_id`, sealed with the inbox keyring (AES-256-GCM, same as bodies);
   - a shape constraint that a ref exists only while `media_status = 'pending'`; it is cleared on stored, failed and purge.
   Refs older than 24 h are not used: the job runs with a null ref, the row is marked failed with `media_ref_lost`, and the caption is routed. **Main-thread decision:** keep this, or drop the columns and accept that a job lost in Redis leaves its media never stored (the row stays pending past the sweep's 48 h horizon until the prune purges it). Reversible: 118 is applied only to local and slot DBs.
2. **The sweep selects all stale pending rows, not only rows with no routed marker.** A row the webhook routed as a fallback (F1) is still pending and still needs storing. The swept job sees the claim and skips routing, so routing stays at most once (walk step 8: stored, zero job routes, one reply).
3. **New column `media_queued_at`** marks a successful enqueue, so a Kapso redelivery stays deferred only when a job really exists (inline mode has no job-id dedupe).
4. **The cron response gains `staleMediaRequeued`.** A failing sweep is logged and returns 0, and the prune still answers 200.
5. **`inbox.media_route` log lines now carry `messageId` (the wamid, an id).** This lets the walk count routes per message. No media id or caption is logged.
6. `inbox-media-repository.ts` is 203 lines, over the 150-line target, because a new repository file was outside `files_allowed`.
7. The PNG completeness check (IEND in the last 8 bytes) is unchanged; it was not in scope.
8. The walk's worker launcher sets `NODE_ENV=development`. tsx sets none, and the fake WhatsApp provider refuses to load without it (`walk-redis/superseded/` keeps the two failed harness runs: no NODE_ENV, then a fake-Kapso log shared across runs).

## Known edges (accepted)
- A crash between the webhook's routing claim and `routeMessage` loses that one route. The claim is never released by a crash.
- A route that partly ran and then threw can reply twice after the F4 release. The brief accepts this to get a retry.
- If the job finishes before `recordHandoff` writes, the queued marker is not set. Routing stays single through the claim CAS.

## Contract (W1b / W2): unchanged
The DTO and the staff media route are unchanged. Caption-less media still has `text: null`.

## How to rerun
- F3 / real PostgREST: `set -a; . ~/.config/inbox-003-w1a/local-supabase.env; set +a; RUN_DB_TESTS=1 PGPORT=56152 npx vitest run src/infrastructure/supabase/repositories/__tests__/inbox-media.postgrest.db.test.ts` (stack: `sh scripts/inbox-003-w1a-stack.sh up`).
- Walk, inline: start the fake Kapso and `sh scripts/inbox-003-w1a-dev-app.sh run`, then `W1A_EVIDENCE=<dir> PGPORT=56152 node scripts/inbox-003-w1a-walk.mjs`.
- Walk, BullMQ: start `redis-server --port 6395 --bind 127.0.0.1 --save '' --daemonize yes`, then `W1A_REDIS_URL=redis://127.0.0.1:6395 sh scripts/inbox-003-w1a-dev-app.sh run`, then add `W1A_REDIS_PORT=6395` to the walk. Never use 6379; it is another tree's Redis.

## Evidence
- `red-first.log`: 7 files, 28 failed / 55 passed before the fix.
- `f3-postgrest.log`: 5/5 on real PostgREST.
- `walk-inline/walk.log`: 38/38, no Redis.
- `walk-redis/walk.log`: 53/53 with BullMQ, including steps 7 and 8. The run also writes `worker.log`, `app.log` and `webhook-steps7-8.log`.
- `lint-touched.log`: eslint on the 36 files changed `def4455d..HEAD`, exit 0.
- Gate (once, under the heavy lock, 2026-12-12T16:29:01Z–16:30:34Z): `gate-tsc.log` tsc exit 0; `gate-vitest-full.log` 882 files / 10745 tests passed, 0 failed (47 files skipped: DB-gated); `gate-slot-db.log` 3 files / 41 tests passed (slot DB rebuilt with the edited 118).
