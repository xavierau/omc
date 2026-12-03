---
id: reviews/2026-12-02-book-023-code-review
type: review
author: dev
created: 2026-12-02
status: active
item: BOOK-023
target: PR #257 (fix/book-023-change-request-own-original), range b7d55add..43ac5ba4 (round 1)
reviewer: /code-review high (forked, read the PR head as local ref pr257)
verdict: no blockers; 4 findings, all nit
rulings: team-lead 2026-12-02 (all four fixed)
---

# BOOK-023 /code-review (high) on PR #257

The reviewer found no merge-blocking bug. The migration differs from 099's
`booking_room_refusal` only by the two `IS DISTINCT FROM p_exclude_booking_id`
lines, and both production callers of `roomWithoutReplaced` were updated.

| # | File | Finding | Ruling | Disposition |
|---|------|---------|--------|-------------|
| 1 | src/application/booking/booking-over-limit.ts:36 | Under 不限 a pending original and its now-accepted change both count, so staff confirming the original get a false over-limit prompt (22 / 20). | Fix in both modes, with a test; accept and record the interim state (others see both rows until staff decide). | **Fixed.** New port `BookingRequestStore.findOpenChange` (repository `findOpenChangeForRestaurant`, scoped by restaurant, pending, one by unique index; fakes updated). `overLimitOf` passes the open change when confirming a pending non-change booking; `overLimitFor(…, openChange)` takes it off as `withoutSameParty` does the original. Tests: `booking-room-change-request.test.ts` finding-1 block (null and 90, meal, others still count, through `decideBookingRequest`). Interim state recorded in the journal. |
| 2 | src/domain/services/booking-room.ts:169 | `roomWithoutReplaced` subtracts the original without checking it is still counted; a declined/cancelled original would take 10 off other diners. | Add status to `ReplacedSlot`; subtract only when counted. | **Fixed.** `ReplacedSlot.status` (required); `ROOM_COUNTED_STATUSES` / `countsForRoom` in `booking-request.ts`, shared with `withoutSameParty`. The change tools pass `replacedOf(target)` with the target's status. Tests: declined, cancelled, no_show, lapsed leave the room as is; pending, confirmed, awaiting_deposit come off. |
| 3 | src/application/agent/agent-booking-rules.ts:133 | JSDoc still said "off the counts with a dining time". | Fix. | **Fixed.** Now "off the slot and meal counts while it is counted, with a dining time or 不限". |
| 4 | supabase/migrations/104_*.sql | Numbered 104 with no 103; out-of-order risk against 102. | Rename to 103 (BOOK-022's 102 is merging; BOOK-020 adds none); PR body says 103 applies after 102. | **Fixed.** `103_booking_change_excludes_original.sql` (header: needs 099, applies after 102). Test, journal, kanban and PR body updated. |

Evidence (round 2): `artifacts/evidence/2026-12-02-book-023/ts-red-r2.log` (10 new
tests red without the fixes), `ts-green-r2.log` (touched files 140/140),
`parity-db.log` (scratch DB 001..103, under the heavy lock), `gate-r2.txt`.
