---
id: artifacts/2026-12-12-dev-inbox-003-w2-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-12
status: active
item: INBOX-003-W2
state: done
brief: inline (INBOX-003-W2 brief-v1 + ruling #1)
base: def4455d1e609430e79f602ea810dab5994d7f98
head: 9a955e80
branch: feature/inbox-003-ui
pushed: PUSHED_PENDING
stage: poc
suite_changed: false
gate: {result: pass, at: 2026-12-12T16:09Z}
next: {owner: main, action: "decide Range (206) support on W1a's media route (impl note Decide 1); then /code-review or merge of the draft PR into feature/inbox-003-inbound-media"}
blockers: []
refs: [artifacts/2026-12-12-inbox-003-w2-impl, tests/evidence/2026-12-12-inbox-003-w2, artifacts/2026-12-12-inbox-003-w1a-impl, ruling:INBOX-003-W2#1]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-12-inbox-003-w2/walk-{en,zh-HK}.log AC-1 lines; {en,zh-HK}-thread-caption-1440.png, -viewer-{1440,390}.png"}
  AC-2: {result: pass, evidence: "walk-{en,zh-HK}.log AC-2 (Chrome Ogg 3.59 s, MP4 3.60 s, both play); walk-webkit.log + webkit-audio.json (Ogg plays w/o duration, MP4 fallback + download href); real iPhone = owner check"}
  AC-3: {result: pass, evidence: "walk-{en,zh-HK}.log AC-3; {en,zh-HK}-list-{1440,390}.png"}
  AC-11: {result: pass, evidence: "walk-{en,zh-HK}.log AC-11; setup.log (2 failed via Kapso 500, 1 purged by the real prune); zh-HK-thread-{pending,load-error}-1440.png"}
  AC-R2: {result: pass, evidence: "walk-{en,zh-HK}.log AC-R2 (25 media requests, all on the route; headers; logged-out 401, naturalWidth 0)"}
  AC-R3: {result: pass, evidence: "npx vitest run src/components/dashboard/__tests__/inbox-media-*.test.tsx → 20/20"}
  AC-LAYOUT: {result: pass, evidence: "walk-{en,zh-HK}.log AC-LAYOUT (20/20 bubbles keep size; audit 0 blocking thread + viewer at 1440/390); {en,zh-HK}-audits.json"}
  AC-RUN: {result: pass, evidence: "setup.log 6/6; walk-zh-HK.log 37/37; walk-en.log 37/37; walk-webkit.log 2/2 (local stack whatsapp-crm-wt18, mig 001..116+118, Storage on, W1a's real job path, fake Kapso only for the source)"}
  AC-GATE: {result: pass, evidence: "gate-tsc.log (tsc exit 0); gate-vitest.log (881 files / 10719 tests passed, exit 0); eslint on touched files clean"}
  AC-PR: {result: PR_PENDING, evidence: "PR_URL"}
decisions:
  - "Radix Dialog (radix-ui, already a dep) for the viewer; thumbnail is Dialog.Trigger so focus returns on every close path, Safari included [brief decide_yourself]"
  - "Back closes the viewer: pushState spreads Next's history state (__NA) → same-URL traversal, no reload; Esc/outside drop the entry via history.back()"
  - "inbox-media-failed-<id> is the single problem container; data-reason unavailable | load_error | cant_play tells the three apart (no ids beyond the brief's six)"
  - "Ruling #1: media + text null → no caption, no (no text); preview just the label"
  - "Ogg duration seek workaround runs only where navigator.userAgentData exists (Chromium); it sticks WebKit's player (probe) [impl note Key Decisions]"
failed:
  - tried: "seek-to-end duration workaround in every engine"
    why: "WebKit stays at readyState 1, play() pending (no player, no fallback); a 2 s seek-back does not recover it"
    evidence: "scratch probe 2026-12-12 (impl note Key Decisions); first walk-webkit run"
    replaced_by: "Chromium-gated workaround; the real fix is Range support in the route (Decide 1)"
  - tried: "absolute-offset layout-shift check"
    why: "the deliberately failed photo (forced 500) shrinks to an error row and moves later boxes; that is the error state, not a load shift"
    evidence: "first zh-HK walk"
    replaced_by: "per-bubble size before vs after its own image loads"
invariants:
  - "Media bytes only from /api/dashboard/inbox/media/<message id> (+ ?r=<n> / ?download=1); never a storage, signed, blob or data URL (R1)"
  - "Captions and every text are React text (R3)"
  - "The thumbnail box is fixed 240x192 in every state that shows a box (pending, loading, loaded)"
unverified:
  - "Real iPhone Safari playback of Ogg/Opus and MP4/AAC (owner check, W3)"
  - "Firefox (not run)"
  - "Production build (`next build`) not run; dev server only"
review_focus:
  - "src/components/dashboard/inbox/inbox-media-viewer.tsx useViewerHistory: history entry vs Next 16.4 app-router popstate"
  - "src/components/dashboard/inbox/inbox-media.ts revealDuration/seekRevealsDuration: engine gate; delete after the route serves 206"
  - "src/components/dashboard/inbox/inbox-media-message.tsx StoredPhoto ref callback + loadReducer (no render loop)"
scope_drift: []
next_step: "Decide Range (206) support on the W1a media route, then review/merge the draft PR into feature/inbox-003-inbound-media."
