---
id: artifacts/2026-12-04-eats365-p1-r4-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-001
state: done
brief: inline (EATS-001 P1 r4 brief-v1, main 2026-12-04, third /code-review H1-H8 on PR #259)
base: b8b229acbd5bcb016b36919e2b6a7b90d0e35f78
head: 5138c1ca
branch: feature/eats365-p1-crm-core
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-04T01:57Z, note: "repo has no gate script; tsc + full vitest once each under the heavy lock"}
next: {owner: main, action: "re-review b8b229ac..head"}
blockers: []
refs: [specs/2026-12-03-eats365-crm-p1, threats/2026-12-03-eats365-crm-p1, artifacts/2026-12-03-eats365-p1-r3-dev-handoff, tests/evidence/2026-12-04-eats365-p1-r4]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-04-eats365-p1-r4/ac1-red.log (17 failing: H1 x2, H2 x2 incl. the AC-10 key, H3, H4, H6 x7 incl. the 3 AC-7 arg checks, H7 x4); ac1-green.log 921 passed, 38 skipped (the brief's exact command)"}
  AC-2: {result: pass, evidence: "ac2-db-red.log (on the r3 functions: H2 guard, H3 x2, H6 x2 fail; the other rollback cases fail on the new 4-arg call); ac2-db-green.log 33/33, RUN_DB_TESTS=1 PGPORT=55622; migration-104-reapply.log"}
  AC-3: {result: pass, evidence: "ac3-tsc.log (heavy lock, exit 0)"}
  AC-4: {result: pass, evidence: "ac4-full-vitest.log (heavy lock) 816 files passed, 9724 tests passed, 0 failed, exit 0"}
  AC-5: {result: pass, evidence: "PR #259 body: 'Review round 4' H1-H8 map; rtk proxy git ls-remote SHA = HEAD (checked after the push of 5138c1ca + this docs commit)"}
decisions:
  - "H1: Sid-only ceiling removed. Failure-only bucket eats365:auth-fail:<sid>, 30/min, charged on unknown Sid / inactive / wrong key after the DB read; full -> that failure answers 429 instead of 401. A matching key never reads it. (Sid, IP) pre-auth 240/min unchanged (each IP's DB-read bound); per-Sid partner budget 120/min unchanged"
  - "H1 consequence (accepted, flagged): a wrong-key flood spread over many IPs now costs one PK read of pos_integrations per call, up to 240/min per IP; the old ceiling bounded that at 1200/min per Sid, but only by spending a bucket the POS also needed. The r3 limit stands: an attacker on the POS's exact IP using its Sid shares that (Sid, IP) bucket"
  - "H2: prefix applied in the use case (refund:<ref>, like void:<ref>); eats365_reverse_points refuses any p_external_id that is not '<p_type>:<non-empty>' (RAISE), so the namespace is enforced by the RPC, not by convention"
  - "H3: refund schema range -100,000..100,000; the RPC uses abs(p_amount) for refunds (stored amount positive, so the F8 refund sum and the pending-reversal path stay correct). TS forwards final_price unchanged; raw_payload keeps the sign. Close keeps >= 0"
  - "H6: eats365_rollback_coupon gained p_member_id UUID (no default); NULL = any member, else the redemption must be that member for both the update and the already_rolled_back check (another member on a rolled-back ref is 2000, not 2002). Non-UUID member_id -> 2000 before any DB call"
  - "H7: one memberId schema (trim, max 200, nullish, '' -> null) shared by close/void/refund and rollback (H6 'like the other schemas'). raw_payload stores null for a blank member_id"
  - "H8: case refuses any '@', keeps the http://127.0.0.1:*|localhost:* prefix rule, then runs scripts/eats365-crm-setup-guard.ts localSupabaseUrl via node (type stripping, Node >= 22.18; local is 22.21.1); any node failure refuses (fail closed)"
  - "H5: no change (owner ruling 2026-12-03 option A)"
failed: []
invariants:
  - "Any stack holding the r3 104 needs `DROP FUNCTION public.eats365_rollback_coupon(UUID, UUID, UUID)` before re-running the file (r2/r3 drops still apply to older stacks)"
  - "Refund rows written before r4 on the local stack are keyed by the raw reference; a re-sent old refund would be applied once more (still capped by R9). Local test data only; nothing deleted"
  - "Every eats365_% function stays REVOKEd from PUBLIC/anon/authenticated (grants DB test green)"
  - "DB tests created and deleted only their own restaurants; the owner's 2 eats365 integrations untouched; the owner's cloudflared tunnel (pid 3053) left running; no app was on :3130; my H8 check used PORT 3199 with next dev stubbed, so no process was started. Sent NOTIFY pgrst 'reload schema' on w4 so PostgREST sees the 4-arg rollback"
unverified:
  - "Real Eats365 test-center traffic (owner, spec AC-12)"
  - "Whether Eats365 actually sends negative refund final_price or a blank member_id (handled either way)"
scope_drift:
  - "Threat model R8 says final_price >= 0; H3 (brief) allows a negative refund final_price. Planning artifact not edited (main owns it)"
in_flight: []
review_focus:
  - "src/application/eats365-crm/authenticate.ts: failure bucket only on the failure branch (H1)"
  - "supabase/migrations/104_eats365_crm.sql: eats365_reverse_points key guard + v_amount (H2, H3); eats365_rollback_coupon p_member_id (H6)"
  - "src/application/eats365-crm/contract.ts: memberId / refundPrice (H3, H7)"
next_step: "Main: re-review b8b229ac..5138c1ca (+ this docs commit)."
---
