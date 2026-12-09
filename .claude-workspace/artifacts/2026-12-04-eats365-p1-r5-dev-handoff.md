---
id: artifacts/2026-12-04-eats365-p1-r5-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 r5 brief-v1, main 2026-12-04, fixed member plan + leaked test SID + threat-model R8 note)
base: fbe4007e3280e1ad7f75da99ae121fb503bd18a9
head: f47c165d
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-04T02:01Z, note: "brief's AC-1 vitest command + tsc under the heavy lock; full suite not re-run (only query-member.ts and one test file changed)"}
next: {owner: main, action: "re-review fbe4007e..head; owner re-runs the Eats365 test-center member-data check on :3130 (the dev server hot-reloads, no restart needed)"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-04-eats365-p1-r4-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r5]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r5/ac1-red.log (2 failing: R5 allow-list now expects member_plan; member_plan shape/discount_off 0). The '1000 has no member_plan' case passed red too: it pins existing behaviour. ac1-green.log 100 passed, 33 skipped (the brief's exact command)"}
  AC-2: {result: pass, evidence: "ac2-tsc.log (heavy lock, exit 0, empty output)"}
  AC-3: {result: pass, evidence: "ac3-db-before.log / ac3-db-update.log / ac3-db-after.log: 8a0512b8 active+key -> inactive, no key_sha256 (exactly 1 row, guarded DO block); 5db591fd row md5 946edc41... and updated_at identical before/after; d357a2d2 identical; members 3 / coupons 15 unchanged. ac3-curl.log: own app on :3199, Sid 8a0512b8, raw and Bearer key, /member/query and /coupon/redeem -> 401"}
  AC-4: {result: pass, evidence: "PR #259 body 'Review round 5' section; rtk proxy git ls-remote SHA = HEAD after the push"}
decisions:
  - "Plan constant lives in src/domain/eats365/member-plan.ts (STANDARD_MEMBER_PLAN + Eats365MemberPlan type), next to points.ts/coupon-offer.ts; query-member.ts sets member_plan on every found member. A plain shared object: the response is JSON-serialised, so no copy"
  - "YAML check (docs.eats365pos.net/yaml/api.yaml, crm-integration/member/query response, member.member_plan): name{default, tc?, sc?, en?} strings, discount_off double, non_discountable_product_code_list string[], code string; member_plan itself nullable. Matches the brief; no escalation"
  - "Evidence app: .next/dev/lock refuses a second next dev in this tree and a build would overwrite the owner's .next, so I ran scripts/eats365-dev-app.sh unchanged from an APFS clone of the tree (no .next/.git, no symlinks) in the session scratchpad on PORT=3199, same local env file. Stopped (4 pids, all cwd = clone) and the clone deleted afterwards"
  - "Threat model: R8 note and a new OR-6 bullet added after the Required Mitigations table and under Open Risks; no other text changed"
failed: []
invariants:
  - "Integration 8a0512b8 (omc-cafe) is inactive with no key_sha256: no key can authenticate (isLiveEats365 false and keyMatchesHash false). Re-enabling it needs a fresh key via the setup script, not a status flip"
  - "Integration 5db591fd and every member/coupon row untouched (row md5s in ac3-db-*.log)"
  - "Owner's next dev on :3130 (pid 37728) and cloudflared (pid 33265) left running; never signalled"
unverified:
  - "The leaked key itself was not replayed: dev was not given it. The 401 rests on the row state (inactive, no hash) plus random-key curls, which would also have been 401 before the change"
  - "member_plan was not seen on a live HTTP call: that needs 5db591fd's key, which dev does not have. Covered by the route test and by the owner's test-center run"
  - "Whether the Eats365 test center accepts code 'standard' and the 'Member' name (owner's test-center run)"
scope_drift:
  - "Threat model R5 still lists the old allow-list (no member_plan). The brief said not to rewrite other sections, so it is unchanged; main may want to add member_plan there"
in_flight: []
review_focus:
  - "src/domain/eats365/member-plan.ts: discount_off 0"
  - "src/application/eats365-crm/query-member.ts: member_plan only on the found branch"
next_step: "Main: re-review fbe4007e..head; owner: re-run the test-center member-data check."
---
