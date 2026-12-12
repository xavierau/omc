---
id: artifacts/2026-12-04-eats365-p2-connect-r2-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
item: EATS-002
state: done
brief: inline
base: 79151dfb022961bc1a88dea9fb15edb08676d9ac
head: c41de28d
branch: feature/eats365-p2-dashboard-connect
pushed: true
stage: poc
gate: {result: none, at: none}
next: {owner: main, action: "re-review M1-M5 on 79151dfb..head of PR #262, or merge per the stack plan"}
blockers: []
refs: [reviews/2026-12-04-eats365-p2-connect-review, threats/2026-12-04-eats365-dashboard-connect, artifacts/2026-12-04-eats365-p2-connect-dev-handoff, tests/evidence/2026-12-04-eats365-p2-connect-r2, "https://github.com/xavierau/omc/pull/262"]
---
ac:
  AC-1: {result: pass, evidence: "ac1-red.log: 26 failing first (unit + route + UI + i18n); ac1-db-red.log: real PostgREST, two concurrent rotates both 200, deleted row 200; ac1-green.log: 33 files, 373 passed, 52 skipped (DB-gated); ac1-db-green.log: 3/3 passed in 3 consecutive runs"}
  AC-2: {result: pass, evidence: "ac2-tsc.log: heavy-locked npx tsc --noEmit, exit 0"}
  AC-3: {result: pass, evidence: "PR #262 body has an r2 section; ls-remote SHA == HEAD (see return block head)"}
decisions:
  - "M1/M2 in one repository function, updatePosIntegrationIfMatches(id, restaurant, updates, expected{status?, keySha256?}): one UPDATE … WHERE id AND restaurant AND status/credentials->>key_sha256 = read value, .select('id'); returns whether a row changed [review M1, M2]"
  - "Use cases return {ok:true,…} | {ok:false, reason:'not_found'|'conflict'}; on 0 rows a re-read decides: still there = conflict (409), gone = not_found (404). No key, no audit on either [review M1, M2]"
  - "Same-status set stays an idempotent 200 with no write and no audit (unchanged from r1)"
  - "409 body is {error:'conflict'}; the rotate 409 also sends Cache-Control: no-store"
  - "UI wording (decide_yourself): a 409 shows integrations.eats365.changedElsewhere ('Someone else changed this just now. Reload the page to see the current key and status.' / zh-HK). A status 409 also refreshes the page data (mutate); a rotate 409 keeps the card as is"
  - "M3: hide (not disable) the generic create form from the connect request until the panel closes (holdsUnsavedKey = connecting|revealed); covers the in-flight connect too, which would also lose the key if unmounted [review M3]"
  - "Refusal field names: DELETE → field 'delete'; rotate-inbound-secret → 'webhookSecret'; settings PATCH → 'settings'. Settings GET still answers for eats365 rows (brief named PATCH only)"
failed: []
invariants:
  - "Owner app :3130 (pid 6476) never stopped or restarted; only unauthenticated, made-up-SID requests sent to it (ac-live-smoke.log: P1 401 on both paths, dashboard routes 401)"
  - "Integration 5db591fd and member cf793669 not written (one read-only status check: active, eats365)"
  - "DB test creates one restaurant per run and deletes it with its integrations and audit rows; 0 'EATS-002 r2' restaurants left after the runs"
  - "P1 endpoints unchanged: no file under src/app/api/integrations/eats365/, authenticate.ts or key.ts in this diff"
unverified:
  - "Authenticated browser walk of the 409 message and the hidden create form (covered by view/state tests and the real-route DB test, not clicked) — owner"
  - "Rendered Impeccable detector pass on the changed card/list (text and visibility only, no new styles)"
review_focus:
  - "src/infrastructure/supabase/repositories/pos-integration-repository.ts updatePosIntegrationIfMatches: PostgREST JSON-path filter credentials->>key_sha256 and the null branch (.is)"
  - "src/application/eats365-crm/connection.ts lostRace: second read decides 409 vs 404"
  - "src/components/dashboard/integrations/eats365-connect.tsx setStep wrapper calls onHoldChange on every transition, including the close callback before onConnected reloads the list"
scope_drift:
  - "supabase/.temp/cli-latest, AGENTS.md, reviews/2026-12-04-eats365-p1-r4-r10-review.md, reviews/2026-12-04-eats365-p1-r11-rereview.md, reviews/2026-12-04-eats365-p2-connect-review.md and its INDEX line were already uncommitted in the tree; not in any r2 commit"
  - "No debugging_journals entry: outside files_allowed (review minors, not a prod bug)"
next_step: "Dispatch the re-review of 79151dfb..head on PR #262 if wanted; otherwise proceed with the stack merge plan."
