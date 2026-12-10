---
id: deploys/2026-12-09-eats365-release-runbook
type: deploy
author: dev
created: 2026-12-09
status: executed
supersedes: null
superseded_by: null
related: [kanban:EATS-001, github:268, github:259, github:262, github:263, github:264, github:266, github:267, github:261, github:260, plans/2026-12-03-eats365-roadmap, specs/2026-12-03-eats365-crm-p1, specs/2026-12-05-eats365-pos-stamps, specs/2026-12-07-stamp-reward-retry, deploys/2026-11-19-agent-001-book-release-runbook, deploys/2026-12-04-route-cache-clear, artifacts/2026-12-09-eats365-release-handoff]
---

# Deploy: EATS-001 Eats365 P1/P2: `main` @ `31f68524` to production

**Outcome: DEPLOYED 2026-12-09 04:50Z.** Migrations 104–108 applied. Every read-only check passes. The
`stamp-rewards` Forge job 2246944 is installed and its first manual run returned all zeros. The till journeys ran on
OhMyClient with TEST data against `https://app.ohmyclient.io/api/integrations/eats365`, and every asserted answer was
right. No WhatsApp message was queued. The TEST integration is revoked.

**One journey step could not run as briefed.** OhMyClient already has an active stamp campaign, "Lover Card" (10 stamps,
2 per day, reward "10% Off"). The database allows one active stamp campaign per restaurant (`uq_stamp_campaigns_one_active`), so no
TEST campaign was created (the brief made it conditional on there being none). POS stamps land on Lover Card, so a card
cannot complete today. The completion step was replaced by minting the TEST reward's coupon through the same
`mintRewardCoupon` routine the completion calls. See "Journeys" and "Not run".

Prod serves `main@31f68524`, release **`91bb0a00`**, BUILD_ID **`-7jVaN5sTDiNNF1iBbGuU`**. App pid **820678**,
worker pid **820749**. Stage: POC. Hosting: the existing Forge box (server 1149990, site 3123752). Go: the owner,
2026-12-09 ("release", journeys "Test on OhMyClient"), relayed by main.

