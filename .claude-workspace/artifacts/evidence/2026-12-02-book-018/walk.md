# BOOK-018: real Stripe test-mode walk, "Deposits to refund by hand" (2026-12-02 UTC)

Result: PASS. Three real late payments (hold lapsed, then paid with 4000000000005126) were refunded
automatically; Stripe then failed each refund with `expired_or_canceled_card`, the app read that from
Stripe and stored `card_unavailable`. The bookings stayed hidden (lapsed; "0 upcoming" in the table),
and the Bookings page showed "N 位客人的訂金需要人手退款" / "N guests' deposits need refunding by hand"
in every view and with bookings off. The list showed guest, phone, amount, booking date and time, when
they paid, the booking status and the reason. Refunded another way, after the confirm step, moved each
deposit to `refunded_elsewhere` with one `deposit_events` row naming the signed-in staff user; a press
on a deposit someone else had just closed answered 409 and read "Already closed". With none left, no
notice. Page overflow 0 at 390 and 1280; 0 console errors except the 409 the conflict step provoked.

## How it ran
- Tree `feature/book-018-lapsed-deposit-refunds`: r0 at b00db61c (steps 1-6), r1 at 895279ae (steps 7-11).
- Stack: a new local Supabase `whatsapp-crm-b18` (CLI 2.109.1, API 127.0.0.1:56521, DB :56522), migrations
  001..098 + 101 applied by the CLI; realtime, studio, imgproxy, edge-runtime, logflare, vector, mailpit,
  postgres-meta, supavisor and storage-api excluded. Local-only GRANT on public tables to the API roles
  (memory: incident_no_browser_env_for_db_features). After the review round 101 was re-applied
  (`walk-stack.log`). The owner's :3170 server, the whatsapp-crm-w4 stack and the book-017 tree were not touched.
- Seed (fake): restaurant "B18 Deposit Kitchen" (booking mode simple, deposit HK$200 per booking), admin
  walk-admin@example.test (password in the session scratchpad only), merchant account row for the
  connected Stripe test account `acct_1UgkeeBsmWz9nN6A` (charges_enabled checked at Stripe).
- App: `next dev -p 3180` from this tree, `.env.local` = the main checkout's with Supabase pointed at the
  local stack and Kapso/Gemini dummies; locale by NEXT_PUBLIC_DEFAULT_LOCALE (restarted for en / zh-HK).
- Stripe: real test mode, platform key by name from the main `.env.local`; `stripe listen --forward-connect-to
  localhost:3180/api/webhooks/payments/stripe`; its signing secret compared equal to STRIPE_WEBHOOK_SECRET by
  sha256 prefix (not printed). Every forwarded event answered 200 (`walk-stripe-listen.log`).
- Late payment: each booking was made by staff (POST /api/dashboard/bookings from the signed-in page, deposit
  required). Its hold was then shortened to the past and lapsed with `lapse_expired_booking_deposits` (the
  function the cron calls), so the booking and deposit went lapsed while the Stripe Checkout session stayed
  open. The guest then paid that Checkout page (driver `walk018.mjs pay`, HKD, card 4000000000005126).
- The "sweep gave up" row (BOOK-018 Seeded Ho) was SEEDED, not real: 097/098's own RPCs (insert, lapse,
  paid late with a fake `pi_`, refund failed 'other') and then refund_attempts set to 5 by SQL
  (`walk-seed-gave-up.sql`). Stripe has no test card whose refund fails with a reason other than a closed card.

## Deposits (`walk-sql.txt` has every event)
| booking | deposit | path | closed by |
|---|---|---|---|
| BOOK-018 Walk Chan, 5 Dec 19:30 | 043a5cc2 | lapsed 05:58:38Z, paid late 06:07:16Z, refund succeeded 06:07:18Z, refund.failed 06:09:24Z -> refund_failed card_unavailable | zh-HK 1280, 06:12:10Z (r0) |
| BOOK-018 Walk Wong, 6 Dec 20:00 | 1667d2c8 | same, failed 06:11:27Z | another press first (200), then the list's press: 409 "Already closed", en 1280, 06:15:01Z |
| BOOK-018 Walk Lee, 7 Dec 18:30 | 87258676 | same, failed 06:15:58Z | en 1280, 06:23:19Z (r1) |
| BOOK-018 Seeded Ho, 8 Dec 19:00 | 8aa29159 | seeded: late payment, 5 attempts, failed 'other' | zh-HK 390 with bookings OFF, 06:24:15Z (r1) |

Each `refunded_elsewhere` row: actor user `07b65d15-…` (walk-admin@example.test, the signed-in user). Each
booking stays `lapsed`. No provider call on any close (no Stripe event after the failures).

## Steps and screenshots
1. None yet: no notice (`walk018-0-none-zh-1280.png`).
2. One owed: notice in table, calendar and Today, 1280 and 390 (`walk018-1-notice-zh-*`).
3. List, one and two rows, zh-HK 1280 and 390 (`walk018-2-zh-1280-list.png`, `walk018-3-zh-{1280,390}-list.png`).
4. r0 close in zh-HK: confirm step (`walk018-4-zh-1280-close-confirm.png`), POST 200, row gone, notice count 1.
   FOUND: the page toast rendered under the list's backdrop (`walk018-4-zh-1280-close-after.png`, bottom right,
   blurred). Fixed in 895279ae: the answer is now a status line inside the list (`bookings-hand-refund-status`).
5. en notice and list (`walk018-5-*`).
6. Conflict: someone else closes Wong while the confirm step is open; the press answers 409
   `{"error":"conflict","status":"refunded_elsewhere"}`, status line "Already closed", row gone, notice gone
   (`walk018-6-en-1280-conflict-after.png`). None left: no notice (`walk018-7-none-en-1280-table.png`).
7. r1 (after review): two owed, calendar view (`walk018-r1-1-notice-en-1280-calendar.png`); list with the
   booking status line and both reasons, 1280 and 390 (`walk018-r1-2-en-{1280,390}-list.png`).
8. r1 close Lee in en: status line "Marked as refunded", the gave-up row stays (`walk018-r1-3-en-1280-close-*`).
9. Bookings OFF (mode set off in the DB): the notice above "訂座功能未開啟", 1280 and 390
   (`walk018-r1-4-off-zh-*`); the list at 390 (`walk018-r1-5-off-zh-390-list.png`).
10. Close Ho with bookings off, zh-HK 390: "已標記為已退款", row and notice gone (`walk018-r1-6-off-zh-390-close-*`).
11. None, bookings off: no notice (`walk018-r1-7-none-off-zh-1280.png`). Mode set back to simple.

Machine-read lines: `walk-shots.jsonl` (notice count/text, rows, overflow, console errors) and
`walk-moves.jsonl` (confirm text, POST status/body, status line, row/notice left).

## Not covered by the walk
- A real sweep give-up (needs ~21 h and a refund failing for a reason other than a closed card): seeded; the
  real-Postgres tests run the sweep claim to the cap (`db-tests.log`).
- The "Couldn't save" status (an error answer): render and mapper tests only.
- A double press on confirm in the browser: the ref guard is unit-tested (`runOnce`).
- Reload on window focus: not exercised in the browser (headless).
- The ui-layout-audit script was not run; overflow was measured on every shot (0).
