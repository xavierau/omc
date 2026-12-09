---
id: artifacts/2026-12-05-eats365-pos-stamps-impl
type: artifact
author: dev
created: 2026-12-05
status: active
supersedes: null
superseded_by: null
related: [specs/2026-12-05-eats365-pos-stamps, threats/2026-12-05-eats365-pos-stamps, plans/2026-12-05-eats365-pos-stamps, artifacts/2026-12-05-eats365-pos-stamps-dev-handoff, tests/evidence/2026-12-05-eats365-pos-stamps, kanban:EATS-004]
---

# EATS-004 implementation note: stamps from Eats365 POS bills

Stage: POC (`WT_STAGE=poc`). Branch `feature/eats365-p2-pos-stamps`, stacked on `feature/eats365-p2-pos-terms-forms`.

## Files Changed

| File | Lines | Purpose |
|---|---|---|
| `supabase/migrations/107_eats365_pos_stamps.sql` | 167 new | `pos_transactions.stamp_outcome` + `stamp_event_id`; `eats365_pos_stamp`, `eats365_pos_unstamp` (SECURITY DEFINER, service_role only) and two helpers (`eats365_lock_sale`, `eats365_pos_event_data`) |
| `src/infrastructure/supabase/repositories/eats365-pos-stamp-repository.ts` | 64 new | RPC wrappers + `findMemberStampProgress` |
| `src/application/eats365-crm/pos-stamps.ts` | 43 new | `stampPosBill` (resolves the campaign with `findStampableCampaignForMember`, mints on a fresh completion), `unstampPosBill`; logs Sid + sanitised reference + outcome |
| `src/application/eats365-crm/transactions.ts` | +13 −4 | close: stamp step after the points commit on `closed` **and** `duplicate`, member + final_price > 0; void: unstamp step; refund untouched |
| `src/application/complete-stamp-card.ts` | +29 −10 | shared `completeCard(params, mint)`; staff path unchanged; new `completePosStampCard` mints without delivery |
| `src/application/mint-and-deliver-reward.ts` | +6 −3 | `mintRewardCoupon` exported (the mint half); `mintAndDeliverReward` = mint + deliver as before |
| `src/domain/eats365/stamp-progress.ts` | 24 new | `extra_information` item mapper (R5) |
| `src/application/eats365-crm/query-member.ts` | +18 −2 | `/member/query` adds `extra_information` when a stampable campaign exists |
| tests | see Tests | |
| `.claude/kanban.json` | +27 | EATS-004 card (in progress) |

## Key Decisions

- **Reuse, not copy, of 050.** `eats365_pos_stamp` calls `apply_stamp(…, actor NULL, campaign.max_stamps_per_day)`, so the dedup key (`campaign:HK-date[:n]`), the daily cap shared with staff scans, card creation/snapshot and completion are the staff path's own code. It then merges `{source, pos_integration_id, sale_key}` into the event `apply_stamp` wrote (found by its unique dedup key) and sets `events.source = 'eats365'`. `eats365_pos_unstamp` calls `reverse_stamp(…, actor NULL)` and tags the reversal event it wrote (identified under the card lock: same txn `created_at = now()`, card id, no sale_key yet).
- **One decision per sale (R2).** The sale row stores `stamp_outcome` (`stamped | already_stamped_today | no_campaign | voided | reversed`); a later call replays it (`replay: true`). A close whose stamp step never ran (it threw after the points committed) has `stamp_outcome NULL`, so its retry, which reaches the RPC as a `duplicate` close, decides it then. All calls take migration 104's order lock (`eats365_lock_order(integration, sale key)`), the same lock close/void/refund use.
- **Campaign choice in TS.** The fixed item says the campaign is the one `findStampableCampaignForMember` picks, so the app resolves it and passes `p_campaign_id` (NULL = none, recorded as `no_campaign`); the RPC re-checks the campaign belongs to the integration's restaurant (raises otherwise) and that `p_member_id` is the sale's member (R1).
- **Void.** Takes back only the stamp recorded on this integration's `sale:<ref>`, once, while its card is `in_progress`; a completed card returns `card_completed`, keeps stamp and reward, and is logged. A void before any stamp marks the sale `voided` so a later close retry cannot stamp. A void before its close: the close finds the void row and records `voided`.
- **Mint split (R7).** Only the RPC call that completed the card (`replay: false`, `completed: true`) mints, so a retry never mints twice. The POS completion writes the same coupon (reward, terms incl. POS till terms, expiry), the same `reward_redeem` event and opens the next card, through the shared `completeCard`; it never calls `deliver` (no celebration, QR or nudge).
- **`extra_information` (API 20250410 member schema):** array (max 5) of `{title: {default, tc, sc, en}, value: string}`. We send one item: title Stamps / 印花, value `"<count>/<required> — <campaign name>"`. Progress is the member's in-progress card on the stampable campaign, else `0/<campaign stamps_required>`. Omitted when no stampable campaign.
- **Daily slot of a voided stamp.** `reverse_stamp` doesn't free the day's dedup slot (staff corrections behave the same), so a voided bill's stamp still counts against that day's cap. Seen in the live walk (cap 2: w-3 capped after w-1 was voided). Matches "same dedup-key / daily-cap rule as apply_stamp".
- **Dropped by main ruling 2026-12-05:** the "Eats365 bill" stamp-history label and AC-7. No stamp history list exists in the dashboard; no UI or i18n in this slice.

## Tests

- `src/application/eats365-crm/__tests__/pos-stamps.db.test.ts`: 16 RPC tests on real Postgres (AC-1, AC-2 R2 part, AC-3, AC-4). Red 16/16 before 107 (`red-db.log`), green 16/16 after.
- `src/application/eats365-crm/__tests__/pos-stamps.postgrest.db.test.ts`: 7 tests through the real close/void/member-query routes + PostgREST (AC-1, AC-2 incl. a throwing stamp step then retry, AC-3, AC-5 both paths, AC-6). Red at import before the repository existed (`red-postgrest.log`); the first run after it (`green-postgrest.log`) failed one assertion of the test itself (NUMERIC printed `30.00`, the cast was fixed in the test); then green 7/7 with the RPC suite (`green-db.log`, 23/23).
- `src/domain/eats365/__tests__/stamp-progress.test.ts`: 2 (R5 keys).
- `src/app/api/integrations/eats365/__tests__/transactions.test.ts`: +5 wiring tests (closed/duplicate stamp args, no member / zero price, RPC failure → 0, void unstamps, refund doesn't).
- All eats365 DB/postgrest suites: 12 files, 195 tests green (`green-db-all-eats365.log`). Gate: `ac8-gate.log`.

## Deferred / Tech Debt

- A completion whose mint throws (after the stamp committed) is logged and not retried, the same as the staff path; the card stays completed without a coupon. A mint-state column would make it retryable.
- `findMemberStampProgress` + `findStampableCampaignForMember` add 2–3 reads to every `/member/query`.
- Event-dispatch listeners are not notified for POS stamp events (written in SQL, as staff stamps are).

## Review Hand-off

- `eats365_pos_unstamp` identifies the `stamp_reversal` event it tags by `created_at = now()` + card id + `actor NULL` + no `sale_key`, under the card lock. Check that this is unique enough.
- The `stamp_outcome` replay means a capped or no-campaign close is final for that order (a retry next day won't stamp). Intended.
- `pos_transactions.stamp_event_id` FK `ON DELETE SET NULL` to events.
