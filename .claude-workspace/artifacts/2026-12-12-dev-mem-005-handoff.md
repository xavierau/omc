---
id: artifacts/2026-12-12-dev-mem-005-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-12
status: active
item: MEM-005
state: done
brief: inline (r1 review fix, base cb5306cb)
base: d3cad276
head: see PR head (branch feature/mem-005-member-timeline)
branch: feature/mem-005-member-timeline
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-12}
next: {owner: main, action: "review the PR into develop; then MEM-006 (missing life-cycle events)"}
blockers: []
refs: [artifacts/2026-12-12-mem-005-impl, tests/evidence/2026-12-12-mem-005, tests/evidence/2026-12-12-mem-005-r1, investigations/2026-12-12-member-lifecycle-tracking]
---
ac:
  AC-1: {result: pass, evidence: "tests/evidence/2026-12-12-mem-005/red.log (47 red) → green-backend.log; src/domain/services/__tests__/member-history-page.test.ts"}
  AC-2: {result: pass, evidence: "src/app/api/dashboard/members/[id]/history/__tests__/route.test.ts (404 with readStreams never called, 401/403, bad cursor 400)"}
  AC-3: {result: pass, evidence: "01-member-a-en-1440.jpg, 03-member-a-en-390.jpg, 04-member-a-zh-HK-1440.jpg; names 陳大文, José Müller-Núñez, Zoë O'Brien-Lefèvre (seed-walk.sql)"}
  AC-4: {result: pass, evidence: "walk-log.md rows 7-8: 125 UI = 125 SQL (count-member-b.log), double-click → one page, join-only member shows one item; 02-member-b-end-125-en-1440.jpg"}
  AC-5: {result: pass, evidence: "gate-vitest-tsc.log (878 files passed, tsc clean); eslint.log: 1 pre-existing error member-detail-panel.tsx:151 (unchanged line at base)"}
  AC-6: {result: pass, evidence: ".claude/kanban.json MEM-005 (review column); ui-map/testid-registry.md row; impl note sections Sources / Columns that did not match"}
  AC-7: {result: pass, evidence: "PR #300 into develop; ls-remote 39d1909b = HEAD at push; repo has no .github/workflows, gh pr checks reports none (CodeRabbit status pending at hand-off)"}
decisions:
  - "11 streams, one per kind and timestamp column — PostgREST cannot order by coalesce/greatest, and a per-kind stream keeps the keyset exact [brief fixed: per-source ORDER BY + app merge]"
  - "consent grant has two streams (granted_at; captured_at when granted_at is null) — granted_at is only set on pending promotion (consent-record-repository.ts:184)"
  - "message items sort on queued_at — NOT NULL and indexed (member_id, queued_at) in 080; sent_at can be null"
  - "no extra role allowlist on the route — GET /api/dashboard/members has none beyond getTenantContext [brief: same allowlist]"
  - "booking visibility = the panel's list (unverified, lapsed, awaiting_deposit hidden) — staff never see holds elsewhere"
  - "parse-schema.ts reads every ADD COLUMN in one ALTER — the contract test could not see consent_records.granted_at otherwise"
  - "time stacks under the title below sm — 390 walk showed three-line titles"
failed:
  - tried: "chrome-devtools evaluate_script with sourcePath/filePath for layout-audit.js"
    why: "MCP refuses paths outside its workspace roots"
    evidence: "walk session 2026-12-12"
    replaced_by: "inline overflow/overlap script (walk-log row 2)"
r1:
  ac:
    AC-1: {result: pass, evidence: "tests/evidence/2026-12-12-mem-005-r1/red.log (8 failing) -> green.log (62 passed, 3 files); cases (a)-(e) in member-history-streams.test.ts + labels (e)"}
    AC-2: {result: pass, evidence: "01-member-r-rejected-prompt-en-1440.jpg (no Agreed item, stop has no source); member S no Agreed; control 02-member-a-join-then-stop-en-1440.jpg; postgrest-filters.log"}
    AC-3: {result: pass, evidence: "tests/evidence/2026-12-12-mem-005-r1/gate-vitest-tsc.log: 878 files passed / 45 skipped, 10710 tests, tsc clean, exit 0; no flaky webhook failures this run; eslint.log clean on touched files"}
    AC-4: {result: pass, evidence: "fix db3de7da pushed, ls-remote = HEAD; PR #300 (OPEN, develop) head db3de7da + r1 comment #issuecomment-7654305485; impl note section r1 review fix"}
  discriminator: "consent_records.source deny-list of pending sources (inbound_first_*, my_card_*, partner_api) for opted_out rows with granted_at NULL; member-history-streams.ts:77-103; writers optin-prompt.ts:37, my-card-handler.ts:38, consent-record-repository.ts:27,308; granted_at only at consent-record-repository.ts:184 and 073:203"
  decided: "rejected prompt shows no neutral item (the existing consent_revoked event reads 'Declined marketing opt-in')"
  gap: "partner_api opted_out rows without granted_at get no grant item (could have been pending); MEM-006"
invariants:
  - "member lookup scoped by restaurant runs before any source query; a miss returns 404"
  - "receipts/points/redeem/pos/stamps come from events only"
  - "no .in() over id lists; no message bodies or raw data_json in the API answer"
unverified:
  - "error and empty lines in a browser (unit-tested only) — owner: verifier"
  - "zh-HK at 390 — owner: verifier"
  - "speed on prod volume; events has no member_id index (300k local rows: 11.6/14.5 ms seq scan) — owner: main (MEM-006 index decision)"
review_focus:
  - "src/infrastructure/supabase/repositories/member-history-repository.ts readStream: tie split into two queries"
  - "src/domain/services/member-history-page.ts cursorBound: lte/lt direction by kind order"
  - "src/infrastructure/supabase/repositories/member-history-repository.ts scoped(): consent .or() with quoted phone"
scope_drift:
  - "debugging_journals/ and .claude/kanban.json are outside files_allowed: root cause is recorded in the impl note's r1 section instead"
in_flight: []
next_step: "Re-review PR #300 r1 commit; then MEM-006 (stored stop channel + partner pending-vs-granted discriminator, missing life-cycle events)."
