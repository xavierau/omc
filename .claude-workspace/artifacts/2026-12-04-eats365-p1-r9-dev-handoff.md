---
id: artifacts/2026-12-04-eats365-p1-r9-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
item: EATS-001
state: done
brief: inline (EATS-001 P1 r9 brief-v1, main 2026-12-04, phone_number back to plain E.164)
base: 04e7fb61
head: 5d94ea66 (code); this handoff follows in a docs commit on the same branch
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, note: "brief's AC-1 vitest command green (125 passed, 41 skipped DB tests); query-member.postgrest.db.test.ts on local Supabase green (4 passed); tsc under the heavy lock exit 0; eslint on touched files clean. Full suite not run"}
next: {owner: main, action: "re-review 04e7fb61..head; owner re-runs the test center"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r7-dev-handoff, artifacts/2026-12-04-eats365-p1-r8-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r9]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r9/ac1-red.log: on the r8 code 4 cases fail: the r9 describe (stored +85290000000, +85261234567, +447700900123 -> expected unchanged, got '+852 90000000' etc.) and the AC-3 happy path (expected PHONE, got '+852 61234567'). ac1-green.log: the brief's command, 125 passed, 41 skipped. ac1-db.log: RUN_DB_TESTS=1 on the local stack, query-member.postgrest.db.test.ts 4 passed; it already asserted phone_number '+85290000000' for a member stored as '+85290000000'"}
  AC-2: {result: pass, evidence: "ac2-tsc.log: heavy lock, npx tsc --noEmit exit 0"}
  AC-3: {result: pass, evidence: "PR #259 body has a 'Review round 9' section; rtk proxy git ls-remote SHA equals HEAD after the push"}
decisions:
  - "phone_number = member.phone, unchanged. The r7 formatter src/infrastructure/phone/country-code-spaced.ts had no other user, so it is deleted (git rm); it had no test file of its own"
  - "r7's test block 'phone_number is +<cc> <national>' replaced by an r9 block asserting the stored value comes back unchanged (3 cases), keeping the 'unparseable stored -> unchanged' cases and 'the lookup still matches the stored E.164 forms'. The AC-3 happy path now expects PHONE ('+85261234567'). The r7 empty-identifier -> 200/1000 block is untouched and green"
failed: []
invariants:
  - "I started no process and stopped none. The owner's app on :3130 (pid 6476) runs from this tree, so next dev hot-reloads the change; I did not call it"
  - "Integration 5db591fd, member cf793669 and their coupons untouched: no script and no request against them. The DB test created and deleted only its own random restaurant"
unverified:
  - "The test center rerun: whether its data check now matches phone_number. Needs the owner"
  - "That ac1-db.log's assertion failed on r7/r8 code was not re-run at base; by reading, r7 returned '+852 90000000' there, which toMatchObject would reject"
scope_drift: []
in_flight: []
review_focus:
  - "src/application/eats365-crm/query-member.ts: toEats365Member phone_number"
fyi:
  - "A legacy member stored without '+' (spec OQ-3) is now returned as stored, without '+', as before r7"
next_step: "Main: re-review 04e7fb61..head. Owner: re-run the test center against :3130 (hot-reloaded)."
---
