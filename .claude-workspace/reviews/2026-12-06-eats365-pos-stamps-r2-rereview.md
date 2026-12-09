---
id: reviews/2026-12-06-eats365-pos-stamps-r2-rereview
type: review
author: verifier
mode: re-review
created: 2026-12-06
status: active
supersedes: reviews/2026-12-06-eats365-pos-stamps-review
superseded_by: null
related: [specs/2026-12-05-eats365-pos-stamps, threats/2026-12-05-eats365-pos-stamps, artifacts/2026-12-06-eats365-pos-stamps-r2-dev-handoff, reviews/2026-12-06-eats365-pos-stamps-review, kanban:EATS-004, kanban:EATS-005]
---

# Code Review: EATS-004 r2 re-review, stamps from Eats365 POS bills (PR #266)

## Summary

Range `a2232f18..4f8aecc0`: one code commit (`438af846`) and two docs commits. The escalate check passed: `git ls-remote origin refs/heads/feature/eats365-p2-pos-stamps` = `4f8aecc0a2714f476feca672eee4ded028494120` = HEAD of the tree.

All seven findings in scope are closed (S1, S2, M1, M3, M4, M5, M6). The fixes cause no regression. One new 🟢 point and two open questions remain.

S1 follows the owner ruling of 2026-12-06:
- A POS void frees that bill's own slot by suffixing its stamp event's `dedup_key` with `:void:<pos_transactions.id>`.
- Staff `reverse_stamp` is unchanged.
- I checked the invariant (net stamps per member per day ≤ cap) by reasoning through each case, by the dev's seeded mixed-operation test, and by an extra repro.

What I ran myself:
- **Tests:** the touched test files on local Supabase (127.0.0.1:55622) under `resource-lock supabase-whatsapp-crm`: `pos-stamps.db.test.ts`, `pos-stamps.postgrest.db.test.ts` and `after-response.test.ts`. 3 files, 34 tests passed, 0 skipped.
- **Migration:** a double apply of 107 in one transaction, then ROLLBACK, with no error. Grants, SECURITY DEFINER and `search_path` are unchanged. `pg_get_functiondef` on the local DB matches the r2 function bodies.
- **Repro:** one extra case in a rolled-back transaction (N1 below).

Verdict: **APPROVED**.

## Prior findings

| Id | Status | Evidence |
|---|---|---|
| S1 void + re-ring loses the stamp | **closed** | `107:178-184`. After the reversal tag succeeds, the RPC updates only `events.id = v_sale.stamp_event_id` and raises unless exactly 1 row changed. Every case in the brief's focus list is covered in "S1 analysis" below. Tests: `pos-stamps.db.test.ts:139` (cap 1: A, void A, B stamped; void B, C stamped; D capped; 3 stamp rows kept with their sale keys), `:158` (a staff reversal keeps its slot), `:169` (24 seeded mixed operations at cap 1 and cap 2, with net = card ≤ cap after every step). All green in my run. |
| S2 failed campaign read recorded as `no_campaign` | **closed** | `pos-stamps.ts:29` now calls `findStampableCampaignForMemberOrThrow` (`stampable-campaign-repository.ts:32-38`, `stamp-campaign-repository.ts:38-50`). The active read switched from `.single()` to `.maybeSingle()`, so "no rows" is a real null and an `error` throws. The honour read throws on `error` only in the OrThrow variant (`stampable-campaign-repository.ts:57`). The throw propagates through `stampPosBill` into the route's `afterCommit` (`transactions.ts`), so the close still answers 0 and `stamp_outcome` stays NULL. The lenient resolver stays in the staff routes (`scan/stamp/route.ts:40`, `by-member/route.ts:34`, `reverse/route.ts:34`) and in `/member/query` (`query-member.ts:58`), as ruled. Test `pos-stamps.postgrest.db.test.ts:162`: a faulted first read leaves the outcome NULL and points at 12, two retries give card 1 and outcome `stamped`. The dev's red.log shows `no_campaign` before the fix. |
| M1 tag UPDATEs fail silently | **closed** | Stamp tag `107:114-118` and reversal tag `107:174-177` use `GET DIAGNOSTICS … ROW_COUNT; IF <> 1 RAISE`. The raise rolls back the whole RPC (including `apply_stamp` / `reverse_stamp`), so the sale stays NULL or `stamped` for the retry. Tests `db.test.ts:314` and `:324` use a rolled-back skip-trigger, and the retry then succeeds. The new slot-release UPDATE has the same guard (`107:181-184`). |
| M3 FK without an index | **closed** | `107:36-37` adds `CREATE INDEX IF NOT EXISTS idx_pos_transactions_stamp_event … WHERE stamp_event_id IS NOT NULL`. Confirmed in `pg_indexes` inside my double-apply transaction. Test `db.test.ts:335`. |
| M4 close waits for the mint | **closed** | `pos-stamps.ts:38-42` hands `afterCommit(… 'stamp card reward' …)` to `runAfterResponse` (`src/lib/after-response.ts`). Details under "M4 analysis". `m4-close-latency.log` (next dev, load 33-42 on 8 cores): with the mint inline, completing close p95 was +117, +167 and +34 ms over non-completing across three runs. After the move it is +1 and +24 ms. Coupons minted in every run: 43 of 43 completing closes. |
| M5 replay not visible in the log | **closed** | `pos-stamps.ts:34-35` logs `replay=true|false`, and `-` for no_sale, no_member and no_amount (`log.ts` renders null as `-`). Test `postgrest.db.test.ts:177`. |
| M6 a missing card or event is labelled `card_completed` | **closed** | `107:154-156` returns `not_stamped` when the event→card join finds nothing: the event was deleted (FK SET NULL) or the card is gone. A completed card still returns `card_completed` (`:157-159`). Nothing is recorded and no slot is freed, which is correct because no reversal happened. Test `db.test.ts:270`. |
| M2 no repair path for a failed stamp step | open (optional, not in the r2 brief) | Unchanged. Note: S2 now leaves read errors undecided as well, so more sales depend on a till retry that Eats365 has no reason to send after a 0. This is strictly better than recording a wrong final decision. A same-day sweep over `stamp_outcome IS NULL` would close both. |

