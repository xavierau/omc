---
id: artifacts/2026-12-04-eats365-p1-r8-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
item: EATS-001
state: done
brief: inline (EATS-001 P1 r8 brief-v1, main 2026-12-04, optional request_token, 2001 for used coupons, expiring test coupons and --reset-coupons)
base: 61a563ae
head: (see PR #259; the code commit SHA is in the final handoff block)
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, note: "brief's AC-1 vitest command green (125 passed, 41 skipped DB tests); the DB file on local Postgres green (37 passed, incl. 4 new r8 cases); tsc under the heavy lock exit 0; eslint on touched files clean. Full suite not run"}
next: {owner: main, action: "re-review 61a563ae..head; owner runs --reset-coupons on the test integration, then re-runs the test center"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r7-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r8]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r8/ac1-red-route.log: on the base code 5 new route cases fail (token absent / null / empty / blank -> expected redeem with p_request_token null, got 2005 'Invalid request'; no token on a used coupon -> expected 2001, got 2005). ac1-green.log: the brief's command, 125 passed, 41 skipped. ac1-db.log: RUN_DB_TESTS=1 PGPORT=55622 on the local stack, 37 passed, incl. the new r8 describe: no token -> redeemed once then used, the row has no token; redeemed with tok -> a new token or no token is used, the same token still replays the same reference; status redeemed (staff scan) and uses exhausted (shared, max_uses 1) -> used with and without a token; 3 tokenless calls racing -> exactly one redeemed. The DB cases pass on base too: the RPC already handled a NULL token, so the red step is at the contract"}
  AC-2: {result: pass, evidence: "ac2-tsc.log: heavy lock, exit 0, rerun on the final tree"}
  AC-3: {result: pass, evidence: "own app on :3198 (APFS clone of the tree), own restaurant r8-probe, own fake member. ac3-setup.log: setup prints 5 coupons; member/query lists all 5 with has_end_time true. ac3-redeem.log: coupon II with no token -> 0 + reference, again -> 2001; coupon IV with request_token '' -> 0, again -> 2001; coupon III with r8-a -> 0, r8-b -> 2001, no token -> 2001, r8-a again -> the same reference_id 0; token 12345 (number) -> 2005 Invalid request. ac3-reset.log: --reset-coupons prints 5 new ids, 'SID unchanged, Key unchanged', no Key line; member/query by phone then lists exactly the 5 new ids. Reset 2 (final code) retired 4 unused and left the redeemed one: its old id still answers 2001, an old unused id answers 2005 'no longer active'. ac3-app-log.log: the app's [eats365] lines"}
  AC-4: {result: pass, evidence: "PR #259 body has a 'Review round 8' section; rtk proxy git ls-remote SHA equals HEAD after the code push (this handoff goes in the same push)"}
decisions:
  - "request_token: z.string().trim().max(200).nullish().transform(v => v || null), the same shape as the optional member_id. Absent, null, '' and whitespace become null. A non-string token (a number) still fails the schema -> 2005 + the r6 invalid line. The repository passes p_request_token null"
  - "No migration change. eats365_redeem_coupon already works with a NULL token: eats365_token_outcome compares pos_request_token = NULL (never true, so no replay), and idx_coupon_redemptions_pos_token is partial on pos_request_token IS NOT NULL. Its order (token -> not_found -> inactive -> expired -> unsupported -> used) already answers 'used' for an active, unexpired coupon with status redeemed, uses exhausted or a live redemption, with or without a token. So the escalate_if case did not arise"
  - "The script's marker is the five exact titles (SCRIPT_TITLES) on that one member of that one restaurant. Coupon seeding moved to scripts/eats365-crm-setup-coupons.ts. Every seeded coupon expires in 30 days. The default run now reuses only an active, unexpired script coupon per title (newest first); otherwise it seeds a new one"
  - "--reset-coupons retires only the unused script coupons (is_active true AND status active): is_active false, expires_at now. It leaves redeemed ones untouched. Why: the RPC checks inactive before used, so retiring a redeemed coupon would turn its 2001 into 2005 'no longer active'; redeemed coupons are already off coupon_list. It never deletes a row and never mints a Key. It refuses if the restaurant, an active eats365 integration or the member is missing, and refuses --create together with --reset-coupons. Still refuses non-local URLs (unchanged guard)"
  - "Two existing route cases in the R8 'malformed body' table were replaced, as the r8 ruling requires: 'no request_token' and 'empty token' (both pinned 2005). In their place: 'token not a string' and 'no coupon_id', so the table still covers a bad redeem body"
failed:
  - "My first --reset-coupons version also retired redeemed coupons. Live, that turned a redeemed coupon's 2001 into 2005; fixed before commit (ac3-reset.log keeps both runs)"
invariants:
  - "Integration 5db591fd, member cf793669, its 5 coupons and 3 redemptions: md5 identical before, after and after cleanup (invariants.log). I never called :3130"
  - "Owner's next dev on :3130 (pid 24953) and cloudflared never signalled; I stopped only my 3 pids whose cwd was the clone"
  - "Cleanup scoped to restaurant 28359e91 (slug r8-probe) in one transaction: coupon_redemptions 4, events 4, coupons 15, members 1, integration_settings 1, pos_integrations 1, tenant_campaign_settings 1, restaurants 1 (cleanup.log). The clone, the setup output holding the key and the curl helper are deleted"
unverified:
  - "The test center itself: whether its 2001 test now passes, and whether coupons II and IV are now called. Needs the owner's rerun after --reset-coupons"
  - "Whether Eats365 ever sends request_token as a number. We answer 2005 to that; the YAML types it string"
scope_drift: []
in_flight: []
review_focus:
  - "src/application/eats365-crm/contract.ts: request_token optional"
  - "scripts/eats365-crm-setup-coupons.ts: the retire filter (titles + member + restaurant + is_active + status active)"
fyi:
  - "Owner command: npx tsx scripts/eats365-crm-setup.ts --restaurant <slug> --phone <the test member's phone> --reset-coupons, with the local-supabase.env loaded as before. It prints the 5 new coupon ids; SID and Key stay as they are. The :3130 app picks up the contract change by hot reload; no restart needed"
  - "Threat R10 (idempotent per (integration, request_token)) now holds only for tokened calls; a tokenless call is still atomic, at most one live redemption per member and coupon. I did not edit threats/2026-12-03-eats365-crm-p1 (main-thread artifact); main may add a dated note"
  - "A plain re-run without --reset-coupons on the owner's data would add new II and IV (the old ones have no expiry) but leave the old II and IV active; --reset-coupons is the path that clears them"
next_step: "Main: re-review 61a563ae..head. Owner: --reset-coupons on the test integration, then re-run the test center."
---
