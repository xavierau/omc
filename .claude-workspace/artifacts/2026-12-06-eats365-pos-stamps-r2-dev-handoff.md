---
id: artifacts/2026-12-06-eats365-pos-stamps-r2-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-06
status: active
supersedes: null
superseded_by: null
item: EATS-004
state: done
brief: inline (brief-v1 EATS-004 r2, main 2026-12-06)
base: a2232f187bc25a53b0c59c4cb903fefa5e374e45
head: 438af846818fe6c825ed44cf08c062e04c1a7045  # code commit; the docs commit on top is in ac6-push.log
branch: feature/eats365-p2-pos-stamps
pushed: true
stage: poc
suite_changed: "added only: 7 DB tests, 2 PostgREST tests, 2 unit tests; no existing case changed or removed"
gate: {result: pass, log: tests/evidence/2026-12-06-eats365-pos-stamps-r2/ac5-gate.log}
next: {owner: main, action: "dispatch the r2 re-review of PR #266 (S1, S2 and the regressions their fixes could cause; M1, M3-M6)"}
blockers: []
refs: [reviews/2026-12-06-eats365-pos-stamps-review, artifacts/2026-12-05-eats365-pos-stamps-dev-handoff, specs/2026-12-05-eats365-pos-stamps, tests/evidence/2026-12-06-eats365-pos-stamps-r2, kanban:EATS-005]
---
ac:
  AC-1: {result: pass, evidence: "pos-stamps.db.test.ts 'S1 cap 1' (close A stamped, void A reversed, close B stamped, card 1; void B, close C stamped; d capped; 3 stamp rows kept with their sale keys), 'S1: a staff reverse_stamp keeps its slot' and 'S1 invariant' (seeded mix of 24 bills/voids/staff scans/staff reversals at cap 1 and 2: card <= cap and stamps - reversals = card after every step). red.log: S1 red (already_stamped_today); green-db.log"}
  AC-2: {result: pass, evidence: "pos-stamps.postgrest.db.test.ts 'S2 (R6)': the stamp_campaigns read answers a PostgREST error on the first close -> 0 + points, stamp_outcome NULL; two retries -> card 1, outcome stamped. red.log: outcome was no_campaign"}
  AC-3: {result: pass, evidence: "pos-stamps.db.test.ts 'M1' x2 (a trigger makes each tag UPDATE match 0 rows inside a rolled-back txn -> the RPC raises, outcome stays NULL / stamped, the retry then succeeds), 'M6' (stamp event or card deleted -> not_stamped), 'M3' (partial index); migration-107-local.log"}
  AC-4: {result: pass, evidence: "m4-close-latency.log: completing vs non-completing close, inline mint +117 / +167 / +34 ms p95 over 3 runs (load 33-42 on 8 cores) -> moved after the response; after(): +1 / +24 ms p95; every completing close still minted (43/43)"}
  AC-5: {result: pass, evidence: "ac5-gate.log"}
  AC-6: {result: pass, evidence: "ac6-push.log (ls-remote == HEAD) + PR #266 body section 'r2 (review 2026-12-06)'"}
decisions:
  - "S1: eats365_pos_unstamp, after a reversed outcome, suffixes that sale's own stamp event dedup_key with ':void:<pos_transactions.id>' (row kept; RAISE unless exactly 1 row). Only a POS reversal frees a slot, so net = unreleased slots <= cap [decide_yourself]"
  - "S2: findStampableCampaignForMemberOrThrow (active read via maybeSingle, honour read) throws on a query error; null only for a real no-rows result. stampPosBill uses it; staff routes and /member/query keep the lenient resolver"
  - "M4: src/lib/after-response.ts runAfterResponse() hands the mint to next/server after(); outside a request scope (tests, scripts) it runs inline and awaits. The mint stays best effort, logged as after-commit 'stamp card reward' [decide_yourself]"
  - "M6: a missing stamp event or card returns not_stamped and records nothing; a completed card still returns card_completed"
  - "M5: close log carries replay=true|false (replay=- for no_sale/no_member/no_amount)"
  - "Kanban: EATS-005 (backlog, high) for the reward-mint retry/reconcile, related both ways with EATS-004"
failed:
  - tried: "after-response unit test with a vi.fn after() that throws"
    why: "vitest 4 reported the mock's thrown error as the test failure although runAfterResponse caught it"
    evidence: "none kept (local run)"
    replaced_by: "a plain function in the next/server mock driven by a hoisted inRequest flag"
invariants:
  - "Net stamps per member per day <= cap: each freed slot belongs to a stamp the same RPC call reversed; staff reverse_stamp never frees a slot"
  - "A POS stamp decision is recorded only after a successful campaign read"
  - "Every stamp/unstamp still takes eats365_lock_order(integration, sale key) first"
unverified:
  - "after() behaviour under `next start` on the Forge box: measured on `next dev` only. A process restart between the answer and the mint loses that reward (same class as a failed mint) - EATS-005"
  - "Eats365's close timeout (review open question 2) still unknown"
review_focus:
  - "supabase/migrations/107_eats365_pos_stamps.sql eats365_pos_unstamp: slot release after the reversal tag"
  - "src/infrastructure/supabase/repositories/stampable-campaign-repository.ts: OrThrow variant and the shared honour query"
  - "src/application/eats365-crm/pos-stamps.ts: mint via runAfterResponse"
scope_drift: []
in_flight: []
next_step: "r2 re-review of PR #266; then the slice-5 work."
---

Notes:
- Migration 107 edited in place (never left local Supabase), re-applied on local 127.0.0.1:55622; double apply inside one rolled-back transaction ok (`migration-107-local.log`).
- `stamp-rpc-preexisting.log`: `stamp-rpc.db.test.ts` (050) needs a seeded schema with fixed ids and fails with FK 23503 on this DB; it is not part of this PR and 107 does not change `apply_stamp`/`reverse_stamp`.
- Latency runs used our own `next dev` on :3197 from an APFS clone (no .env files, local Supabase, send keys dummied); stopped after. The owner's :3130 app was not touched. Bench seeds were fake restaurants, cleaned up to 0 rows each run.
- No row of integration 5db591fd… or member cf793669… (or their coupons and cards) was changed.
- `handoffs.md` row not written (not in files_allowed).
