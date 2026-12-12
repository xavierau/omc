---
id: artifacts/2026-12-12-dev-inbox-003-w1a-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-12
status: active
item: INBOX-003-W1a
state: done
brief: inline (INBOX-003 W1a brief-v1, 2026-12-12, rulings 1-3)
base: 8304fd3f
head: 75db976f
branch: feature/inbox-003-inbound-media
pushed: true
stage: poc
suite_changed: false
gate: {result: pass, at: 2026-12-12T10:57Z}
next: {owner: main, action: "/code-review on PR https://github.com/xavierau/omc/pull/301 (auth/data path), then W1b/W2 on the contract in artifacts/2026-12-12-inbox-003-w1a-impl"}
blockers: []
refs: [artifacts/2026-12-12-inbox-003-w1a-impl, tests/evidence/2026-12-12-inbox-003-w1a, specs/2026-12-12-inbox-003-inbound-media, threats/2026-12-12-inbox-003-inbound-media, plans/2026-12-12-inbox-003-inbound-media]
---
ac:
  AC-R1: {result: pass, evidence: "inbox-media-route.test.ts (401, B's staff 404, inbox off 404, viewer 403, 200 exact bytes, pending/failed/purged 404 + code; migration bucket public=false + no CREATE POLICY; grep no getPublicUrl/createSignedUrl); slot-db 'bucket is private and no storage policy'; walk.log §4-5"}
  AC-R2: {result: pass, evidence: "inbox-media-route.test.ts AC-R2 inline + ?download=1 exact header sets; walk.log §5 real headers"}
  AC-R3R5: {result: pass, evidence: "inbox-media-domain.test.ts JPEG/PNG/WebP/Ogg/MP3/M4A/AMR/AAC accepted, SVG-as-jpeg/HTML/truncated/family mismatch refused; process-inbox-media.test.ts 5MB+1 aborted (cancelled), 8MB body read stops < full body, 16MB audio stored"}
  AC-R4: {result: pass, evidence: "ingest-inbox-media.test.ts hostile link/url never fetched (fetch spy 0), duplicate enqueues nothing; route.inbox-media.integration.test.ts 200 before a 5 s fake download; process-inbox-media.test.ts Kapso 500 → failed after 3 attempts; walk.log trap :4011 0 hits, 3 download attempts, 1 row + 1 download on duplicate"}
  AC-R6: {result: pass, evidence: "inbox-media.slot.db.test.ts AC-R6 (91 d deleted/nulled/purged, 89 d kept, orphan 25 h deleted, 23 h kept, counts-only log); walk.log §6 on the real Storage API"}
  AC-R8: {result: pass, evidence: "process-inbox-media.test.ts 'logs carry no diner data' over download-failure, size-reject, sniff-reject; deny-list.log over the walk's app.log + webhook.log: 0 hits"}
  AC-R10: {result: pass, evidence: "inbox-media-routing.test.ts non-pilot image → handleReceiptImage and voice → unmatched as before (inboxOn false even with a matching deferred id), pilot → no dispatch; process-inbox-media.test.ts port once on retry; walk: 4 media → 4 automated replies, handler.media_deferred ×4"}
  AC-R11: {result: pass, evidence: "process-inbox-media.test.ts 'a job retried after a successful route does not call the routing port again', 'a routing failure is logged, not retried into a second route'"}
  AC-RUN: {result: pass, evidence: "tests/evidence/2026-12-12-inbox-003-w1a/walk.log 38/38 on the local stack (whatsapp-crm-wt15, final migration 118), fake-kapso.log, app.log, webhook.log, deny-list.log"}
  AC-GATE: {result: pass, evidence: "tsc.log exit 0; full-vitest.log 880 files / 10699 tests passed; slot-db.log 96 files / 888 tests passed (slot-db-inbox-files.log 3 files 41/41); lint-touched.log 54 files exit 0"}
  AC-PR: {result: pass, evidence: "pushed 75db976f, ls-remote = HEAD; draft PR https://github.com/xavierau/omc/pull/301 into develop; impl note with '## Contract for W1b/W2'"}
---

## Notes for the caller
- Rulings 1–3 are recorded under "Not as asked" in the impl note. The mixed-restaurant POST test can't be written: one POST resolves one restaurant. A defensive `inboxOn` test stands in for it.
- Gate round 1 failed on three items. All were fixed in the same round:
  - INBOX-002's schema parser reads only the first `ADD COLUMN` of an `ALTER TABLE`, so migration 118 now uses one `ALTER` per column.
  - The INBOX-002 slot test pins the `inbox_%live_signal` trigger set, so the media trigger is now `inbox_messages_media_signal`.
  - Two webhook tests broke on the route's import graph growing (an unmocked `releaseIdempotencyKey` deep in booking-deps). The processor is now lazy-loaded.
  The local walk was re-run on the final SQL: 38/38 again.
- During the fix loop I ran one whole-project `tsc` outside the heavy lock (a one-file check typed as a project check). The gate-of-record runs were under the lock.
- Pre-existing, not touched: `parser.result` in `webhook-parser.ts` logs the diner's contact name.
- Walk tooling is in `scripts/inbox-003-w1a-*`. Secrets and cookies are in `~/.config/inbox-003-w1a/` (mode 600). The local stack is stopped; the slot-DB container `wt15-inbox-slot-pg` is still up.
