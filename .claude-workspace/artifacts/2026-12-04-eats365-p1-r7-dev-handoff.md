---
id: artifacts/2026-12-04-eats365-p1-r7-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 r7 brief-v1, main 2026-12-04, phone format in member/query, empty identifier answers 1000)
base: 8b9891e2
head: f8a227f3
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-04T03:35Z, note: "brief's AC-1 vitest command (8 files: 6 passed, 2 DB files skipped; 120 tests passed, 37 skipped), tsc under the heavy lock exit 0, eslint on touched files clean. Full suite not run"}
next: {owner: main, action: "re-review 8b9891e2..head; owner re-runs the test center (the :3130 app hot-reloads src from this tree; no restart needed for code changes)"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r6-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r7]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r7/ac1-red.log: on the base implementation, 8 failed of 36 in member-query.test.ts (3 format cases '+85290000000'->'+852 90000000', '+85261234567'->'+852 61234567', '+447700900123'->'+44 7700900123'; 4 empty-identifier cases '' and whitespace for both identifier_types; the AC-3 case whose phone_number expectation is now '+852 61234567'). Unparseable stored values ('85290000000', 'not-a-phone', '') come back unchanged, and that already held on base. ac1-green.log: the brief's exact command, 120 passed, 37 skipped (DB files)"}
  AC-2: {result: pass, evidence: "ac2-tsc.log: heavy lock, exit 0, no output"}
  AC-3: {result: pass, evidence: "ac3-curl.log + ac3-app-log.log: own app on :3197 (APFS clone of the tree in the session scratchpad, local Supabase whatsapp-crm-w4), own integration on new restaurant r7-probe. Phone '+852 90000000', '+85290000000' and member_id each gave 200, code 0, phone_number '+852 90000000'. member_id '', phone_number '' and '   ' each gave 200 {message_code:1000, message:'Member is not found'} (log: status=200 code=1000). identifier 12345 gave 400 and the r6 status=invalid line. No key gave 401"}
  AC-4: {result: pass, evidence: "PR #259 body has a 'Review round 7' section; rtk proxy git ls-remote = f8a227f3a7e02760bff3e1142f122d087c7ecfee = HEAD after the code push (this handoff is pushed in a follow-up docs commit)"}
decisions:
  - "Formatter in src/infrastructure/phone/country-code-spaced.ts, next to e164-parser (the libphonenumber-js boundary). parsePhoneNumberFromString(stored) with no default region, then '+' + countryCallingCode + ' ' + nationalNumber. No isValid/isPossible check, so a possible-but-unassigned number like the test center's +852 90000000 still formats. A legacy row without '+' can't be parsed without a region, so it comes back unchanged, as the ruling says"
  - "Empty identifier: MemberQueryRequest.identifier is now z.string().trim().max(200), so the min(1) is gone only for this route. The other routes keep the shared `id`. toLookup returns null for '' before the type branch, so there is no member query and the answer is 1000. Non-string, missing or over-200 identifiers still fail the schema (400 + the r6 line)"
  - "Only one existing assertion changed: the AC-3 route test's phone_number moved from '+85261234567' to '+852 61234567', which the r7 ruling requires"
failed: []
invariants:
  - "Integration 5db591fd: md5 identical before/after (946edc41...)"
  - "Member cf793669 and its coupons: the md5s differ between my snapshots (03:32Z / 03:34Z), because the owner's test center redeemed its coupons 7cf2611d (03:33:46.756Z) and e42e326d (03:33:47.296Z) via :3130 in between (coupon/redeem lines in the owner's dev-app.log). My deletes were scoped to restaurant cc878396 (r7-probe): coupons 5, members 1, pos_integrations 1, tenant_campaign_settings 1, restaurants 1; integration_settings went with the integration (cascade). cleanup-leftover.log shows 0 rows of mine. See cleanup-note.md"
  - "Owner's next dev on :3130 (pid 24953) and cloudflared never signalled. I stopped only my own pids, the ones whose cwd was the clone. The clone, the setup output holding the key, and the curl helper are deleted"
unverified:
  - "I didn't call :3130 (no key for 5db591fd). It should pick up the change by hot reload; the test center rerun will confirm"
  - "Whether the test center's data check also wants a specific format for other fields: it flagged only 電話號碼"
scope_drift: []
in_flight: []
review_focus:
  - "src/application/eats365-crm/contract.ts: MemberQueryRequest.identifier no longer min(1); the other routes untouched"
  - "src/infrastructure/phone/country-code-spaced.ts: unparseable -> unchanged"
fyi:
  - "Owner's dev-app.log, during this run: one coupon/redeem got status=invalid with 'issues=request_token:invalid_type types=coupon_id:string,member_id:string'. The test center sent a redeem without request_token, and we answered 2005. Not in this brief's scope; main may want to check whether the spec makes request_token optional"
next_step: "Main: re-review 8b9891e2..head. Owner: re-run the test center's data check and member-id test."
---
