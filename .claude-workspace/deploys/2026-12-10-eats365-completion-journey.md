---
id: deploys/2026-12-10-eats365-completion-journey
type: deploy
author: dev
created: 2026-12-10
status: executed
supersedes: null
superseded_by: null
related: [kanban:EATS-001, deploys/2026-12-09-eats365-release-runbook, artifacts/2026-12-09-eats365-release-handoff, specs/2026-12-07-stamp-reward-retry, threats/2026-12-07-stamp-reward-retry, artifacts/2026-12-10-eats365-completion-handoff]
---

# Journey: an Eats365 bill completes a stamp card on production (OhMyClient, TEST rows)

**Outcome: PASS, 2026-12-10 02:37–02:40Z.** One TEST bill took the TEST member's Lover Card from 9/10 to 10/10.
In the same statement that inserted the reward coupon `21db16e4-b709-4136-b5ec-dfda71471109` (reward "10% Off"), the
108 trigger set `stamp_card_id` to the card, `reward_issued_at` and `reward_coupon_id`. A repeat of the same bill and a
second bill the same day minted nothing more. The reconcile found nothing to do. The till lists the coupon. No
WhatsApp message was queued anywhere, the Lover Card campaign and the "10% Off" reward are byte-identical before and
after, and the TEST integration is inactive again (a call with its key gets 401).

This closes the step the 2026-12-09 release could not run (`deploys/2026-12-09-eats365-release-runbook` § Not run).
Go: the owner, 2026-12-10 ("go defaults", decision 2a: seed the TEST card to 9/10, then close one test bill), relayed
by main. Prod unchanged: release `91bb0a00` (`main@31f68524`), BUILD_ID `-7jVaN5sTDiNNF1iBbGuU`. Develop
`ef36ddb7` has no change under `src/`, `supabase/` or `scripts/` against it. Stage: POC.

## Scope
- Restaurant OhMyClient `2e578557-e903-4b1d-877e-598b43956c39` only. Every helper checks the restaurant name first.
- Rows written: the TEST card `db4b086b-d809-4838-aa9d-ba5cf4609f74` (seed, then the stamp RPC), the TEST member
  `a4feb399-3585-488b-9005-0a1d29b540cc` (points), the TEST integration `374711d4-6dfb-4e46-9eb2-00a0133c334c` (key,
  status), and the rows the journey created: 2 `pos_transactions`, 7 events, 1 reward coupon, the next card
  `58f98f66-ed40-4e8f-b34f-16d433c37d7f`, and 2 `integration_settings_audit` rows.
- Not written: campaign Lover Card `61196f36-…`, reward "10% Off" `33a1f2fb-…`, any other member or restaurant. No row
  was deleted.
- Access as on 12-09: `forge@34.158.58.133`, one-off `tsx` helper with the site env, SQL through the Supabase
  Management API (token read on the box, never printed), curl to `https://app.ohmyclient.io/api/integrations/eats365`.
  No password entry, dashboard login or impersonation. Helpers and the raw logs are in
  `/home/forge/backups/2026-12-10-eats365-complete/` (dir 700, files 600/700). They are not committed.

## Pre-flight (read-only, 02:37:51Z = journey start)
- TEST card `db4b086b…`: `in_progress`, **2/10**, `stamps_required 10`, `reward_id 33a1f2fb…` (Lover Card's reward,
  snapshotted 12-09), no completion or reward markers.
- **Card schema:** stamps are a count. `apply_stamp` (050) completes the card when `stamps_count + 1 >=
  stamps_required`, so the seed needs no fabricated stamp events. The events ledger is an audit trail that the
  completion does not read.
- **Daily cap:** Lover Card allows 2/day. The cap is a pair of event dedup slots `<campaign>:<HK date>:1|2`, and the
  HK date is `(now() AT TIME ZONE 'Asia/Hong_Kong')::date` = 2026-12-10. The TEST member had **0 stamp events for
  2026-12-10**, so both slots were free.
- **No send path** (code at the prod SHA):
  - The POS completion `completePosStampCard` passes no deliver function.
  - The "X to go" nudge is only called from the staff-scan `apply-stamp-use-case`.
  - `reward_redeem` (source `stamp_campaign`) dispatches only to active POS integrations, and eats365's event list is
    empty.
  - No cron or queue reads coupons or `reward_redeem` to send.
- Integration `inactive` since 2026-12-09 04:54:40Z, old key shredded.
- Global baseline G0 (`box-global-db.log`): coupons 588, member_stamp_cards 1, pos_transactions 6, events 13,677,
  whatsapp_messages 9,258, integration_settings_audit 0, outbound queued since start 0, completed cards pending a
  reward 0.
  - Lover Card: active, 10, 2/day, `updated_at 2026-07-08T08:22:39Z`, row md5 `2a115881c43324ee682521e265dbc086`.
  - "10% Off": active, no till terms, `updated_at 2026-07-08T08:21:45Z`, row md5 `989625c0da47c06ef1b05ddfdf9605b5`.