### S1 analysis (focus 1)

- **Cap invariant.**
  - Only `eats365_pos_unstamp` frees a slot, and only on the `reversed` path. That path is reached only after `reverse_stamp` has taken one stamp off the card in the same transaction.
  - Unreleased slots (= stamp events whose key the unique index still holds) therefore equal stamps minus POS reversals, which is ≤ cap per (campaign, HK day).
  - Net stamps = stamps − all reversals ≤ unreleased slots ≤ cap. A void + re-ring loop gains nothing: each re-ring stamp is matched by the reversal before it.
- **Concurrent close of another bill.**
  - The void holds the in-progress card row (`107:150-153` `FOR UPDATE OF c`, then `reverse_stamp`) until commit.
  - The other bill's `apply_stamp` takes the same card lock first (`050:168-171`). It then inserts after the suffixed key has committed and gets the freed slot.
  - If the other bill wins the lock, it sees the slot taken (`already_stamped_today`). That is the N1 ordering below.
  - No new lock cycle exists. The only extra row lock is on the voided sale's own stamp event, and no other path locks that row while it waits for the card.
- **Staff scan in between.** The freed slot is shared, so a staff scan after the void can take it. The re-rung bill then gets `already_stamped_today`. The member still ends the day with the cap's worth of stamps.
- **Double void.** The second call returns `already_reversed` (`107:143`) and frees nothing.
- **Void after completion.** It returns `card_completed`, keeps the stamp and frees nothing.
- **Void at zero.** If a staff reversal already emptied the card, the void returns `at_zero`, records `voided` and frees nothing. The invariant holds.
- **Void on a later HK day.** The void frees the past day's slot, which no one can use. Harmless.
- **Unique index.** `uq_events_stamp_dedup` is on (restaurant_id, member_id, dedup_key) where type = 'stamp'.
  - The suffixed key is unique because `pos_transactions.id` is unique and a sale reaches `reversed` once.
  - `apply_stamp` keys are `<uuid>:<date>` or `<uuid>:<date>:<n>` (`050:185-196`, `stamp-dedup-key.ts`), so they can never collide with `…:void:…`.
- **Other readers of `dedup_key`.** A grep of `src/` and every migration finds none. Only 050 (the index and `apply_stamp`) and 107 touch it, and nothing counts stamp events by key.

### M4 analysis (focus 5)

- **Inside a route handler.** `after()` (Next 16.4.6, `node_modules/next/dist/server/after/after.js`) queues the callback on the request's `AfterContext`, which runs it after the response closes.
  - The close route uses the default Node runtime, and nothing sets `runtime` or `dynamic`.
  - The bundled docs list `after` as supported on a Node server and in `next start` self-hosting. On SIGTERM the server drains pending `after()` callbacks (`docs/01-app/02-guides/self-hosting.md:269-271`, `start-server.js:378-379`).
- **Outside a request scope.** `after()` throws `` `after` was called outside a request scope ``. `runAfterResponse` catches that, and any other synchronous throw from `after` such as a missing `waitUntil`, then runs the work inline and awaits it. Tests and scripts behave as before. The unit test covers both branches.
- **Errors.** The work is `afterCommit(...)`, which never rejects; it logs `after-commit stamp card reward failed: <message>`. A rejection inside `after()` would only be logged by Next.
- **No send is reachable.** `completePosStampCard` mints through `mintRewardCoupon` only (`complete-stamp-card.ts:43-47`). The postgrest test asserting no messaging call on a POS completion still passes.
- **Close still answers `message_code 0`.** Shown in every test and in the latency log.
- **Next card.** If a later bill opens the next card before the deferred `openNextStampCard` runs, the insert hits `uq_member_stamp_card_inprogress`, which `openNextStampCard` tolerates (`stamp-card-repository.ts:75`).
- **Lost reward vs EATS-005.**
  - Before r2, a crash mid-close also lost the mint, because the till's retry replays `stamped` and a replay never mints.
  - The new exposure is a restart in the short window between the answer and the mint. Next's graceful shutdown narrows it, but a hard kill or a drain timeout leaves it.
  - EATS-005's kanban text names exactly this case ("since r2 the mint runs after the till's answer, so a process restart in between also loses it"). It prescribes a reward-issued marker or a reconcile of completed cards with no `reward_redeem` event, which covers it.
  - No uncovered loss mode found. Condition: EATS-005 must be built as a reconcile or stored marker, not as an in-process retry only, since an in-process retry dies with the process.

