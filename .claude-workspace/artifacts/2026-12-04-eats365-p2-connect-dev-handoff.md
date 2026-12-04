---
id: artifacts/2026-12-04-eats365-p2-connect-dev-handoff
type: artifact
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [artifacts/2026-12-04-eats365-p2-connect-impl, specs/2026-12-04-eats365-dashboard-connect, kanban:EATS-002]
---

# EATS-002 P2 slice 1 dev handoff

- stage: POC (WT_STAGE=poc)
- branch: feature/eats365-p2-dashboard-connect (from f05fbad1), PR #262 https://github.com/xavierau/omc/pull/262 stacked on #259 (base feature/eats365-p1-crm-core)
- primary artifact: artifacts/2026-12-04-eats365-p2-connect-impl
- evidence: tests/evidence/2026-12-04-eats365-p2-connect/ (ac1-red-backend.log, ac1-red-ui.log, ac1-green.log, ac2-tsc.log, ac3-live-walk.log, cleanup.log, design-detector.log, layout-audit.md, 01-09 screenshots)
- suite changed after freeze: the P1 `create-integration.test.ts` credentials assertion now expects last4 + rotated-at (plan step 1); `integrations-i18n-keys.test.ts` extra-keys check now compares leaf paths (stricter); my own view tests changed `statusActive` to `active` when the card moved to common status words. No case removed or weakened.
- done: plan steps 1-6, R1-R5 with tests, live walk on local Supabase with own restaurant/users (deleted afterwards), screenshots zh-HK + en, admin + staff.
- in_flight: none
- next_step: caller dispatches review; owner walk on :3130 picks the branch up by hot reload (P1 endpoints unchanged).
- untouched by me in this tree: `.claude-workspace/reviews/2026-12-04-eats365-p1-r4-r10-review.md` (modified) and `reviews/2026-12-04-eats365-p1-r11-rereview.md` (untracked) appeared from another agent; not committed.
