---
id: reviews/2026-12-06-eats365-pos-stamps-review
type: review
author: verifier
mode: re-review
created: 2026-12-06
status: superseded
supersedes: null
superseded_by: reviews/2026-12-06-eats365-pos-stamps-r2-rereview
related: [specs/2026-12-05-eats365-pos-stamps, threats/2026-12-05-eats365-pos-stamps, plans/2026-12-05-eats365-pos-stamps, artifacts/2026-12-05-eats365-pos-stamps-impl, artifacts/2026-12-05-eats365-pos-stamps-dev-handoff, kanban:EATS-004]
---

# Code Review: EATS-004 stamps from Eats365 POS bills (PR #266)

## Summary

Range `5952d6ed..a2232f18` (PR #266 head on origin = `a2232f18`, merge base with `feature/eats365-p2-pos-terms-forms` = `5952d6ed`; matches the brief). No earlier review of this item exists, so this is a first full review dispatched as `re-review`; `supersedes: null`.

The design is sound. Migration 107 reuses the staff path's `apply_stamp` / `reverse_stamp` (050) instead of copying them. It stores one stamp decision per sale (`stamp_outcome`), and every new RPC takes the same advisory order lock (`eats365_lock_order(integration, 'sale:<ref>')`) that the P1 close and void RPCs take. I found no deadlock cycle, no double stamp, no double mint and no cross-tenant path. The tests run on real Postgres and PostgREST. I re-ran them: 4 files, 64 tests green. The migration applies twice in one transaction without error.

Two should-fix findings:
- **S1:** a void followed by a corrected re-ring of the bill (the till's normal correction flow) loses the visit's stamp at the default cap of 1. The member gets the points back, but not the stamp. I reproduced this on local Postgres.
- **S2:** the campaign read before the stamp RPC swallows database errors and returns "no campaign". The RPC then records `no_campaign` as the sale's final decision, so a transient read error loses the stamp permanently, and a retry cannot repair it. This is a gap in R6 ("completed by a retry").

There are no critical findings.

Verdict: **CONDITIONAL** (the brief's CHANGES_REQUESTED). S2 is fixed, and S1 is either fixed or accepted by main as a product ruling.

## Focus checklist (brief `fixed` items)

| # | Focus | Result | Evidence |
|---|---|---|---|
| 1 | 107 RPCs: SECURITY DEFINER + search_path, EXECUTE service_role only | Pass | `pg_proc` on local DB: `eats365_lock_sale`, `eats365_pos_stamp`, `eats365_pos_unstamp` are `prosecdef=t`, `search_path=public, pg_temp`. `eats365_pos_event_data` is not definer (pure IMMUTABLE SQL, no table access). `has_function_privilege` returns false for anon/authenticated on all four new functions and on `eats365_lock_order` (checked inside the double-apply transaction). |
| 1 | Member, campaign and sale re-checked against the integration's restaurant | Pass | `107:41-45`: the sale is found by (integration, restaurant, key, type sale) joined to `pos_integrations.restaurant_id`. `107:75`: the member must be the sale's member. `107:92-96`: the campaign must belong to `p_restaurant_id`, else RAISE. `apply_stamp` re-checks both again (050:153-166). Covered by DB test "B's member through A's integration". |
| 1 | Lock order vs apply_stamp / reverse_stamp / P1 close and void | Pass | Every POS path takes the advisory lock on `sale:<ref>` first, then the sale row, then the card row (inside `apply_stamp`/`reverse_stamp`, or at `107:133-136`). The staff path takes only the card lock. The P1 close/void take the advisory lock, then sale or reversal rows, then the members row via `adjust_member_points`. Stamps never lock `members`: the events and card FK inserts take KEY SHARE, which does not conflict with the points UPDATE. Points and stamps run in separate transactions. No cycle exists. |
| 1 | Close retry racing a void; two concurrent closes | Pass | Same advisory key, so they serialize. I walked all four orderings of {close-points, void-points, stamp, unstamp}. The result is either `reversed`, or `voided`/`not_stamped` with no stamp. Never a stamp that survives its void. Two closes of the same ref: the second close RPC returns `duplicate` and the second stamp call replays. |
| 2 | Idempotency per (integration, sale key) | Pass, but see S2 | `stamp_outcome` replay (`107:72-74`). A NULL outcome (step threw) is decided by the next `duplicate` close. Void before close → `voided` (`107:80-83`). Double void → `already_reversed` (`107:126`). |
| 3 | Void tags its reversal event by time + card under lock | Pass; harden (M1) | `107:149-153` matches on `created_at = now()` (transaction start, which equals the `DEFAULT NOW()` of `reverse_stamp`'s insert in this transaction), the card id, `actor_user_id IS NULL` and `NOT data_json ? 'sale_key'`. A staff reversal can't match: staff always passes the session user id as actor (`scan/stamp/reverse/route.ts:37-41`), and it runs in another transaction with a different `now()`. Another POS unstamp on the same card waits on the card row lock (`107:136`), and its event is already tagged when it commits. The only gap: a zero-row match fails silently (M1). |
| 4 | Daily cap shared with staff scans | Pass | `apply_stamp(…, campaign.max_stamps_per_day)` is the same cap source as the staff routes (`scan/stamp/by-member/route.ts:44`). The DB tests "same-day staff scan with cap 1 (both orders)" and "cap 2" pass. |
| 5 | Completion mints exactly as the staff path; no send from POS; staff still sends | Pass | `completeCard` is shared (`complete-stamp-card.ts:48-66`): same coupon builder incl. `posTerms` (`mint-and-deliver-reward.ts:75-93`), same `reward_redeem` event, same `openNextStampCard`. The POS path calls `mintRewardCoupon` only. `emitEvent` dispatches only to POS-integration listeners, never to WhatsApp (`tenant-listener-resolver.ts:23-48`), the same as the P1 close events. The postgrest test asserts that no messaging function is called on a POS completion and that the staff completion still sends. |
| 6 | `extra_information` shape vs api.yaml 20250410 | Pass | Fetched `docs.eats365pos.net/yaml/api.yaml` (`info.version: 20250410`). `member.extra_information`: array, `maxItems: 5`, items `{title: {default, tc?, sc?, en?}, value: string}`. The mapper (`stamp-progress.ts:19-24`) sends one item with exactly those keys, and the value carries only counts and the campaign name (R5). |
| 7 | Close/void still answer 0; points unchanged from P1 | Pass | The close/void RPCs are untouched. Last visit and events still run only on `closed` (`transactions.ts:49-55`). The stamp and unstamp steps are wrapped in `afterCommit`, which never throws. `transactions.test.ts` "stamp RPC fails → still 0". |
| 8 | Migration idempotent (double apply, rolled back) | Pass | `BEGIN; \i 107; \i 107; ROLLBACK` on local Supabase: no error, grants as above. |

## 🔴 Critical (Must Fix)

None.

## 🟡 Important (Should Fix)

### S1. A void followed by a re-ring of the corrected bill loses the stamp (default cap 1)
- **Where:** `supabase/migrations/107_eats365_pos_stamps.sql:142-154` (unstamp), together with `050:187-205` (the dedup slot is a unique `dedup_key` on the stamp event, which `reverse_stamp` never releases).
- **Problem:** the void takes back the stamp but leaves the original stamp event's `dedup_key` in place. The day's slot therefore stays used. The Eats365 docs describe void as the action for an order "placed incorrectly", so void then re-close is the till's normal correction flow. With `max_stamps_per_day = 1` (the default), the re-rung bill returns `already_stamped_today`.
- **Repro (local Postgres, rolled back):** cap 1. Close A → stamp A `stamped` (1). Void A → unstamp A `reversed` (0). Close B → stamp B `already_stamped_today`. Final state: card 0, points 12. Points come back for the re-ring and the stamp does not. The dev's live walk hit the same thing and raised the cap to 3 to continue (`ac6-live-walk.log:2`).
- **Risk:** members silently miss stamps on corrected bills, and the points and stamps ledgers disagree for the same visit. This is a support and dispute cost at a pilot restaurant.
- **Fix:** in `eats365_pos_unstamp`, after a `reversed` outcome, release this sale's slot on its own stamp event only, keeping the row for audit. For example: `UPDATE events SET dedup_key = dedup_key || ':void:' || p_sale_key WHERE id = v_sale.stamp_event_id` (the partial unique index then no longer holds the base slot). Staff corrections stay unchanged. Add a DB test: cap 1, bill A, void A, bill B → `stamped`, card 1. This can't be farmed: each freed slot belongs to a stamp that was taken back, so the net stamps per day stay ≤ cap.
- **Note:** this is a product decision. Main can accept the current behaviour instead (see the rating below).

### S2. A failed campaign read is recorded as a final `no_campaign`, and the retry can't repair it
- **Where:** `src/application/eats365-crm/pos-stamps.ts:26-29` → `stampable-campaign-repository.ts:20-49` and `stamp-campaign-repository.ts:22-30`. Both reads drop the supabase `error` and return `null` on any failure. Then `107:84-89` records `stamp_outcome = 'no_campaign'`, and `107:72-74` replays it forever.
- **Problem:** R6/AC-2 promise that a failed stamp step is completed by the retry. That holds when the step throws (outcome stays NULL), but this failure is swallowed. A transient PostgREST, network or pool error on the campaign lookup becomes a permanent "this bill had no campaign" decision. A real duplicate close from the till then replays `no_campaign` and never stamps. (In the staff path the same swallow is harmless: staff see `no_active_campaign` and scan again. Nothing is persisted.)
- **How to show it fails:** in `pos-stamps.postgrest.db.test.ts`, make `findStampableCampaignForMember`'s underlying query return `{ data: null, error }` once, then send the close and its retry. Expected: 1 stamp. Actual: 0 stamps, with `stamp_outcome = 'no_campaign'` on the sale.
- **Fix:** give the POS path a resolver that throws on a query `error` and returns `null` only for a real "no rows" result (PGRST116 for `.single()`, empty data for the honour query). Use it in `stampPosBill`, so a failed read leaves the outcome NULL for the retry. The staff and `/member/query` callers can keep the lenient one.

## 🟢 Minor (Optional)

- **M1. The two event tags fail silently on a zero-row match.** `107:100-103` (stamp, by `dedup_key`) and `107:148-153` (reversal, by `now()` + card). Both matches are correct today (focus 3). But if `reverse_stamp` ever moves to `clock_timestamp()`, or a trigger rewrites rows, the UPDATE matches 0 rows, and the sale is still marked `stamped`/`reversed` without the R4 audit fields. Fix: `GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE …`. This rolls back the step and leaves the outcome NULL for a retry.
- **M2. A failed stamp step has no repair path except a till retry, and the till does not retry after a 0.** R6 is met as written. But `afterCommit` answers 0, so Eats365 has no reason to resend the close, and a stamp step that threw stays `stamp_outcome IS NULL` with only a `console.error` line. One known trigger: two bills for the same member closing at the same instant with no open card. Both `apply_stamp` calls insert a card, the second hits `uq_member_stamp_card_inprogress` (050:63) and throws. The race is the staff path's own, so it's pre-existing. A later sweep over `type='sale' AND member_id IS NOT NULL AND amount > 0 AND stamp_outcome IS NULL` would close the gap. It would have to run on the same day to keep the cap semantics.
- **M3. `pos_transactions.stamp_event_id` has a FK to `events(id)` but no index.** At `107:25`, every DELETE on `events` (member cascade, tenant cleanup) scans `pos_transactions` for references. Add `CREATE INDEX IF NOT EXISTS … ON pos_transactions(stamp_event_id) WHERE stamp_event_id IS NOT NULL`.
- **M4. The close answer now waits for the stamp step.** `transactions.ts:56`: the campaign read (1–2 queries) plus the RPC, and on a completion also the card, reward, coupon insert, event and next-card calls. All of it runs before `message_code 0` is returned. R6 says the step must not slow the answer "beyond today's bounds", and the evidence has no latency number for that. Either measure p95 of close with and without the stamp step, or move the completion mint after the response.
- **M5. Replays log the same outcome as first decisions.** `pos-stamps.ts:30` logs `stamp=stamped` for a replay too (`ac6-app-log.log` lines 3–8), so the log can't tell a retry from a new stamp. Add `replay` to the log fields.
- **M6. A missing card is labelled `card_completed`.** `107:137-138`: if the stamp event was deleted (FK `ON DELETE SET NULL` leaves `stamp_event_id` NULL) or the card is gone, `v_card.id IS NULL` returns `card_completed`, which is misleading in the void log. Return `not_stamped` or a separate outcome for that case.

## Dev's noted behaviours: ratings

| Behaviour | Rating | Reasoning |
|---|---|---|
| A voided stamp still uses up that day's cap slot | **should-fix (S1)** | Correct as reuse of `reverse_stamp`, but the POS has a void-and-re-ring flow that the staff path lacks. At the default cap of 1 it loses the corrected bill's stamp while the points come back (reproduced above). Releasing only the voided sale's own slot can't be farmed. If main prefers parity with staff corrections, accept it and record it in the spec's Explicitly Not Handled. |
| A bill that got no stamp is never stamped by a later retry | **accept** | Deterministic per sale, matches R2, and it blocks a retry arriving after midnight from claiming a new day's slot. It holds only if the recorded decision came from a successful read. A swallowed read error must not be recorded as a decision (S2). |
| A failed reward mint after completion is not retried | **accept for the POC; fix before production release** | It matches the staff path. The mint is one insert with 3 code retries and is logged, and `apply_stamp` opens the next card itself on the next stamp, so the member isn't blocked. Unlike the staff path, though, no cashier sees the failure, so the member silently loses a reward they earned (money owed). Before the production release, add a mint-state column or a reconcile of `completed` cards with no `reward_redeem` event. |

## ✅ Strengths

- Reuses the staff path's `apply_stamp` / `reverse_stamp` instead of copying them, so the cap, dedup, card snapshot and completion can't drift between staff and POS.
- One decision per sale under the P1 order lock. This handles retry, void-before-close and double void without new lock types.
- Tenant checks in depth: the sale is scoped by integration + restaurant + join, the member must equal the sale's member, the campaign is restaurant-scoped in the RPC and again in `apply_stamp`. Grants match 050/104.
- Mint/deliver split. Only the call that completed the card mints, the staff refactor keeps the original order (mint → deliver → event → next card), and a test proves the staff path still sends.
- Strong evidence: red-before/green-after on real Postgres and PostgREST, plus a curl walk with cleanup.

## Open Questions

1. S1 is a product call: should a voided POS stamp free its day slot? My recommendation is yes, for the POS path only.
2. Eats365's timeout for `/transaction/close` isn't stated in api.yaml (only `/point-conversion/redeem` mentions a retry 3 s after a timeout). M4's latency budget needs that number from the sandbox.
3. `reviews/2026-12-04-eats365-p2-pos-terms-review` still says `status: active` although superseded (the dev's handoff notes this). It is outside my files_allowed. Main should flip it.
4. INDEX.md was not updated with this review: it is outside this brief's `files_allowed`. Main should add the line.

## Verdict: CONDITIONAL

The brief's term for this is CHANGES_REQUESTED. Conditions for re-review:
1. S2 fixed, with a test showing that a failed campaign read leaves the sale undecided and the retry stamps once.
2. S1 either fixed with the cap-1 void → re-ring DB test, or explicitly accepted by main and recorded in the spec's Explicitly Not Handled.

M1–M6 are optional.

## Next Steps

- Main: rule on S1. Send S2 (and S1 if fixed, plus any of M1/M3/M5 that are cheap) to a cold `dev` round on `feature/eats365-p2-pos-stamps`. Then dispatch a `re-review` (`-r2`) limited to S1/S2 and the regressions their fixes could cause.