## Steps (UTC)
| time | step | result |
|---|---|---|
| 02:38:44 | **Seed** (`box-seed.log`): one `UPDATE member_stamp_cards SET stamps_count = 9` guarded by id, TEST member, Lover Card, the OhMyClient name check, `status in_progress`, `stamps_count = 2`, `stamps_required = 10` | 1 row; before `stamps_count 2`, after **9**, status `in_progress`, `updated_at` 02:38:44.682Z |
| 02:38:52 | **Key**: the app's `rotateEats365Key` (CAS on the stored hash), actor null | new key only in `test-key` (600, on the box); `key_rotated_at` 02:38:52.404Z; audit row `eats365_key` |
| 02:38:54 | **Active**: the app's `setEats365Status` → `active` (CAS on `inactive`), actor null | `{ok: true, status: active}`; audit row `status` |
| 02:39:02 | C0 member/query | 200 code 0, points 15, the 12-09 TEST coupon listed, stamps `9/10 — Lover Card` (seed visible at the till) |
| 02:39:04 | **C1 close X1** (`TEST-C1210-X1`, 100) | code 0 (AC-1) |
| 02:39:23 | **C2 repeat close X1** | code 0, app log `replay=true` (AC-2) |
| 02:39:31 | **C3 close X2** (`TEST-C1210-X2`, 70) | code 0 (AC-2) |
| 02:39:47 | **C4 member/query** | code 0, both TEST coupons listed (AC-4) |
| 02:39:55 | **reconcile**: `bash scripts/cron/stamp-rewards.sh` | all zeros, exit 0 (AC-3) |
| 02:40:07 | **Inactive**: `updatePosIntegrationIfMatches` CAS active→inactive (as 12-09) | `true`, status `inactive` |
| 02:40:07 | C5 member/query, C6 close X3 with the key | **401** each, nothing written |
| 02:40:08 | `shred -u test-key` | removed |

Logs: `box-journeys.log` (requests and answers; key absent, phone `+852XXXXXXXX`), `box-journeys-db.log` (DB
snapshot S0–S5), `box-global-db.log` (G0, G1), `box-seed.log`, `box-setup.log`, `box-stamp-rewards-manual.log`,
`box-app-log-excerpt.log` (app log lines 27017–27029).

## AC-1: the bill completes the card and its reward coupon is issued once
S2 (02:39:13Z, 9 s after C1; the mint runs after the response):
- Answer `{"message_code":0}`. The sale `sale:TEST-C1210-X1` is amount 100, 10 points, `stamp_outcome stamped`. Its
  stamp event (source `eats365`, slot `2026-12-10:1`) is on card `db4b086b…`.
- Card `db4b086b…`: **`completed`, 10/10**, `completed_at` 02:39:06.404513Z, **`reward_issued_at` 02:39:06.908648Z**,
  **`reward_coupon_id 21db16e4-b709-4136-b5ec-dfda71471109`**, **`reward_failed_at` null**.