## Scope
- Released develop `7fc8a240`: Eats365 P1 CRM core (#259), P2 dashboard connect (#262), till terms on rewards and
  coupons (#264), POS stamps (#266), stamp reward retry (#267), reward/coupon routes scoped by restaurant (#263),
  route-cache clear on deploy (#261), docs (#260).
- Release PR **#268** (develop `7fc8a240` → main): MERGEABLE/CLEAN, no CI checks, `git merge-tree` exit 0. The merged
  tree equals develop (empty `git diff origin/develop origin/main`). Merge commit **`31f68524`**, parents `dfdf38b6`
  and `7fc8a240`.
- Migrations **104** `eats365_crm`, **105** `eats365_coupon_pos_terms`, **106** `reward_pos_terms`, **107**
  `eats365_pos_stamps`, **108** `stamp_card_reward_issue`. New cron route `/api/cron/stamp-rewards`. `package.json` and
  the lockfile are unchanged against the previous prod.
- Env (names only): `CRON_SECRET` set (non-empty). `EATS365_CRM_HOSTS` and `EATS365_CRM_PUBLIC_BASE_URL` unset on
  purpose: the POS is served under `/api/integrations/eats365/*`, and the bare `/member/query` answers 404.
  `SUPABASE_ACCESS_TOKEN`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `REDIS_URL`, `APP_URL` set.
- Previous prod: `main@dfdf38b6`, release **`dc664039`**, BUILD_ID `PRajyqK4EOgx51zJW845y`, pids 2435674 / 1962774.
- Executed from a fresh detached worktree `../whatsapp-crm--release-eats365` (from `origin/develop`), with `.env.local`
  and `.env.production.local` copied in (gitignored, never committed). The primary checkout was not touched.

## Pre-flight (all before any DB change)
- [x] **Gate** on `7fc8a240` under the heavy lock: `npm ci` exit 0, `tsc --noEmit` exit 0, `vitest run` exit 0:
      **842 files passed / 37 skipped, 9,999 tests passed, 425 skipped, 2 todo** (exit codes read from files;
      `evidence/…/gate-*.exit`). The released tree is identical to the gated one.
- [x] **(a) Ledger** (04:17Z): highest row `103`; **no row for 104–108** (`box-pf-ledger.json`).
- [x] **(b) coupons ACL before 108**: `relacl = {postgres=arwdDxtm, anon=arwdDxtm, authenticated=arwdDxtm,
      service_role=arwdDxtm}`, **0 column ACLs**; policies `coupons_insert`/`_select`/`_update` on `{public}`. This is
      the hosted Supabase default the 2026-12-07 re-review expected (`reviews/2026-12-07-stamp-reward-retry-r2-rereview`
      §165, §175), so not escalated (`box-pf-acl.json`).
- [x] **(c) Backup.** Managed physical backup **2503243025 COMPLETED 2026-12-08T19:31:16Z** (about 9 h old; WAL-G on, PITR off;
      `box-managed-backup-latest.json`). Box exports in `/home/forge/backups/2026-12-09-eats365/` (dir 700, files 600),
      taken 04:18Z. sha256 values are in `box-SHA256SUMS`:

      | file | rows | sha256 (first 16) |
      |---|---:|---|
      | coupons.json | 587 | `117ff9fe60ba3f71` |
      | rewards.json | 1 | `c809a8f9e1d9f96a` |
      | member_stamp_cards.json | 0 | `4f53cda18c2baa0c` |
      | events.json | 13,662 | `29e992a30b535eb4` |
      | pos_transactions.json | 0 | `4f53cda18c2baa0c` |
      | coupon_redemptions.json | 54 | `b893801f7fe0320c` |
      | stamp_campaigns.json | 1 | `deff9360c5ba678b` |
      | pos_integrations.json | 0 | `4f53cda18c2baa0c` |
      | baseline-catalog.json | — | `042c25cb714d386b` |
      | managed-backups.json | — | `18567fd55f993f10` |

      Baseline catalog: ledger 095–103, restaurants 7, members 4,242, coupons 587, rewards 1, member_stamp_cards 0,
      events 13,662, pos_transactions 0, coupon_redemptions 54, stamp_campaigns 1, pos_integrations 0;
      `coupons.stamp_card_id` absent, 0 `eats365_*` functions.
- [x] **Restore point**: `origin/release` (`dc664039`) fetched as local ref **`release-backup-dc66403`** (not pushed).
- [x] **Box (04:16Z)**: disk 25,454 MB free, MemAvailable 752 MB, swap 1,023/1,023 MB, load 0.37. The build runs off the box
      and the lockfile is unchanged, as in the AGENT-001 precedent.
- [x] **OhMyClient lookup** (read-only): `2e578557-e903-4b1d-877e-598b43956c39` name "OhMyClient", slug
      `oh-my-client`, active. Active stamp campaign `61196f36-…` "Lover Card" (stamps_required 10, max 2/day, reward
      `33a1f2fb-…` "10% Off"); no POS integration; no member named TEST.

## Runbook (as executed, UTC)
```
cd /Users/xavierau/Code/js/whatsapp-crm
rtk proxy git worktree add --detach ../whatsapp-crm--release-eats365 origin/develop        # 7fc8a240
cp .env.local .env.production.local ../whatsapp-crm--release-eats365/
resource-lock.py heavy -- bash -c 'npm ci; npx tsc --noEmit; npx vitest run'                # all exit 0
# pre-flight SQL + exports: Management API from the box (token read from the site .env, never printed)
gh pr create --base main --head develop                                                    # #268
gh pr merge 268 --merge --match-head-commit 7fc8a2406ec371b11576151126ee2cb0230ba61e       # 31f68524
rtk proxy git fetch origin refs/heads/release:refs/heads/release-backup-dc66403
rtk proxy git checkout -B rel-eats365 origin/main; rtk proxy git push origin rel-eats365
GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=http.version GIT_CONFIG_VALUE_0=HTTP/1.1 \
  GIT_CONFIG_KEY_1=http.postBuffer GIT_CONFIG_VALUE_1=524288000 \
  SOURCE_REF=rel-eats365 resource-lock.py heavy -- bash scripts/release.sh                 # exit 0
git ls-remote origin refs/heads/release                                                    # 91bb0a00 (was dc664039)
# Forge auto-deploy: deploy.sh -> supabase db push (104-108) -> seed -> app stop, route-cache clear, start -> worker restart
# Forge job: POST /api/orgs/<org>/servers/1149990/scheduled-jobs  (see "Forge job")
rtk proxy git push origin --delete rel-eats365                                             # ls-remote empty
```
release.sh tail: `BUILD_ID -7jVaN5sTDiNNF1iBbGuU` · `Scanning bundle for inlined credentials → clean` ·
`+ dc664039...91bb0a00 -> release (forced update)` · `✓ Released rel-eats365 @ 31f6852 → origin/release (91bb0a0)`.
The force-push took about 4 minutes over HTTP/1.1 and did not need a retry.

## Deploy facts
| time (UTC) | event |
|---|---|
| 04:45:24 | bundle built on the Mac (`RELEASE.json.built_at`, node v22.21.1) |
| 04:49:3x | `release` force-pushed → `91bb0a00` |
| ≤04:50:27 | box checkout at `91bb0a00`, `.next/BUILD_ID` = `-7jVaN5sTDiNNF1iBbGuU` |
| ~04:50:29 | app daemon-746791 → **pid 820678**, worker daemon-801730 → **pid 820749** |
| 04:50:48 | `.next/server/route-cache` absent (cleared by #261's stop → clear → start) |

## Migration results (read-only, 04:51Z, `box-post-db.json`)
| check | result |
|---|---|
| ledger | `103`, **`104`–`108`** with their names |
| 108 backfill | prod had **0** stamp cards, so 0 completed cards without `reward_issued_at` (the backfill had nothing to mark) |
| coupons grants after 108 | `relacl {…, anon=rdDxtm, authenticated=rdDxtm, service_role=arwdDxtm}`: table-level INSERT/UPDATE gone for anon/authenticated; column INSERT/UPDATE on **22 of 23** columns each; `stamp_card_id` has no ACL; `has_column_privilege(authenticated|anon, stamp_card_id, INSERT/UPDATE)` = **false**; `title`, `pos_offer_list` UPDATE true; SELECT unchanged |
| functions | 13 `eats365_*` + `stamp_card_reward_issued`; **none executable by anon** |
| trigger / indexes | `trg_stamp_card_reward_issued`; `uq_coupons_stamp_card`, `idx_member_stamp_cards_reward_pending`, `idx_coupon_redemptions_pos_token`, `idx_coupon_redemptions_coupon_member`, `idx_pos_transactions_target`, `idx_pos_transactions_stamp_event` |
| row counts | identical to the 04:18Z baseline |

## Post-deploy verification (read-only, unauthenticated; ALL PASS)
| check | result |
|---|---|
| provenance | HEAD `91bb0a00`; RELEASE.json `source_commit 31f68524…` == main tip, `source_ref rel-eats365`, `build_id` == `.next/BUILD_ID`. Only dirt ` M supabase/.temp/cli-latest` (pre-existing) |
| served build | public `/login` 200 embeds the new BUILD_ID once and the old one 0 times |
| health | `https://app.ohmyclient.io/api/health` **200**; local :3100 200 |
| new routes | all seven `/api/integrations/eats365/*` POSTs **401** `{"message":"Unauthorized"}` without a key (also with a Sid and a wrong key); `/api/cron/stamp-rewards` **401** without and with a wrong bearer; dashboard `POST /api/dashboard/pos-integrations/eats365`, `…/[id]/eats365/rotate-key`, `…/[id]/eats365/status` **401** (`GET …/eats365` 405: POST-only route); bare `/member/query` 404 (no CRM host configured) (`post-deploy-routes.log`) |
| stability | at 04:56:11Z both pids alive (uptime 5:42 / 5:38), unchanged since the restart |
| logs | app: `✓ Ready in 515ms` + the known standalone warning, then only `[eats365]` and `[StampRewards]` lines; worker: start banner, `agent.purged`, and one `sweepIntegrationQueues … Bad Request` line (pre-existing, see FYI). 0 fatal/uncaught/unhandled/missing-module lines |
| box after | MemAvailable 1,782 MB, swap 950/1,023 MB, load 0.49 |

## Forge job (AC-3)
- Created **2246944** on server 1149990 (server-level, as the five existing jobs): name `stamp-rewards`, command
  `bash /home/forge/app.ohmyclient.io/scripts/cron/stamp-rewards.sh`, user `forge`, Custom `*/5 * * * *`
  (04:51:38Z, HTTP 202; `forge-job.json`). Status **installed**, next run 05:00Z (`forge-job-status.json`).
- Manual run on the box at 04:51:46Z: `{"stampRewardsIssued":0,"stampRewardsAlreadyIssued":0,"stampRewardsFailed":0,"stampRewardsErrored":0}`,
  exit 0 (`stamp-rewards-manual.log`).
- The scheduled 04:55Z tick ran: the app log has a second `[StampRewards] reconcile {"scanned":0,…all 0}` line.

## Journeys (AC-4)
All requests ran from the box with curl against `https://app.ohmyclient.io/api/integrations/eats365`, carrying the
TEST Sid and a key that was only ever in a 600 file. Each step was checked against the HTTP answer and a read-only DB
snapshot. Logs: `box-journeys.log` (request + response, key absent, phone redacted to `+852XXXXXXXX`) and
`box-journeys-db.log` (DB snapshot per step).

TEST rows were created at 04:52Z by a one-off helper run with the site's env (`tsx`, prod service role, no login). It verifies the
restaurant name first:
- member **`a4feb399-3585-488b-9005-0a1d29b540cc`** "TEST Eats365", phone in the unallocated `+852 0000 xxxx` range,
  points 0, active;
- reward **`ab56933e-75f1-481c-8af3-6d714ab93ba7`** "TEST Eats365 reward", **`is_active false`** (never in the diners'
  "View Rewards" menu), till terms `pos_offer_list [{offer_type 5, product_code_list ["000001"]}]` (free item),
  validated by `CouponPosTermsWrite`;
- integration **`374711d4-6dfb-4e46-9eb2-00a0133c334c`** "TEST Eats365 (release 2026-12-09)", created by the app's
  own `createEats365Integration` (only the key's SHA-256 is stored).

| # | step | answer | asserted |
|---|---|---|---|
| J1 | member/query by phone | 200 code 0 | member_id = TEST, phone echoed (redacted in the log, so it equalled the TEST phone), first_name `TEST Eats365`, point_balance 0, coupon_list `[]`, extra_information `0/10 — Lover Card` |
| J2 | member/query by member_id | 200 code 0 | same values |
| J3 | close A, final_price 120 | code 0 | sale `sale:…-A` amount 120, **12 points** (1 per HK$10), stamp_outcome `stamped`, card 1/10, stamp event tagged `source eats365` + `sale_key`; events points, pos_transaction, stamp |
| J4 | **repeat close A** | code 0 | still one sale row, points 12, card 1/10, log `replay=true`: **no second stamp** |
| J4b | member/query | code 0 | point_balance 12, `1/10 — Lover Card` |
| J5 | **void A** | code 0 | `void:…-A` −12 points, balance 0, sale stamp_outcome `reversed`, card **0/10**, a `stamp_reversal` event; A's stamp event `dedup_key` suffixed `:void:` (slot freed, row kept for audit) |
| J6 | close B 80, close C 60 | code 0 each | 8 + 6 points; both `stamped` → card **2/10** (C stamped only because A's slot was freed) |
| J6x | close D 50 (extra) | code 0 | 5 points, stamp_outcome `already_stamped_today`: the 2/day cap still holds; balance 19 |
| J7 | **mint** TEST reward coupon (substitute for card completion, see "Not run") | — | coupon **`09c57718-b5a5-49d5-841b-c837cc5ceddd`** type reward, max_uses 1, expires +30 d, `pos_offer_list` = the reward's item offer, `stamp_card_id` null; member/query lists it with `offer_list [{offer_type 5, product_code_list ["000001"]}]`, `condition_list []`, `has_end_time true`, `name.default "10% off"` (see Decide) |
| J8 | coupon/redeem token T1 | code 0 | reference `6d491f61-d983-46d9-b3e4-f58e3a9bb8a4`; coupon `redeemed`, uses 1; one redemption row; a `redeem` event |
| J8 | **repeat redeem T1** | code 0 | **same reference_id**, still one redemption row |
| J8 | redeem with another token T2 | code 2001 | "Coupon is redeemed", nothing written |
| J8b | member/query | code 0 | coupon_list `[]` |
| J9 | coupon/rollback | code 0 "Normal" | redemption `rolled_back_at` set; coupon `active`, uses 0, `redeemed_at` null |
| J9 | repeat rollback | code 2002 | "Coupon rollbacked", nothing written |
| J9 | redeem replay T1 after rollback | code 2001 | by design (review F3): a rolled-back token is never replayed as a success |
| J9b | member/query | code 0 | the coupon is listed again with the same terms |
| J10 | refund `…-RB1` of B, final_price 40, then a repeat | code 0 each | one `refund` row −4 points (floor 40/10), balance **15**; **card stays 2/10**, no stamp event; the repeat wrote nothing |
| J11 | after revoke: member/query, close E | **401** each | the revoked key is refused; nothing written |

**No send (R4/R7).** `whatsapp_messages` rows for the TEST member: 0 at every step. Outbound rows queued anywhere
since 04:50Z: **0** (`box-fin.json`). Events since 04:50Z: 15, all OhMyClient, all the TEST member's. No send path was
reached: the POS path calls `completePosStampCard`/`mintRewardCoupon` (no delivery), and the event dispatch's
`eats365` listener list is empty.

**Nothing else touched** (`box-fin.json`, 04:56Z): the count changes are exactly the TEST rows (members +1, coupons +1,
rewards +1, member_stamp_cards +1 (the TEST member's Lover Card card `db4b086b-d809-4838-aa9d-ba5cf4609f74`, 2/10),
pos_transactions +6, coupon_redemptions +1, pos_integrations +1). Lover Card `updated_at` is unchanged
(2026-07-08). Reward "10% Off" is unchanged (active, no till terms).

**After the journeys.** The TEST integration was set `inactive` at 04:54:40Z through the app's own
`updatePosIntegrationIfMatches` (a CAS on `status active`, which returned true). The key file was shredded and removed
from the state file. No TEST campaign was created, so none was ended. Every TEST row stays in place, labelled TEST (owner
choice). The TEST coupon `09c57718…` is still active and unredeemed (it expires 2027-01-08).

### Not run
- **Card completion by POS stamps.** Lover Card needs 10 stamps at 2 per day, so a TEST card cannot complete today
  without changing a non-TEST row (pausing Lover Card or changing its stamps_required) or fabricating stamps. J7 minted
  the TEST reward's coupon through `mintRewardCoupon`, the routine `completePosStampCard` → `issueStampCardReward`
  calls, but without the card link. So the till-terms copy was verified on prod, while the 108 path (the card id on
  the coupon, `trg_stamp_card_reward_issued`, the reconcile adopting or minting) was not. Its unit tests
  (`issue-stamp-card-reward*.test.ts`, `reconcile-stamp-rewards.test.ts`, `complete-stamp-card.test.ts`) are in the
  gate; the database tests (`stamp-reward-retry*.db.test.ts`) need a local Supabase and are probably among the 37 skipped
  files (unconfirmed; looked in: the vitest summary, which lists counts only).
- Authenticated dashboard UI (connect, rotate, status), any tenant login, any send.

## Rollback (ready, NOT executed; ETR about 2 min for code)
1. **POS off, no redeploy:** no real Eats365 integration exists. The TEST one is already inactive.
2. **Code** to the previous release (`dc664039` = `main@dfdf38b6`, BUILD_ID `PRajyqK4EOgx51zJW845y`):
   ```
   cd /Users/xavierau/Code/js/whatsapp-crm
   rtk proxy git push --force origin release-backup-dc66403:refs/heads/release
   git ls-remote origin refs/heads/release      # must read dc664039a7dd58c570651644412583de0da59691
   ```
   If the local ref is gone, force-push by that SHA. Then delete Forge job 2246944 (the old code has no
   `/api/cron/stamp-rewards`; the job would only log 404s).
3. **104–108 stay** (additive except 108's grants and 104's redemption index). Old code ignores the new columns, tables
   and functions. Two changes are visible to old code:
   - 108 replaced table-level INSERT/UPDATE on `coupons` for anon/authenticated with column grants on every column but
     `stamp_card_id`. Old code writes coupons through the service role, so this changes nothing for it.
   - 104 narrowed `idx_coupon_redemptions_coupon_member` to `rolled_back_at IS NULL`. It is still unique for every row
     the old code writes.

   A DB revert is a separate owner decision (exports in `/home/forge/backups/2026-12-09-eats365/`; managed backup 2503243025).
4. **TEST rows**, if the owner wants them gone, in this order: redemption `6d491f61…`, coupon `09c57718…`, the 6
   `pos_transactions` of integration `374711d4…`, the TEST member's events and card `db4b086b…`, integration
   `374711d4…`, reward `ab56933e…`, member `a4feb399…`. Not done: the owner chose to keep them.

## Cleanup
| item | state |
|---|---|
| remote `rel-eats365` | deleted; `ls-remote` empty |
| local ref `release-backup-dc66403` | kept as the rollback handle |
| `origin/release` `dc664039` → `91bb0a00` | replaced (force-push by design) |
| worktree `--release-eats365` | removed after this docs PR was pushed |
| box `/home/forge/backups/2026-12-09-eats365/` | kept (exports, state file without the key, logs); delete once the release is accepted |
| TEST key | shredded on the box; never printed, logged or copied off the box |
