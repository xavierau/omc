---
id: artifacts/2026-12-11-dev-inbox-002-w2-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-11
status: active
item: INBOX-002-W2
state: done
brief: inline (INBOX-002-W2 brief-v1, 2026-12-11)
base: 89376f13
head: 3f434550
branch: feature/inbox-002-assignment-live
pushed: true
stage: poc
suite_changed: true
gate: {result: pass, at: 2026-12-11T05:50Z}
next: {owner: main, action: "review PR #281 W2 (89376f13..head), esp. src/lib/inbox-live-channel.ts token-before-join + refusal handling; then W3 release with Realtime proven on DEV/prod"}
blockers: []
refs: [artifacts/2026-12-11-inbox-002-w2-impl, tests/evidence/2026-12-11-inbox-002-w2, artifacts/2026-12-11-inbox-002-w1-impl, specs/2026-12-11-inbox-002-assignment-live-updates, threats/2026-12-11-inbox-002-assignment-live-updates]
---
ac:
  AC-UI-ASSIGN: {result: pass, evidence: "inbox-assignment-ui.test.tsx (chip labels, header/locked Assign to me, picker, unassign, race notice, single-flight); walk checks 7-8, 13-20 (walk-results.json)"}
  AC-UI-SEND: {result: pass, evidence: "inbox-assignment-ui.test.tsx composer modes + 409 draft kept; walk: A's stale send → 409, locked raced line, no message, draft back after take-over"}
  AC-UI-VIEWS: {result: pass, evidence: "inbox-assignment-ui.test.tsx tabs + empty states; walk: Unassigned = exactly the 2 open unassigned, A's Mine empty, B's Mine = B's conversation, restaurant B never listed"}
  AC-LIVE: {result: pass, evidence: "inbox-live.test.ts 13 (INSERT+UPDATE only, tenant filter, coalescing 100 events → 2+2, banner + poll while not subscribed, one catch-up on reconnect, refusal → reconnecting); walk on real local Realtime: lock live 1.75 s, poll 6.8 s with Realtime stopped, banner gone 8.1 s after restart; r7-realtime-probe.log"}
  AC-I18N: {result: pass, evidence: "en.json + zh-HK.json same keys, render tests in both locales; no dangerouslySetInnerHTML in inbox files (grep 0)"}
  AC-WALK: {result: pass, evidence: "tests/evidence/2026-12-11-inbox-002-w2/walk: 26/26, 20 shots at 1440 + 390, layout audit 0 blocking; staff A has the long accented name"}
  AC-GATE: {result: pass, evidence: "tsc.log exit 0 (heavy lock); touched-tests.log 119/119; full-vitest.log 869 files / 10369 tests (heavy lock, once); lint-touched.log no issues"}
  AC-PR: {result: pass, evidence: "pushed with rtk proxy git push, ls-remote SHA = HEAD; PR #281 title updated; not merged"}
decisions:
  - "viewer field = isMine on list rows and thread conversation, server-computed from the tenant context [decide_yourself: shape; R3]"
  - "header Assign to me only while the composer is not locked, so inbox-assign-me is unique [decide_yourself: component structure]"
  - "native select for the reassign picker [decide_yourself: picker widget]"
  - "2 s connect grace before the banner; poll paused only while live [fixed: banner while not SUBSCRIBED]"
  - "extra test ids inbox-thread-assignee, inbox-assign-notice, inbox-assign-retry, inbox-composer-locked-raced (registry appended)"
  - "the walk removes the Next.js dev-tools badge before the audit (dev server only); first run kept in walk-run1-devbadge/"
failed: []
invariants:
  - "the live channel opens only after supabase.realtime.setAuth(); a postgres_changes system error counts as CHANNEL_ERROR (banner + poll)"
  - "an event is only a refetch cue; nothing from the payload but conversation_id is read"
  - "the composer draft is never touched by a refetch"
unverified:
  - "Realtime on DEV/prod (the local stack runs Realtime; DEV/prod untested) — owner: W3"
  - "a token refresh during a long open session keeps the channel authorised (supabase-js re-calls setAuth on TOKEN_REFRESHED; not exercised) — owner: W3"
  - "en locale walked only through render tests, not in the browser — owner: main"
  - "src/lib/supabase-broadcast.ts may have the same token-before-join gap (out of files scope for this item, not checked) — owner: main"
review_focus:
  - "src/lib/inbox-live-channel.ts"
  - "src/hooks/inbox-live.ts startInboxLive"
  - "src/components/dashboard/inbox/inbox-screen.tsx ThreadColumn cue + stale-error effect"
scope_drift:
  - "fixed 'Local Supabase has no Realtime' did not hold: this tree's own stack runs Realtime, so delivery was proven locally too, and that surfaced the anon-join bug, fixed in the adapter"
in_flight: []
next_step: "Review PR #281 W2; W3 proves Realtime on DEV/prod and token refresh."