### Migration 107 (focus 7)

- Still idempotent: `ADD COLUMN IF NOT EXISTS`, constraint drop then add, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`. Applied twice in one transaction with no error, then rolled back.
- Grants inside that transaction (`has_function_privilege`):

| Function | anon | authenticated | service_role | SECURITY DEFINER | search_path |
|---|---|---|---|---|---|
| `eats365_lock_sale` | f | f | t | t | `public, pg_temp` |
| `eats365_pos_stamp` | f | f | t | t | `public, pg_temp` |
| `eats365_pos_unstamp` | f | f | t | t | `public, pg_temp` |
| `eats365_pos_event_data` | f | f | t | f | `public, pg_temp` |
| `eats365_lock_order` | f | f | t | f | `public, pg_temp` |

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

None.

## 🟢 Minor (Optional)

### N1. If the corrected bill is closed before the wrong one is voided, the visit's stamp is still lost
- **Where:** `supabase/migrations/107_eats365_pos_stamps.sql:97-120` (the stamp decision is final) with `:178-184` (the slot is freed only at void time).
- **Problem:** the S1 fix covers the order void → re-ring. When the cashier rings and closes the corrected bill B first and voids the wrong bill A afterwards, B is decided as `already_stamped_today` and replays that forever. The void of A then frees a slot that nothing claims.
- **Repro** (local Postgres, one transaction, rolled back, cap 1, my run):

  | Step | Result |
  |---|---|
  | close A → stamp A | `stamped` |
  | close B → stamp B | `already_stamped_today` |
  | void A → unstamp A | `reversed` |
  | retry stamp B | `{"replay": true, "outcome": "already_stamped_today"}` |

  Final state: card 0, points 12, outcomes `sale:A=reversed, sale:B=already_stamped_today`. Points follow the corrected bill; the stamp does not.
- **Risk:** low. This needs the less common ordering. The freed slot stays usable for the rest of the HK day, so a staff scan restores the stamp, and the cap is never exceeded.
- **Fix options:**
  - **(a) Record it** in the spec's Explicitly Not Handled ("a corrected bill closed before the wrong bill is voided earns no stamp; staff can scan the same day"). No code change.
  - **(b) Handle it in the unstamp.** On a `reversed` unstamp, look for a same-HK-day sale of the same member on the same integration with `stamp_outcome = 'already_stamped_today'` and re-run the stamp for it inside the same lock discipline. This adds a second sale lock inside unstamp, so lock ordering needs care. Only worth it if the pilot shows this ordering.
- **How to show it fails:** the sequence above as a DB test: expected card 1, actual 0.

## ✅ Strengths

- **S1** is the smallest change that meets the ruling. The voided stamp event stays in the ledger for audit, its sale key stays on it, and the raise-unless-one-row guard keeps the release atomic with the reversal.
- **The S1 invariant test** drives seeded random sequences of bills, voids, staff scans and staff reversals at cap 1 and cap 2, and asserts card ≤ cap and net = card after every step. That is the right shape for a cap invariant.
- **S2** keeps the lenient resolver where a null is harmless (staff, `/member/query`) and makes only the persisting caller strict. The fault injection hits exactly one `stamp_campaigns` read through the real PostgREST client.
- **M4** has before/after numbers with interleaved scenarios, and the mint count is checked in every run.

## Open Questions

1. N1: record it in the spec's Explicitly Not Handled (my recommendation for the POC) or handle it in code? This is a product call for main.
2. `after()` drain on the prod box: Next drains pending `after()` callbacks on SIGTERM. Whether the Forge supervisor stop sends TERM and waits long enough (supervisor's default `stopwaitsecs` is 10 s) is (unconfirmed — looked in: `node_modules/next` start-server and the self-hosting doc only; the Forge daemon config was not checked). The dev also lists `next start` behaviour as unverified (measured on `next dev`). EATS-005 covers the loss either way.
3. Bookkeeping outside my `files_allowed`, for main:
   - `reviews/2026-12-06-eats365-pos-stamps-review` should be set to `status: superseded`, `superseded_by: reviews/2026-12-06-eats365-pos-stamps-r2-rereview`.
   - `INDEX.md` / `active/reviews.md` need this review's line.

## Verdict: APPROVED

The brief's term is APPROVED. No open 🔴 or 🟡 findings. S1, S2, M1, M3, M4, M5 and M6 are closed with evidence. N1 is optional.

## Next Steps

- Main: rule on N1 (spec line or code) and do the bookkeeping in Open Question 3.
- EATS-005 stays required before the production release, built as a stored marker or reconcile (see M4 analysis).
