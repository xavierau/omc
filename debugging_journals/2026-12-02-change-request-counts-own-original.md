# 2026-12-02 — A change request counted its own original under 不限 (BOOK-023)

## Problem
With the dining time (每枱用餐時間) set to 不限, a diner asking to change a
confirmed 18:00 table of 10 to 18:00 for 12, under a per-slot limit of 20, was
refused as full: 10 (the original) + 12 > 20. Once the change is confirmed the
original is cancelled, so the real load is 12. The per-meal limit had the same
fault. BOOK-019 review decision 5 (owner default) asked for the fix.

## Root cause
BOOK-019 added "leave the replaced booking out of the count", but only in the
seated branch (dining time set):
- TS `roomWithoutReplaced` (src/domain/services/booking-room.ts) returned the
  room unchanged when `hours.tableMinutes === null`.
- SQL `booking_room_refusal` (migration 099) used `p_exclude_booking_id` only in
  the seated CTE; the exact-time sum (不限) and the per-meal sum ignored it.

A second, latent gap from the same cause: with a dining time and a per-meal
limit, TS took the original off the meal count (it edits the shared counts)
but SQL did not, so the early answer and the final authority could disagree.
BOOK-019's parity test never combined a change request with a meal limit.

## Fix
- TS: `roomWithoutReplaced(room, replaced)` takes the original off in both
  modes (the now-unused `hours` parameter is gone). Callers in
  booking-room-check.ts are unchanged otherwise.
- SQL: migration 104 redefines only `booking_room_refusal` (same signature,
  STABLE, invoker, search_path, grants), adding
  `AND b.id IS DISTINCT FROM p_exclude_booking_id` to the exact-time and
  per-meal sums. The three callers already pass `replaces_booking_id` since
  099. With `p_exclude_booking_id` NULL every result equals 099.

## Prevention
- The parity test now feeds a change request through random days for every
  dining time (and none) with random meal limits, so a mode-gated exclusion on
  one side shows up as a diff.
- Rule of thumb: when a fix adds an exclusion in one branch of a rule, check
  every branch and every sum of that rule (slot exact, slot seated, meal), on
  both the TS and SQL sides.

Evidence: `.claude-workspace/artifacts/evidence/2026-12-02-book-023/`
(ts-red.log, ts-green.log, parity-db-red-099-body.log, parity-db.log).
