# 2026-12-11 — Inbox live updates: the anon join, and the inbox going stale while "live" (INBOX-002 W2)

## Problem
Two failures in the same feature, PR #281, both found before release.

(a) **The anon join (W2, found on the local Realtime walk).** As first written, the browser joined the
`inbox_live_signals` channel, got `SUBSCRIBED`, showed no banner and paused the 10 s poll. After that it
received nothing. A second staff member's claim, send or take-over only showed after a reload. In
production this would have looked like "live" with no live data and no poll.

(b) **The inbox going stale while live (W2 r2 review F1–F4, W2 r3 review R1–R2).** Once the page counted
as live, the 10 s poll was off, and several paths left the screen wrong without saying so:
- F1: nothing refetched what no signal reports. The reply window turns "closing" and then "closed" by the
  clock, not by a database write, so the composer and the banner stayed on the old state.
- F2: overlapping refreshes (a live cue, a send, the poll) could land out of order, so an older snapshot
  overwrote a newer one. A list refresh that ran while "load more" landed dropped the extra page.
- F3: `SUBSCRIBED` (the join ack) was treated as live, but postgres_changes only becomes active later, with
  a `system` ok. In between, the poll was off and the subscription might still be refused.
- F4: a tab that came back from the background did not catch up while live.
- R1: the window timer used `closesAt - 240 min` as the closing boundary. The server floors remaining
  minutes (`Math.floor(remainingMs / 60000) <= 240`), so it already reports "closing" one minute earlier.
  A snapshot that was already "closing" was armed for the wrong boundary. The timer was armed again only
  when `closesAt` or the state changed, so a boundary refetch that came back unchanged (client clock ahead
  of the server) left no timer at all.
- R2: the refresh gate counted any answer as "applied". A newer refresh that failed (network, status 0)
  and landed first blocked the older successful one, so the good snapshot was thrown away.

## Root cause
(a) `subscribeInboxLive` opened the channel before `supabase.realtime.setAuth()`, so the socket joined as
`anon`. Realtime checks a postgres_changes filter column with
`has_column_privilege(<role>, …)` (`realtime.subscription_check_filters`). `anon` has no privilege on
`inbox_live_signals.restaurant_id`, so Realtime refused with "invalid column for filter restaurant_id".
It sends that refusal as a `system` message *after* the join reply has already said ok. The page only
listened to the join status, so it saw `SUBSCRIBED` and nothing else.

(b) One assumption sat under all of them: **"joined" means "the data on screen stays current."** The
poll was switched off as soon as the channel joined, and nothing replaced what the poll had covered:
clock-driven changes, ordering, tab wake-up, and refusals that arrive after the ack. R1 and R2 were the
same assumption inside the fixes. The window timer trusted the client clock and the snapshot not
changing. The refresh gate trusted that the newest answer was a usable one.

## Fix
(a) W2, `src/lib/inbox-live-channel.ts`: `setAuth()` runs before the channel opens, so the join is
`authenticated`. A `system` message `{extension: postgres_changes, status: error}` is forwarded as
`CHANNEL_ERROR`, so a refusal shows the reconnecting banner and keeps the poll.

(b) W2 r2 and r3:
- F3: only the postgres_changes `system` ok (`LIVE_READY`) goes live. `SUBSCRIBED` never does. N5 (r3):
  on first connect the ack restarts the grace with `LIVE_JOINED_GRACE_MS` (5 s), so a slow hosted ok does
  not flash the banner (`src/hooks/inbox-live.ts`).
- F1: while live, a safety refetch of the list and the open thread every 60 s (visible tab only), plus a
  window timer on the open thread (`src/hooks/inbox-refresh.ts`).
- R1: the closing boundary is `closingStartsAtMs()` in `src/domain/inbox/reply-window.ts`, the first
  millisecond `replyWindow()` reports "closing" (a property test checks the two agree). A snapshot that
  is already "closing" arms for `closesAt`. The hook arms again after every applied snapshot. A boundary
  that has already passed on our clock while the server still reports the old state retries after
  `WINDOW_RETRY_MS` (5 s) instead of going dead.
- F2 + R2: each refresh takes a sequence number. An answer older than the newest *successful* one is
  dropped. Only a 200 advances the gate, so a failed newer refresh never blocks an older good one (thread
  and list).
- F4: the live controller catches up when the tab becomes visible, in every state.

## Prevention
- **Treat a subscription as live only after the server confirms it is active, never on the transport
  ack.** For Supabase Realtime postgres_changes, that confirmation is the `system` ok. Refusals can
  arrive after the ack, so listen for them.
- **Put the user's token on the socket before any channel joins.** A filter checked as `anon` fails
  quietly.
- **When you switch off a poll, list everything the poll was covering.** That includes clock-driven
  state, ordering, wake-up and late refusals. Each needs its own replacement, or keep a slow safety
  refetch.
- **A client copy of a server rule must use the server's function or a property test against it.**
  Here, `Math.floor` moved the boundary by a minute. A timer armed from a snapshot must also be armed
  again from every snapshot, not only when the fields change.
- **A failed answer is never "newer" than a good one.** Only successful answers move a last-writer guard.
- Tests: `src/hooks/__tests__/inbox-live.test.ts` and `src/hooks/__tests__/inbox-refresh.test.ts` (fake
  timers, deferred promises), `src/components/dashboard/__tests__/inbox-assignment-ui.test.tsx`. Each r3
  fix was shown red on the r2 code. Evidence: `.claude-workspace/tests/evidence/2026-12-11-inbox-002-w2r3/`.