- Coupon `21db16e4…`: the **only new coupon** for the TEST member. Type **`reward`**, status `active`, description
  **"10% Off"** (Lover Card's reward `33a1f2fb…`), percentage 10, `max_uses 1`, **`stamp_card_id db4b086b…`**,
  `created_at` 02:39:06.908648Z, `expires_at` 2027-01-09T02:39:06.819Z (30 days), no till terms (the reward has none).
- `reward_issued_at` equals the coupon's `created_at` to the microsecond. The marker was therefore written in the
  coupon's insert statement by `trg_stamp_card_reward_issued`, not by a later write.
- One `reward_redeem` event (source `stamp_campaign`, `card_id db4b086b…`, `reward_name "10% Off"`, no `retry`). R4
  holds: emitted once per card, and marked as not a retry.
- The next card **`58f98f66-ed40-4e8f-b34f-16d433c37d7f`** opened `in_progress` 0/10 (`openNextStampCard`).
- `whatsapp_messages` for the TEST member: 0.

## AC-2: no second coupon for the card
- **C2 repeat of X1** (same sale key): code 0. The app log reads
  `transaction/close … ref=TEST-C1210-X1 stamp=stamped replay=true`. S3: still one sale row for X1, points 25
  (unchanged), card `db4b086b…` unchanged, still **one** coupon with `stamp_card_id db4b086b…` and one `reward_redeem`
  event.
- **C3 a second bill X2** the same HK day: code 0. The sale is 70, 7 points, `stamped`, on the **new card `58f98f66…`
  → 1/10** (slot `2026-12-10:2`). No coupon was minted (still 2 coupons for the member: the 12-09 TEST coupon and
  `21db16e4…`), and `db4b086b…` is unchanged. The cap is now used for today (2/2), so a third bill would answer
  `already_stamped_today`. It was not sent.

## AC-3: the reconcile finds nothing to do
- Manual run 02:39:55Z: `{"stampRewardsIssued":0,"stampRewardsAlreadyIssued":0,"stampRewardsFailed":0,"stampRewardsErrored":0}`,
  exit 0. The app log has the matching `[StampRewards] reconcile {"scanned":0,…}` (line 27026). `scanned 0` because
  the card was already issued, so it is outside the reconcile's pending index.
- **Next scheduled tick** (Forge job 2246944, `*/5`): line 27027, `[StampRewards] reconcile {"scanned":0,"stampRewardsIssued":0,"stampRewardsAlreadyIssued":0,"stampRewardsFailed":0,"stampRewardsErrored":0}`.
  It sits between the manual run (02:39:56Z) and the 401s (02:40:07Z), so it is the 02:40:00Z tick. The app log has
  no timestamps, so the time is inferred from that order.
- G1: completed cards pending a reward, all restaurants: 0.

## AC-4: what the till sees (`member/query`, C4)
```
point_balance 32
coupon_list:
  21db16e4-b709-4136-b5ec-dfda71471109  name.default "10% off"
     offer_list [{"offer_type":1,"discount_percentage":10}]   condition_list []
     has_end_time true, end_time 1799462346819 (= 2027-01-09T02:39:06.819Z, the coupon's expires_at)
     is_referring_store_defined_discount false
  09c57718-b5a5-49d5-841b-c837cc5ceddd  name.default "10% off"   (12-09 TEST coupon, unchanged)
     offer_list [{"offer_type":5,"product_code_list":["000001"]}]  condition_list []  end_time 1799384003223
extra_information  Stamps "1/10 — Lover Card"   (the new card)
```
- **Name shown: "10% off".** It comes from the coupon's own discount, since a reward coupon has `title` null. Here the
  name also matches the reward ("10% Off"), because Lover Card's reward has no till terms, so the offer is the derived
  whole-bill 10% (offer type 1).
- EATS-007 is changing reward-coupon names separately. Nothing was changed here.

## AC-5: no send, nothing else touched, integration closed
G0 (02:38:32Z) → G1 (02:40:17Z), `box-global-db.log`:

| table | G0 | G1 | Δ | all of it |
|---|---:|---:|---:|---|
| coupons | 588 | 589 | +1 | TEST member (`21db16e4…`) |
| member_stamp_cards | 1 | 2 | +1 | TEST member (`58f98f66…`); `db4b086b…` changed (seed + completion) |
| pos_transactions | 6 | 8 | +2 | TEST integration (X1, X2) |
| events | 13,677 | 13,684 | +7 | TEST member: points ×2, pos_transaction ×2, stamp ×2, reward_redeem ×1 |
| integration_settings_audit | 0 | 2 | +2 | TEST integration: `eats365_key`, `status`; actor null |
| whatsapp_messages | 9,258 | 9,258 | 0 | — |
| restaurants, members, rewards, stamp_campaigns, coupon_redemptions, pos_integrations, campaigns | 7, 4,243, 2, 1, 55, 1, 50 | same | 0 | — |

- **Outbound** `whatsapp_messages` queued since 02:37:51Z, any restaurant: **0**. For the TEST member: **0** at every
  snapshot S0–S5.
- **Untouched rows:** Lover Card `updated_at 2026-07-08T08:22:39.685192Z` and row md5 `2a115881…` are unchanged.
  "10% Off" `updated_at 2026-07-08T08:21:45.311488Z` and row md5 `989625c0…` are unchanged (active, no till terms).
  No coupon, card, event or pos_transaction since start belongs to anyone but the TEST member or integration.
- **Integration:** `inactive` at 02:40:07Z (CAS returned true). member/query and transaction/close with the key both
  got **401** `{"message":"Unauthorized"}` (app log `status=401`). The key file was shredded at 02:40:08Z. The key was
  never printed or logged, and it never left the box. `key_last4` is not in any log.

## Not run
- The staff-scan completion (dashboard QR), which sends the WhatsApp celebration, is out of scope (no send).
- A third bill to show `already_stamped_today` on the new card: the 12-09 J6x already showed the cap, and AC-2 did
  not need it.

## State left behind (TEST rows stay, labelled TEST)
| row | state |
|---|---|
| card `db4b086b…` | `completed` 10/10, issued, `reward_coupon_id 21db16e4…` |
| card `58f98f66…` | `in_progress` 1/10 |
| coupon `21db16e4…` | reward "10% Off", active, unredeemed, expires 2027-01-09 (owner-accepted) |
| coupon `09c57718…` | 12-09 TEST coupon, active, unredeemed, expires 2027-01-08 |
| member `a4feb399…` | points 32 |
| integration `374711d4…` | `inactive`, key shredded |
| box `/home/forge/backups/2026-12-10-eats365-complete/` | helpers, state file (no key), raw logs; delete with the 12-09 folder once accepted |

Seeded data note: the card's events ledger shows 2 net stamps from 12-09 plus 1 today, while the count reached 10.
The 7 missing stamps are the owner-approved seed, not real visits.

## Rollback
Nothing to roll back in code or config. To remove the TEST rows (not done; the owner keeps them), extend the 12-09
order: coupon `21db16e4…` (the card's `reward_coupon_id` is a plain column without a foreign key, so it keeps the id), cards `58f98f66…`
and `db4b086b…`, then the 12-09 list (`deploys/2026-12-09-eats365-release-runbook` § Rollback 4).
