---
id: artifacts/2026-12-03-deposits-dark-release-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-03
status: active
item: REL-2026-12-03-deposits-dark
state: done
brief: inline (team-lead, REL-2026-12-03-deposits-dark) + rulings 2026-12-03 (swap go; rollback-deposits-dark)
base: 88edd42e
head: dfdf38b6
branch: docs/deposits-dark-release-records
pushed: true
stage: poc
gate: {result: pass, at: 2026-12-03T07:03Z}
next: {owner: team-lead, action: "merge the records PR into develop (it touches .claude/kanban.json, so it is not an auto low-risk merge)"}
blockers: []
refs: [deploys/2026-12-03-deposits-dark-release-runbook, github:258, deploys/2026-11-26-book-012-release-runbook, deploys/2026-12-01-sec-next-release-runbook]
---
ac:
  AC-1: {result: pass, evidence: "runbook Pre-flight table: box 14946640 + 14949580; ledger 96, pending exactly 097-103; no destructive statement (no data copy needed); lazy Stripe adapter + local start + 52 switch/route tests (local webhook 500 explained, ruling 3); release-backup-389dd13; crons listed, nothing scheduled"}
  AC-2: {result: pass, evidence: "Forge env PUT 06:59:48Z: 67 lines unchanged + 2 added (comment, DEPOSITS_ENABLED=off); four STRIPE_* absent in site .env and .next/standalone/.env (ac2-env-box.log, box-after.log); undo in runbook Rollback"}
  AC-3: {result: pass, evidence: "PR #258 merge commit → main dfdf38b6; release.sh exit 0 → release dc664039, RELEASE.json source_commit dfdf38b6, BUILD_ID PRajyqK4EOgx51zJW845y; Forge 84708690 applied 097-103, ledger tail 103; pids 1962697/1962774"}
  AC-4: {result: pass, evidence: "ac4-public-smoke.log, ac4-db.log, box-logs-10min.log: health 200; /b 200 form, no deposit wording visible; /p random 404; webhook POST 404; availability/OpenAPI no deposit field (bicho 10 times listed); all deposit tables 0; no new error class in 14 min. Settings screenshot NOT verified (no pinned prod test account)"}
  AC-5: {result: pass, evidence: "runbook deploys/2026-12-03-deposits-dark-release-runbook; kanban BOOK-014,016-023 → done with release notes; poc-log line; records PR into develop"}
decisions:
  - "worktree .env.local = primary's minus its 2 STRIPE_* lines, so no Stripe key (even test) can enter a build; .env.production.local cmp-identical"
  - "no data copy for 097-103: no row-changing statement, CHECKs only widened, 102 adds a nullable column, dropped functions replaced by default-param supersets"
  - "rollback = rollback-deposits-dark 01d6b788 (497b7927 + the 7 migration files), pushed and kept; a 389dd13 redeploy fails at db push under set -e [ruling 2]"
  - "kanban: the 9 items moved to done with status done and a 'Released 2026-12-03 (deposits dark)' note; BOOK-014/016/017/018 note that deposits stay dark until the switch and STRIPE_* are set"
failed:
  - tried: "local release-build start: POST /api/webhooks/payments/stripe expecting 404"
    why: "the build inlines the prod Supabase URL; this Mac has only the DEV key, so the in-flight read fails open (R78), then 500 not_configured"
    evidence: "runbook AC-1d note"
    replaced_by: "switch/route tests + prod AC-4 404 (ruling 3)"
invariants:
  - "deploy.sh with deposits off needs no STRIPE_*: the adapter is built only per deposit row or after the webhook's switch check"
  - "any future rollback bundle must carry migrations 097-103"
unverified:
  - "Settings → Booking without Payments/Deposit blocks for a signed-in staff user — needs a pinned prod test account (owner)"
review_focus: []
scope_drift: []
in_flight: []
