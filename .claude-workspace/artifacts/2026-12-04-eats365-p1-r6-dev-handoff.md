---
id: artifacts/2026-12-04-eats365-p1-r6-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 r6 brief-v1, main 2026-12-04, fix what the Eats365 test center hit)
base: 527fd43e
head: 989ba271
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-04T02:25Z, note: "brief's AC-1 vitest command (97 files, 932 passed, 42 skipped), src/infrastructure/phone (28 passed), the new PostgREST DB test with RUN_DB_TESTS=1 (4 passed), tsc under the heavy lock exit 0, eslint on touched files clean. Full suite not run"}
next: {owner: main, action: "re-review 527fd43e..head; owner restarts scripts/eats365-dev-app.sh on :3130 (Ctrl-C, run again) to pick up the tee, then re-runs the test center; main reads ~/.config/omc-eats365-tunnel/logs/dev-app.log for the status=invalid line"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r5-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r6]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r6/ac1-red-unit.log: 8 failing on base (3 bug B route cases, 3 diagnostics cases, 2 schema-contract cases); ac1-red-db.log: 4 failing on base, bug A with 'findActivePosMember: 42703'. ac1-green.log: the brief's exact command, 97 files passed 3 skipped, 932 tests passed 42 skipped; ac1-green-db.log 4 passed; ac1-green-phone.log 28 passed"}
  AC-2: {result: pass, evidence: "ac2-base-repro-app.log: own app :3197 on base code, own integration -> member_id query 500 with 'failed: findActivePosMember: 42703', phone +85290000000 -> 1000. ac2-curl.log + ac2-app-log.log, fixed code same app/integration: member_id 200 code 0 with member, 5 coupons, member_plan standard; same with an extra unknown key; phones '+85290000000', '+852 90000000', '85290000000' all 200 code 0, the member; identifier 12345 -> 400 and one line 'status=invalid reason=schema issues=identifier:invalid_type types=identifier:number,identifier_type:string identifier_type=member_id ctype=application/json', no value, Sid cut to 8. ac2-log-perms.log: logs dir drwx------, dev-app.log -rw-------"}
  AC-3: {result: pass, evidence: "ac3-tsc.log: heavy lock, exit 0, no output"}
  AC-4: {result: pass, evidence: "PR #259 body 'Review round 6' section; rtk proxy git ls-remote SHA = HEAD after the push"}
decisions:
  - "Bug A root cause is not after the reads as main supposed: findActivePosMember itself failed. It selected and ordered by members.created_at (added in r3, review G5), but members has joined_at and never had created_at (001_create_tables.sql). PostgREST answered 42703 on every member query that ran (member_id, and any phone that parsed), so the route's catch gave 500. Fix: joined_at in the select and the order. The r3 route test pinned the wrong column ('order created_at'); corrected to joined_at, the only pre-existing assertion changed"
  - "Failing-first tests for A: a schema-contract test of eats365-member-repository against the migrations (runs in the AC-1 command, no DB) and a PostgREST DB test of queryEats365Member on the local stack (RUN_DB_TESTS=1, NEXT_PUBLIC_SUPABASE_URL must be local, cleanup deletes only its own restaurant)"
  - "Bug B: parsePossibleE164Phone next to parseE164Phone in e164-parser.ts (shared parseWith with an isValid/isPossible predicate); only query-member uses it. parseE164Phone behaviour unchanged (INT-001 frozen suite untouched and green; a new test pins that it still refuses +85290000000). '+852 9000' is still refused (impossible length)"
  - "Diagnostics: src/application/eats365-crm/invalid-shape.ts builds the fields; the handler logs them through the existing logEats365 on reason=schema. Key names and identifier_type are cut to 32 chars and characters outside [A-Za-z0-9_.-] become '?', so a body cannot forge or break the line; at most 20 keys/issues then '+N'. Added ctype (media type without parameters) on every invalid line, also not_json/too_large, because a form-encoded body would otherwise show only reason=not_json. The invalid line's Sid is cut to 8 characters"
  - "eats365-dev-app.sh: 'exec next dev' became 'next dev 2>&1 | tee -a LOG' after creating the dir 700 and emptying the file with umask 077 + chmod 600. Path fixed as the brief says, no override"
  - "Own app: APFS clone of the tree (no .next/.git) in the session scratchpad on PORT=3197, same local env file, own integration from scripts/eats365-crm-setup.ts --restaurant r6-probe --create --phone +85290000000. Stopped (only pids with cwd = clone), clone and the key file deleted"
failed: []
invariants:
  - "Integration 5db591fd, member cf793669 and its coupons: md5 identical before/after my cleanup (cleanup-before.log / cleanup-after.log); int md5 946edc41... equals r5's"
  - "My rows deleted in one transaction: restaurant r6-probe d71d604b (+ its trigger-seeded integration_settings and tenant_campaign_settings rows), member, 5 coupons, integration b4be7cca. No eats001-r6-* or r6-probe restaurant left"
  - "Owner's next dev on :3130 (server pid 37731) and cloudflared never signalled"
  - "~/.config/omc-eats365-tunnel/logs/dev-app.log was created by my run and emptied after it; the owner's restart empties it again anyway"
unverified:
  - "The owner's :3130 app hot-reloads src from this tree, so bugs A and B should be fixed there already, but I did not call :3130 (no key for 5db591fd). The tee needs the owner's restart"
  - "Why the test center's member-id call gets 400: not reproducible here without its body. The new line will show it after the restart. Possible causes to look for: a non-string identifier (invalid_type), an identifier_type outside phone_number/member_id (invalid_value), or a non-JSON content type (reason=not_json, ctype=...)"
scope_drift:
  - "No debugging_journals/2026-12-04-eats365-member-query-500.md written: the folder is outside files_allowed. Main may want one (root cause: a fake that accepts any column, the same as incident_int001_fakes_hid_schema_mismatch)"
  - "Existing Eats365 log lines (status=200, auth failures, the route catch) still log the full integration id as sid=; with the tee they now persist to dev-app.log (600). Not changed: outside the brief's validation-line rule. Main to decide"
in_flight: []
review_focus:
  - "src/infrastructure/supabase/repositories/eats365-member-repository.ts: joined_at"
  - "src/application/eats365-crm/invalid-shape.ts: nothing value-bearing reaches the line"
  - "src/infrastructure/phone/e164-parser.ts: parseE164Phone unchanged for INT-001"
next_step: "Main: re-review 527fd43e..head. Owner: restart scripts/eats365-dev-app.sh, re-run the test center; main greps 'status=invalid' in the dev-app.log."
---
