---
id: reviews/2026-12-02-book-019-code-review
type: review
author: dev
created: 2026-12-02
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-02-book-019-seated-slot-limit, plans/2026-12-02-book-019-seated-slot-limit, artifacts/evidence/2026-12-02-book-019/walk-log]
---
# BOOK-019 /code-review (high) and what was done about each finding

Target: branch `feature/book-019-seated-slot-limit` at ce758a8c vs `origin/develop` 8d771f4a (migration 099, `seated-guests.ts` and its callers). Run by the `/code-review high` skill (one forked reviewer; it did not run tests). 8 findings; each was checked against the code before acting.

| # | finding (severity) | verdict | what changed |
|---|---|---|---|
| 1 | A change request counts its own original: with a dining time the original is seated across its stay, so moving a booking a little later can be refused as full (important) | real (traced: `confirmChange` → `insertRequest` → `insertWithRoom` → `insert_booking_request_if_room`; `proposeChange` → `proposalFull` → `earlyFull`) | 099: `booking_room_refusal` gains `p_exclude_booking_id`; the seated count leaves it out. `insert_booking_request_if_room` passes `p_row->>'replaces_booking_id'`, the two promote functions pass the candidate's `replaces_booking_id`. TS twin `roomWithoutReplaced` (booking-room.ts) applied in `earlyFull`, `fittingSuggestions`, `insertWithRoom`; the agent change tools pass the original's slot. **Only with a dining time**: with 不限 the exclusion is ignored, so 097's exact-time results stay byte-for-byte (brief: escalate if 不限 changes). Tests: parity case on the scratch DB (SQL id = TS slot), the insert RPC case, and `agent-booking-room.test.ts` (propose + confirm a 19:00 → 19:30 move beside 19:30 × 4 with limit 8; a new 4 at 19:30 is full). |
| 2 | Staff form "N left" uses `limit − guests` while fullness uses the stay peak; own booking given back only at its own time (important) | real | `CapacitySlot.slotFull` replaced by `load` (= `slotLoad`, the number a new booking is checked against; = `guests` with 不限). `slotLeft` uses `limit − load`. Own give-back stays at its own slot, where it is exact (its stay is the request's stay); in other overlapping slots "left" can read low, conservative, and the server's rule check on save is exact. Comment says so. |
| 3 | Staff calendar can show "4 / 8 Full" (nit) | kept by design | The brief fixes the per-slot number as the seated count ("staff calendar shows 8 at 12:30"); the badge follows `load`, so Full appears exactly where /b says full (walk check "staff calendar agrees with /b"). Raised to the caller as a decision. |
| 4 | `fake-booking-deposit` ignores `tableMinutes` (nit) | real | Both fakes use one independent minute scan, `src/test-utils/seated-peak.ts`. |
| 5 | `booking-limits.ts` comment says perSlot = arrivals only (nit) | real | Comment updated. |
| 6 | /b slot list: O(k²) `slotLoad` inside each binary-search step (nit) | real | `slotLoad` / `seatedAt` now use a per-day sorted index with prefix sums (built once per day object, WeakMap) and binary search. Bench (`evidence/…/bench-slot-room.log`): 90 days × 40 booking times a day × 6 fits per slot = 133 ms with d = 180 vs 116 ms with 不限 (was 1959 ms before the fix). |
| 7 | `withoutOriginal` skips an awaiting_deposit original (pre_existing) | not changed | Pre-existing (BOOK-014). A change of a booking with a deposit is refused (`depositBlocksChange`), so an awaiting_deposit original with a change request is not expected. Reported, not touched. |
| 8 | Evidence folder untracked; BOOK-018/020 kanban lines "not in scope" (nit) | partly | The evidence folder is committed with the PR. The BOOK-018/020 kanban entries and the BOOK-020 spec are in the brief's `fixed` list. |

After the fixes: parity 12/12, PostgREST 4/4, existing DB suites 102 passed (scratch DB rebuilt with the new 099), gate typecheck + 9264 tests green (`gate-r2.log`), and the walk re-run on the final code in zh-HK 1200/390 and en 1200 (14/14 each).
