# Workspace Index

_Last updated: 2026-07-28 — rebuilt by scanning the artifact frontmatter on disk after the
previous index was accidentally overwritten by a worktree-local index. Descriptions are
derived from each file's title/frontmatter, so wording may differ from the original entries;
no artifact files were lost._

## Active

### UI Map
- [ui-map/INDEX.md](ui-map/INDEX.md) — scaffolded 2026-08-24 (ui-test-runner), all fields TODO, no run has occurred yet

### Specs
- [2026-12-12-inbox-003-inbound-media](specs/2026-12-12-inbox-003-inbound-media.md) — INBOX-003 inbox slice 3 PRD: inbound photos + voice notes (main)
- [2026-12-11-inbox-002-assignment-live-updates](specs/2026-12-11-inbox-002-assignment-live-updates.md) — INBOX-002 inbox slice 2 PRD: assignment + live updates (main)
- [2026-12-07-stamp-reward-retry](specs/2026-12-07-stamp-reward-retry.md) — EATS-005 PRD: a completed stamp card always gets its reward coupon (main)
- [2026-12-04-eats365-dashboard-connect](specs/2026-12-04-eats365-dashboard-connect.md) — EATS-002 PRD: restaurant connects Eats365 from the dashboard (main)
- [2026-12-03-eats365-crm-p1](specs/2026-12-03-eats365-crm-p1.md) — EATS-001 P1 PRD: Eats365 POS calls our CRM endpoints (main)
- [2026-12-02-book-022-calendar-day-view-table](specs/2026-12-02-book-022-calendar-day-view-table.md) — BOOK-022 PRD: calendar Day view + staff-only Table (main)
- [2026-12-02-book-019-seated-slot-limit](specs/2026-12-02-book-019-seated-slot-limit.md) — BOOK-019 PRD: per-slot limit counts guests still seated (main)
- [2026-12-02-book-020-special-date-overrides](specs/2026-12-02-book-020-special-date-overrides.md) — BOOK-020 PRD: special dates with their own booking settings (main)
- [2026-12-02-book-016-link-existing-stripe](specs/2026-12-02-book-016-link-existing-stripe.md) — BOOK-016: link an existing Stripe account, AC-1..AC-5 (main)
- [2026-11-27-book-014-booking-deposits](specs/2026-11-27-book-014-booking-deposits.md) — BOOK-014 PRD: booking deposits, Stripe Connect Standard behind a provider port (main)
- [2026-09-10-int-001-member-creation-api](specs/2026-09-10-int-001-member-creation-api.md) — INT-001 member API + webhook PRD rev2 (product-manager)
- [2026-06-07-stamp-collection-campaign](specs/2026-06-07-stamp-collection-campaign.md) — PRD: Stamp Collection Campaign ("Digital Stamp Card") (product-manager)

### Plans
- [2026-12-12-inbox-003-inbound-media](plans/2026-12-12-inbox-003-inbound-media.md) — INBOX-003 POC plan: W1a storage, W1b Gemini media, W2 UI, W3 release (main)
- [2026-12-11-inbox-002-assignment-live-updates](plans/2026-12-11-inbox-002-assignment-live-updates.md) — INBOX-002 POC plan: W1 backend, W2 UI, Realtime signals (main)
- [2026-12-07-stamp-reward-retry](plans/2026-12-07-stamp-reward-retry.md) — EATS-005 plan: issued marker, one-coupon guard, cron reconcile, 6 steps (main)
- [2026-12-04-eats365-dashboard-connect](plans/2026-12-04-eats365-dashboard-connect.md) — EATS-002 plan: connect card, rotate, on/off, 6 steps (main)
- [2026-12-03-eats365-roadmap](plans/2026-12-03-eats365-roadmap.md) — Eats365 roadmap P1-P3 + owner decisions, earning settings (main)
- [2026-12-03-eats365-crm-p1](plans/2026-12-03-eats365-crm-p1.md) — EATS-001 P1 plan: migration, 7 routes, setup script, tunnel (main)
- [2026-12-02-book-022-calendar-day-view-table](plans/2026-12-02-book-022-calendar-day-view-table.md) — BOOK-022 plan: migration 102, tableClash, Day view layout (main)
- [2026-12-02-book-019-seated-slot-limit](plans/2026-12-02-book-019-seated-slot-limit.md) — BOOK-019 plan: seatedAt domain rule, migration 099, SQL/TS parity (main)
- [2026-11-29-book-017-refunded-another-way](plans/2026-11-29-book-017-refunded-another-way.md) — BOOK-017 plan: refunded_elsewhere status, failure reason, mig 098 (main)
- [2026-11-27-book-014-booking-deposits](plans/2026-11-27-book-014-booking-deposits.md) — BOOK-014 plan: W0–W6, migration 096, PaymentGatewayPort + Stripe/test adapters (main)
- [2026-11-19-agent-booking-poppy](plans/2026-11-19-agent-booking-poppy.md) — BOOK-003 plan: agent booking via poppy.json + WhatsApp code (main)
- [2026-09-10-camp-012-013-guardrail-defaults-and-recipient-rpc](plans/2026-09-10-camp-012-013-guardrail-defaults-and-recipient-rpc.md) — #161/#162: mig 078+079, 3 WIs (solution-architect)
- [2026-09-10-int-001-member-creation-api](plans/2026-09-10-int-001-member-creation-api.md) — INT-001 plan: 13 WIs, mig 069–072, 2 queues, closes all 13 threat items (solution-architect)
- [2026-09-09-tpl-011-video-template-header](plans/2026-09-09-tpl-011-video-template-header.md) — TPL-011: VIDEO template header — per-bucket upload policy (16MB video on wa-template-media only), Kapso adapter mime map, media-neutral wording, form Video option + VideoUploader, i18n; Kapso video ingest unverified (probe + prod verify); nginx body limit deploy precondition (solution-architect)
- [2026-08-28-wonb-018-019-csv-parser-and-template](plans/2026-08-28-wonb-018-019-csv-parser-and-template.md) — #148/#147 CSV plan (solution-architect)
- [2026-08-28-tag-001-issues-138-139](plans/2026-08-28-tag-001-issues-138-139.md) — #138/#139 deltas on PR #51: 12 items, mig 067 (solution-architect)
- [2026-08-24-issue-111-member-detail-idor](plans/2026-08-24-issue-111-member-detail-idor.md) — #111: cross-tenant IDOR on the member-detail path — scope all three queries by restaurant_id, 404 on a foreign id (solution-architect)
- [2026-08-24-waq-014-gate-error-diagnosability](plans/2026-08-24-waq-014-gate-error-diagnosability.md) — #117: gate error names trustReason not Meta
- [2026-07-28-tpl-009-template-status-sync](plans/2026-07-28-tpl-009-template-status-sync.md) — Issue #93: Forge cron + template-status webhook so Meta template statuses sync (solution-architect) — _carries a post-review amendment; AC3 superseded_
- [2026-07-26-reply-007-per-tenant-contact-flow](plans/2026-07-26-reply-007-per-tenant-contact-flow.md) — REPLY-007: per-WABA flow id + per-tenant form labels (solution-architect)
- [2026-07-26-reply-005-contact-form-flow](plans/2026-07-26-reply-005-contact-form-flow.md) — REPLY-005: contact-us mode — redirect | WhatsApp Flow form → email + ack (solution-architect)
- [2026-07-15-tpl-003-template-meta-submission](plans/2026-07-15-tpl-003-template-meta-submission.md) — TPL-003: templates stuck in draft — prepare components for Meta, propagate rejections (solution-architect)
- [2026-07-06-reply-001-contact-redirect](plans/2026-07-06-reply-001-contact-redirect.md) — REPLY-001: contact-redirect action in the fallback reply menu (solution-architect)
- [2026-07-03-camp-001-claim-button-flow](plans/2026-07-03-camp-001-claim-button-flow.md) — CAMP-001: claim-button campaign flow, lazy coupon/QR on tap (solution-architect)
- [2026-06-10-dev-whatsapp-mocks](plans/2026-06-10-dev-whatsapp-mocks.md) — Dev-only WhatsApp mock utilities: fake provider + WABA-status simulator (claude)
- [2026-06-09-stamp-collection-build-plan](plans/2026-06-09-stamp-collection-build-plan.md) — Stamp Collection MVP, reviewed and build-ready (solution-architect)

### Threats
- [2026-12-12-inbox-003-inbound-media](threats/2026-12-12-inbox-003-inbound-media.md) — INBOX-003 threat model: diner media storage, serving, Gemini, R1-R11, CONDITIONAL (main)
- [2026-12-11-inbox-002-assignment-live-updates](threats/2026-12-11-inbox-002-assignment-live-updates.md) — INBOX-002 threat model: assignment authz + live channel, R1-R10, CONDITIONAL (main)
- [2026-12-07-stamp-reward-retry](threats/2026-12-07-stamp-reward-retry.md) — EATS-005 threat model: R1-R6, APPROVED (main)
- [2026-12-04-eats365-dashboard-connect](threats/2026-12-04-eats365-dashboard-connect.md) — EATS-002 threat model: R1-R5, APPROVED (main)
- [2026-12-03-eats365-crm-p1](threats/2026-12-03-eats365-crm-p1.md) — EATS-001 P1 threat model: R1-R13, CONDITIONAL (main)
- [2026-12-02-book-016-link-existing-stripe](threats/2026-12-02-book-016-link-existing-stripe.md) — BOOK-016 addendum: APPROVED, R71–R75 (main)
- [2026-11-29-book-017-refunded-another-way](threats/2026-11-29-book-017-refunded-another-way.md) — BOOK-017 addendum: APPROVED, R67–R70 (main)
- [2026-11-27-book-014-booking-deposits](threats/2026-11-27-book-014-booking-deposits.md) — BOOK-014: CONDITIONAL, R47–R66 (main)
- [2026-11-19-agent-booking-poppy](threats/2026-11-19-agent-booking-poppy.md) — BOOK-003: CONDITIONAL, R31–R46 (main)
- [2026-11-19-agent-001-ai-reply-agent](threats/2026-11-19-agent-001-ai-reply-agent.md) — AGENT-001 AI reply agent: APPROVED after OR1 confirmed (prod Gemini key paid) (main)
- [2026-09-10-int-001-member-creation-api](threats/2026-09-10-int-001-member-creation-api.md) — INT-001: CONDITIONAL, 4 Critical, 8 High (security-architect)
- [2026-06-09-stamp-collection-plan-review](threats/2026-06-09-stamp-collection-plan-review.md) — Threat model review of the Stamp Collection plan, post-LOCKED decisions (security-architect)
- [2026-06-07-stamp-collection-loop](threats/2026-06-07-stamp-collection-loop.md) — Threat model: staff-operated stamp collection loop (security-architect)

### Deploys
- [2026-12-01-sec-next-release-runbook](deploys/2026-12-01-sec-next-release-runbook.md) — SEC-NEXT (#243) alone to prod: #246 → main 497b792 → release 389dd13, Next 16.4.6, no migration (dev)
- [2026-11-26-book-012-release-runbook](deploys/2026-11-26-book-012-release-runbook.md) — BOOK-012+TPL-012+BUILD-FONT-001 to prod: main ffcf73a → release b8976f9, mig 094 (dev)
- [2026-11-22-book-009-010-release-runbook](deploys/2026-11-22-book-009-010-release-runbook.md) — BOOK-009/010 to prod: #225 → main 0c41a4d → release f495266, mig 091-093 (dev)
- [2026-11-20-wonb-020-release-runbook](deploys/2026-11-20-wonb-020-release-runbook.md) — WONB-020 to prod: #221 → main 660f82d → release c353dea, mig 089 + 090 (dev)
- [2026-11-20-agent-005-release-runbook](deploys/2026-11-20-agent-005-release-runbook.md) — AGENT-005 to prod: #219 → main fe1cdbf → release d05e647, no migration (dev)
- [2026-11-20-book-008-release-runbook](deploys/2026-11-20-book-008-release-runbook.md) — BOOK-008 to prod: #217 → main 1f2b9eb → release d74942c, mig 088 (dev)
- [2026-11-20-book-007-release-runbook](deploys/2026-11-20-book-007-release-runbook.md) — BOOK-007 to prod: #211 → main 23dc635 → release ca44103, mig 087 (dev)
- [2026-11-20-book-006-release-runbook](deploys/2026-11-20-book-006-release-runbook.md) — BOOK-006 to prod: #208 → main 99f8173 → release 8de9aea, no migration (dev)
- [2026-11-20-agent-004-release-runbook](deploys/2026-11-20-agent-004-release-runbook.md) — AGENT-004 to prod: #205 → main 4af4caa → release e5ddd70, no migration (dev)
- [2026-11-20-camp-016-release-runbook](deploys/2026-11-20-camp-016-release-runbook.md) — CAMP-016 to prod: #202, release b40e2e2, mig 086 (dev)
- [2026-11-19-book-004-release-runbook](deploys/2026-11-19-book-004-release-runbook.md) — BOOK-004 to prod: #199 → main f1fa26b → release 79c2634, no migration (dev)
- [2026-11-19-book-003-release-runbook](deploys/2026-11-19-book-003-release-runbook.md) — BOOK-003 to prod dark: sync #192, release #193 → main 45a1023 → release da99e4d, mig 084, BUILD_ID 4VXrhhE4uWnAnm-o-34bu; agent booking off for all 7 restaurants (dev)
- [2026-11-19-agent-001-book-release-runbook](deploys/2026-11-19-agent-001-book-release-runbook.md) — AGENT-001 to prod: #187/#189 → main 091b36b → release 55995fa, mig 083, BUILD_ID iOPJoRj0NXfsHDLCC1TO3, live Gemini probe 200; omc → shadow 06:42:49Z, other 6 off (dev)
- [2026-10-07-mem-001-004-release-runbook](deploys/2026-10-07-mem-001-004-release-runbook.md) — MEM-001/004 prod release, mig 080+081 (devops-engineer)
- [2026-09-10-camp-012-013-release-runbook](deploys/2026-09-10-camp-012-013-release-runbook.md) — CAMP-012/013 (#164→#168) to prod: main 4aa7752 → release 7884616, mig 078+079, gate 1 growth/5 starter, pids 1740620/1740730, health 200 (devops-engineer)
- [2026-08-28-tag-001-release-runbook](deploys/2026-08-28-tag-001-release-runbook.md) — #138/#139 to prod: #142 → #143 → main 8b18af7 → release 1493ad7, deploy facts, on-box probe of 065–068, blast radius, no-browser-walk caveat (claude)

### Reviews
- [2026-12-09-eats365-stack-merge-develop-review](reviews/2026-12-09-eats365-stack-merge-develop-review.md) — EATS-001 stack merge of develop 24cd6516 into 5 branches: APPROVED, scoping kept (verifier)
- [2026-12-07-stamp-reward-retry-r2-rereview](reviews/2026-12-07-stamp-reward-retry-r2-rereview.md) — EATS-005 r2 re-review of PR #267: APPROVED, 4 findings closed, 3 minor (verifier)
- ~~[2026-12-07-stamp-reward-retry-review](reviews/2026-12-07-stamp-reward-retry-review.md)~~ → superseded by 2026-12-07-stamp-reward-retry-r2-rereview
- [2026-12-06-eats365-pos-stamps-r2-rereview](reviews/2026-12-06-eats365-pos-stamps-r2-rereview.md) — EATS-004 r2 re-review of PR #266: APPROVED, 7 findings closed (verifier)
- ~~[2026-12-06-eats365-pos-stamps-review](reviews/2026-12-06-eats365-pos-stamps-review.md)~~ → superseded by 2026-12-06-eats365-pos-stamps-r2-rereview
- [2026-12-04-eats365-p2-pos-terms-r2-rereview](reviews/2026-12-04-eats365-p2-pos-terms-r2-rereview.md) — EATS-003 r2 re-review of PR #264: APPROVED (verifier)
- ~~[2026-12-04-eats365-p2-pos-terms-review](reviews/2026-12-04-eats365-p2-pos-terms-review.md)~~ → superseded by 2026-12-04-eats365-p2-pos-terms-r2-rereview
- [2026-12-04-eats365-p2-connect-review](reviews/2026-12-04-eats365-p2-connect-review.md) — EATS-002 PR #262 review: APPROVED, 0 blocking, 0 should-fix, 5 minor (verifier)
- [2026-12-04-eats365-p1-r4-r10-review](reviews/2026-12-04-eats365-p1-r4-r10-review.md) — EATS-001 r4-r10 re-review: CONDITIONAL, 0 blocking, 3 should-fix, 5 nits (verifier)
- [2026-12-04-sec-reward-coupon-scope-review](reviews/2026-12-04-sec-reward-coupon-scope-review.md) — PR #263 SEC-006 review: APPROVED, 0 critical, 4 sibling handlers (verifier)
- [2026-12-02-book-022-code-review](reviews/2026-12-02-book-022-code-review.md) — BOOK-022 /code-review: 8 findings, 7 fixed, month click escalated (dev)
- [2026-12-02-book-019-code-review](reviews/2026-12-02-book-019-code-review.md) — BOOK-019 /code-review: 8 findings, 5 fixed, change-request exclusion (dev)
- [2026-12-02-book-016-code-review](reviews/2026-12-02-book-016-code-review.md) — BOOK-016 /code-review high: 10 findings, 6 fixed (dev)
- [2026-11-29-book-014-w6cd-refund-review](reviews/2026-11-29-book-014-w6cd-refund-review.md) — PR #237 W6c+W6d refund money-path review: FAIL/CONDITIONAL, 3 important (list refusal stuck refund_pending, idempotent replay settles a failed refund refunded, partial dashboard refund adopted), 2 nits (verifier)
- [2026-11-29-book-014-w6e-rereview](reviews/2026-11-29-book-014-w6e-rereview.md) — PR #237 W6e re-review of the refund fixes: FAIL/CONDITIONAL; I-1, I-2, N-2 and decline coverage fixed, N-1 fixed (409 was already unavailable), I-3 partial: a total split over several dashboard refunds is adopted with one recorded (I-4) (verifier)
- [2026-11-26-book-013-r3-re-review](reviews/2026-11-26-book-013-r3-re-review.md) — PR #235 r3 re-review: APPROVED, R1/R2/R3/R7/R8 hold, 1 nit (verifier)
- [2026-11-21-book-010-f1-rereview](reviews/2026-11-21-book-010-f1-rereview.md) — PR #223 F1 re-review: APPROVED, 6/6 resolved, 1 new P3 (verifier)
- ~~[2026-11-21-book-010-review](reviews/2026-11-21-book-010-review.md)~~ → superseded by 2026-11-21-book-010-f1-rereview
- [2026-11-20-book-009-review](reviews/2026-11-20-book-009-review.md) — PR #222 substitute review: CONDITIONAL, 0 P0/P1, 2 P2, 6 P3 (verifier)
- [2026-11-20-wonb-020-r6-re-review](reviews/2026-11-20-wonb-020-r6-re-review.md) — PR #212 r6 re-review: APPROVED, J1–J4 fixed, 4 minor (verifier)
- [2026-11-19-agent-003-rereview](reviews/2026-11-19-agent-003-rereview.md) — PR #195 fix round r4 re-review: APPROVED — F1–F10 closed, 1 Important (N1 job-error claim throw → no response), 2 Minor (verifier)
- [2026-09-10-camp-012-013-delta-analyzer](reviews/2026-09-10-camp-012-013-delta-analyzer.md) — PR #164 fix delta: APPROVED, 3 Minor (analyzer)
- [2026-09-10-camp-012-013-gstack-review](reviews/2026-09-10-camp-012-013-gstack-review.md) — PR #164 gstack /review: ISSUES_FOUND — 0 Critical, 5 Informational, quality 7.5/10 (claude)
- [2026-09-10-camp-012-013-grok](reviews/2026-09-10-camp-012-013-grok.md) — #161/#162: CONDITIONAL — 1 Important, 1 Minor (grok-cli-reviewer)
- [2026-09-10-camp-012-013-analyzer](reviews/2026-09-10-camp-012-013-analyzer.md) — #161/#162: CONDITIONAL — 0 Critical, 3 Important (code-review-analyzer)
- [2026-09-10-int-001-confirmation](reviews/2026-09-10-int-001-confirmation.md) — INT-001 fix rounds: CONDITIONAL — 19 closed / 2 partial / 11 open, 2 new Important (N-1 pre-auth throttle, N-2 attempt budget) (code-review-analyzer)
- [2026-09-10-int-001-analyzer](reviews/2026-09-10-int-001-analyzer.md) — INT-001 branch: BLOCKED — 2 Critical (outbound exhaustion never dead-letters; resume no-op on jobId dedup), 8 Important (code-review-analyzer)
- [2026-09-10-int-001-grok](reviews/2026-09-10-int-001-grok.md) — INT-001 branch: BLOCKED — 1 Critical (next unpatched, req #13), 8 Important (grok-cli-reviewer)
- [2026-09-09-tpl-011-video-header-analyzer](reviews/2026-09-09-tpl-011-video-header-analyzer.md) — TPL-011 1fa9012: CONDITIONAL — 0 Critical, 2 Important (video pre-check message, unverified Kapso ingest), 7 Minor (code-review-analyzer)
- [2026-08-28-tag-001-issues-138-139-gemini](reviews/2026-08-28-tag-001-issues-138-139-gemini.md) — #138/#139 d728bb4: CONDITIONAL — 1 Critical (NUL byte made a source file binary; fixed) (gemini-cli-reviewer)
- [2026-08-28-tag-001-issues-138-139-analyzer](reviews/2026-08-28-tag-001-issues-138-139-analyzer.md) — #138/#139 d728bb4 second lane: CONDITIONAL — 0 Critical, 5 Important (NUL byte, CSV tag feedback, bulk success line, raw enum error, audience-scale reads), 13 Minor (code-review-analyzer)
- [2026-08-28-camp-009-issues-136-134-analyzer](reviews/2026-08-28-camp-009-issues-136-134-analyzer.md) — CAMP-009 #136/#134 second lane: CONDITIONAL — 0 Critical, 2 Important ({{code}}+null couponConfig; journal) (code-review-analyzer)
- [2026-08-28-camp-009-issues-136-134-gemini](reviews/2026-08-28-camp-009-issues-136-134-gemini.md) — #136+#134: APPROVED, 0 Critical/Important, 1 Minor (counter-order asymmetry) (gemini-cli-reviewer)
- [2026-08-27-camp-008-issue-131-gemini](reviews/2026-08-27-camp-008-issue-131-gemini.md) — #131 4831b5e: CONDITIONAL, 1 Critical (retract RPC lost-update) (gemini-cli-reviewer)
- [2026-08-27-camp-008-issue-131-analyzer](reviews/2026-08-27-camp-008-issue-131-analyzer.md) — #131 1775d79: CONDITIONAL, 0 Critical, 3 Important (code-review-analyzer)
- [2026-08-27-camp-004-quick-reply-gemini](reviews/2026-08-27-camp-004-quick-reply-gemini.md) — #132 9c41b04: APPROVED (gemini-cli-reviewer)
- [2026-08-27-camp-004-quick-reply-analyzer](reviews/2026-08-27-camp-004-quick-reply-analyzer.md) — #132 9c41b04 second lane: CONDITIONAL — 1 Important (journal), 6 Minor (code-review-analyzer)
- [2026-08-24-camp-007-media-header-analyzer](reviews/2026-08-24-camp-007-media-header-analyzer.md) — CAMP-007 second lane: CONDITIONAL — 2 Important (my-card post-claim throw; stale invariant doc) (code-review-analyzer)
- [2026-08-24-camp-007-media-header-gemini](reviews/2026-08-24-camp-007-media-header-gemini.md) — CAMP-007 media-header send fix (#127): APPROVED, no Critical, 1 Important (no Integration Map) (gemini-cli-reviewer)
- [2026-08-24-issue-111-idor-fix-second-lane](reviews/2026-08-24-issue-111-idor-fix-second-lane.md) — #111 IDOR fix second lane: APPROVED — 0 Critical/Important, 3 Minor noted (code-review-analyzer)
- [2026-08-24-issue-111-idor-fix-gemini](reviews/2026-08-24-issue-111-idor-fix-gemini.md) — #111 member-detail cross-tenant IDOR fix: APPROVED, no Critical/Important/Minor findings (gemini-cli-reviewer)
- [2026-08-24-waq-014-analyzer](reviews/2026-08-24-waq-014-analyzer.md) — WAQ-014 4552918 second lane: CONDITIONAL — 1 Important, length-guard swallow (code-review-analyzer)
- [2026-08-24-waq-014-gemini](reviews/2026-08-24-waq-014-gemini.md) — WAQ-014 gate error diagnosability (#117), 4552918: CONDITIONAL — 1 Critical (test swallows throw) (gemini-cli-reviewer)
- [2026-08-23-release-pipeline-critical-fixes-analyzer](reviews/2026-08-23-release-pipeline-critical-fixes-analyzer.md) — 36dae48 second lane: BLOCKED — 2 Critical (tar excludes strip Next trace runtime; PII already public) (code-review-analyzer)
- [2026-08-23-release-pipeline-critical-fixes-gemini](reviews/2026-08-23-release-pipeline-critical-fixes-gemini.md) — PR #113 follow-up (36dae48), 4 critical devops fixes: APPROVED, 1 Important, 2 Minor (gemini-cli-reviewer)
- [2026-08-23-issue-102-send-feedback-second-lane](reviews/2026-08-23-issue-102-send-feedback-second-lane.md) — PR #109/#102 backend second lane: APPROVED round 2 (33e1f96) — all 7 conditions verified fixed (code-review-analyzer)
- [2026-08-23-issue-77-email-queue-second-lane](reviews/2026-08-23-issue-77-email-queue-second-lane.md) — PR #106/#77 email queue second lane, round 2: APPROVED — all round-1 findings fixed or re-scoped (#110) (code-review-analyzer)
- [2026-08-23-issue-102-review-ui-second-lane](reviews/2026-08-23-issue-102-review-ui-second-lane.md) — PR #108/#102 review UI second lane: APPROVED (r2, ea1e19a fixed the decided-rows condition; r1 CONDITIONAL) (code-review-analyzer)
- [2026-08-23-issue-103-member-picker-second-lane](reviews/2026-08-23-issue-103-member-picker-second-lane.md) — PR #107/#103 second lane, round 2 (18b2f05): APPROVED — all conditions verified, 4 residual Minors (code-review-analyzer)
- [2026-08-23-issue-102-send-feedback-gemini-round3](reviews/2026-08-23-issue-102-send-feedback-gemini-round3.md) — PR #109/#102 round 3 (1bd761f): APPROVED, all findings resolved (gemini-cli-reviewer)
- [2026-08-23-issue-102-review-ui-gemini](reviews/2026-08-23-issue-102-review-ui-gemini.md) — PR #108/#102 WAQ-011 review UI + campaign feedback: APPROVED, no Critical/Important, 1 Minor (gemini-cli-reviewer)
- [2026-08-23-issue-77-email-queue-gemini](reviews/2026-08-23-issue-77-email-queue-gemini.md) — Issue #77 / PR #106: contact-form email → BullMQ `email-send` queue: APPROVED, no Critical/Important findings, 2 Minor (gemini-cli-reviewer)
- [2026-08-23-issue-103-member-picker-gemini](reviews/2026-08-23-issue-103-member-picker-gemini.md) — PR #107/#103 member picker, round 3: APPROVED (gemini-cli-reviewer)
- [2026-07-28-tpl-009-second-lane](reviews/2026-07-28-tpl-009-second-lane.md) — TPL-009 second lane (grok 402 stand-in): BLOCKED — 2 Critical (post-miss name fallback, multi-WABA cross-tenant write) (code-review-analyzer)
- [2026-07-28-tpl-009-gemini](reviews/2026-07-28-tpl-009-gemini.md) — TPL-009: CONDITIONAL — 3 Critical (cron SYNCABLE_STATUSES trap, name-fallback data bleed, idempotency timestamp gap) (gemini-cli-reviewer)
- [2026-07-17-tpl-004-image-header-upload-gemini-r2](reviews/2026-07-17-tpl-004-image-header-upload-gemini-r2.md) — TPL-004 image-header handle minting, round 2 (gemini-cli-reviewer)
- [2026-07-17-tpl-004-image-header-upload-grok-round2](reviews/2026-07-17-tpl-004-image-header-upload-grok-round2.md) — TPL-004 image-header resumable upload → Meta handle, round 2 (grok-cli-reviewer)
- [2026-07-16-tpl-003-template-meta-submission-gemini](reviews/2026-07-16-tpl-003-template-meta-submission-gemini.md) — TPL-003 template Meta submission & rejection propagation (gemini-cli-reviewer)
- [2026-07-16-tpl-003-template-meta-submission-grok](reviews/2026-07-16-tpl-003-template-meta-submission-grok.md) — TPL-003 template Meta submission, issue #64 (grok-cli-reviewer)
- [2026-07-06-reply-001-review](reviews/2026-07-06-reply-001-review.md) — REPLY-001 per-tenant contact-redirect CTA (code-review-analyzer)

### Tests
- [evidence/2026-12-12-inbox-003-w1a](tests/evidence/2026-12-12-inbox-003-w1a/) — INBOX-003 W1a: local-stack media walk 38/38, app/webhook logs deny-listed, gate (dev)
- [evidence/2026-12-12-inbox-003-w2](tests/evidence/2026-12-12-inbox-003-w2/) — INBOX-003 W2: media UI walk en+zh-HK 37/37 each, WebKit audio, gate (dev)
- [evidence/2026-12-11-inbox-002-w1](tests/evidence/2026-12-11-inbox-002-w1/) — INBOX-002 W1: slot-DB SQL tests, route tests, gate, R10 grep (dev)
- [evidence/2026-12-11-inbox-002-w1r2](tests/evidence/2026-12-11-inbox-002-w1r2/) — INBOX-002 W1 r2: F1 deadlock red/green, slot-DB + route tests, mutants, gate (dev)
- [evidence/2026-12-11-inbox-002-w2](tests/evidence/2026-12-11-inbox-002-w2/) — INBOX-002 W2: two-staff walk on real local Realtime (1440/390), R7 probe, mutants, gate (dev)
- [evidence/2026-12-11-inbox-002-w2r2](tests/evidence/2026-12-11-inbox-002-w2r2/) — INBOX-002 W2 r2: walk 29/29, F3 probe on real Realtime, mutants, gate (dev)
- [evidence/2026-12-11-inbox-002-w2r3](tests/evidence/2026-12-11-inbox-002-w2r3/) — INBOX-002 W2 r3: red-first logs, mutants 11/11, gate, walk 29/29 (dev)
- [evidence/2026-12-10-waq-015](tests/evidence/2026-12-10-waq-015/) — WAQ-015 walk: STOP/CARD/START/JOIN on local Supabase, trapped sends (dev)
- [evidence/2026-12-07-stamp-reward-retry-r2](tests/evidence/2026-12-07-stamp-reward-retry-r2/) — EATS-005 r2: red/green unit+DB, mig 108 local, gate, push (dev)
- [evidence/2026-12-07-stamp-reward-retry](tests/evidence/2026-12-07-stamp-reward-retry/) — EATS-005 evidence: DB red/green, curl walk, gate, push (dev)
- [evidence/2026-12-06-eats365-pos-stamps-r2](tests/evidence/2026-12-06-eats365-pos-stamps-r2/) — EATS-004 r2: red/green DB, close latency, gate, push (dev)
- [evidence/2026-12-05-eats365-pos-stamps](tests/evidence/2026-12-05-eats365-pos-stamps/) — EATS-004 evidence: DB red/green, curl walk, gate (dev)
- [evidence/2026-12-04-eats365-p2-pos-terms-r2](tests/evidence/2026-12-04-eats365-p2-pos-terms-r2/) — EATS-003 r2: red/green, expiry walk, toast shots zh-HK/en, gate (dev)
- [evidence/2026-12-04-eats365-p2-pos-terms](tests/evidence/2026-12-04-eats365-p2-pos-terms/) — EATS-003 evidence: red/green, gate, live walk, zh-HK/en shots, cleanup (dev)
- [evidence/2026-12-04-eats365-p2-connect-r2](tests/evidence/2026-12-04-eats365-p2-connect-r2/) — EATS-002 r2: red/green, real-DB race, tsc (dev)
- [evidence/2026-12-04-eats365-p2-connect](tests/evidence/2026-12-04-eats365-p2-connect/) — EATS-002 evidence: red/green, tsc, live walk, zh-HK/en shots (dev)
- [evidence/2026-12-04-eats365-p1-r11](tests/evidence/2026-12-04-eats365-p1-r11/) — EATS-001 P1 r11 evidence: S1/S2/N1/N2 red/green, DB 44/44, local re-apply (dev)
- [evidence/2026-12-03-eats365-p1-r3](tests/evidence/2026-12-03-eats365-p1-r3/) — EATS-001 P1 r3 evidence: G1-G9 red/green, DB 26/26, tsc, full suite (dev)
- [evidence/2026-12-03-eats365-p1-r2](tests/evidence/2026-12-03-eats365-p1-r2/) — EATS-001 P1 r2 evidence: F1-F9 red/green, DB 21/21, dev-app local proof (dev)
- [evidence/2026-12-03-eats365-p1](tests/evidence/2026-12-03-eats365-p1/) — EATS-001 P1 evidence: suites, mutation red, setup, tunnel e2e (dev)
- [evidence/2026-11-20-book-009-w1](tests/evidence/2026-11-20-book-009-w1/w1-091-assert.log) — migration 091 on scratch Postgres: 7/7 constraint checks (dev)
- [evidence/2026-11-20-book-009-w23](tests/evidence/2026-11-20-book-009-w23/) — W2/W3 harness screenshots D1–D3, A1–A2 + layout audits (dev)
- [evidence/2026-11-20-book-009-w4](tests/evidence/2026-11-20-book-009-w4/w4-routes.log) — PAP availability + refused POST route-level log (dev)
- [evidence/2026-11-20-book-009-i](tests/evidence/2026-11-20-book-009-i/walk-log.md) — I-009 walk on local Supabase 001–091 + PAP curl, suite/tsc logs (dev)
- [evidence/2026-11-20-book-010-w1](tests/evidence/2026-11-20-book-010-w1/ac3-race.log) — 092 on scratch Postgres: last-seat race, fuzz, grants; PostgREST smoke; red/green, tsc, eslint, full suite (dev)
- [evidence/2026-11-21-book-010-w2](tests/evidence/2026-11-21-book-010-w2/walk-log.md) — W2 local-stack walk 1440/390, layout audit 0 blocking, red/green, tsc (dev)
- [evidence/2026-11-21-book-010-i](tests/evidence/2026-11-21-book-010-i/walk-log.md) — I-010 walk: 3-way consistency, schedule off, code step on local stack (dev)
- [evidence/2026-11-20-book-009-f1](tests/evidence/2026-11-20-book-009-f1/red-run.log) — F1 red run 47/89 failing at base, green, scopes, tsc, full suite (dev)
- [2026-09-10-int-001-ui-walk](tests/2026-09-10-int-001-ui-walk.md) — WI-12: BLOCKED by DEV PostgREST schema-cache gap; list/create/inbound-rotate PASS, 2 frontend defects found (ui-test-runner)
- [2026-09-09-tpl-011-video-header-ui](tests/2026-09-09-tpl-011-video-header-ui.md) — I-1 wiring walk PASS, 0 blocking layout (ui-test-runner)
- [2026-08-28-tag-001-issues-138-139-acceptance](tests/2026-08-28-tag-001-issues-138-139-acceptance.md) — #138/#139 acceptance: **PASSED WITH GAPS** — 1 blocking (CSV tag feedback, fixed in review round 1), 11 non-blocking; mutation-tested; code-level only, no browser env (qa-engineer)
- [2026-08-24-issue-111-acceptance-verdict](tests/2026-08-24-issue-111-acceptance-verdict.md) — #111 member-detail IDOR: acceptance verdict **PASSED** on AC1–AC6, mutation-tested; 6 non-blocking gaps (qa-engineer)
- [2026-07-28-tpl-009-acceptance](tests/2026-07-28-tpl-009-acceptance.md) — I-1: end-to-end route integration suite + acceptance verdict PASSED (qa-engineer)

### Investigations
- [2026-07-03-campaign-broadcast-qr-instead-of-claim](investigations/2026-07-03-campaign-broadcast-qr-instead-of-claim.md) — Campaign broadcast sends QR eagerly instead of the claim-button flow (bug-hunter) — _status: resolved_

### Artifacts
- [2026-12-12-inbox-003-w1a-impl](artifacts/2026-12-12-inbox-003-w1a-impl.md) — INBOX-003 W1a impl note: mig 118, media job, private bucket, staff media route, prune; W1b/W2 contract (dev)
- [2026-12-12-dev-inbox-003-w1a-handoff](artifacts/2026-12-12-dev-inbox-003-w1a-handoff.md) — INBOX-003 W1a dev handoff: inbound media storage + serving, draft PR into develop (dev)
- [2026-12-12-inbox-003-w2-impl](artifacts/2026-12-12-inbox-003-w2-impl.md) — INBOX-003 W2 impl note: thread/list media UI, viewer, states; route Range gap (dev)
- [2026-12-12-dev-inbox-003-w2-handoff](artifacts/2026-12-12-dev-inbox-003-w2-handoff.md) — INBOX-003 W2 dev handoff: media UI, draft PR into inbound-media branch (dev)
- [2026-12-12-inbox-003-privacy-policy-draft](artifacts/2026-12-12-inbox-003-privacy-policy-draft.md) — INBOX-003 privacy-policy redline (EN+繁中) for legal review, AI/Gemini (dev)
- [2026-12-11-dev-inbox-002-w1-handoff](artifacts/2026-12-11-dev-inbox-002-w1-handoff.md) — INBOX-002 W1 dev handoff: assignment + live-signal backend, PR into develop (dev)
- [2026-12-11-dev-inbox-002-w1r2-handoff](artifacts/2026-12-11-dev-inbox-002-w1r2-handoff.md) — INBOX-002 W1 r2 dev handoff: six PR #281 review fixes (dev)
- [2026-12-11-inbox-002-w1-impl](artifacts/2026-12-11-inbox-002-w1-impl.md) — INBOX-002 W1 impl note: mig 115, claim/assign, Mine/Unassigned, live signals (dev)
- [2026-12-11-dev-inbox-002-w2-handoff](artifacts/2026-12-11-dev-inbox-002-w2-handoff.md) — INBOX-002 W2 dev handoff: assignment UI + live updates (dev)
- [2026-12-11-inbox-002-w2-impl](artifacts/2026-12-11-inbox-002-w2-impl.md) — INBOX-002 W2 impl note: assignment UI, locked composer, Realtime + poll fallback, anon-join fix (dev)
- [2026-12-11-inbox-002-w2r2-impl](artifacts/2026-12-11-inbox-002-w2r2-impl.md) — INBOX-002 W2 r2 impl note: safety refetch, ordered refreshes, live on system ok (dev)
- [2026-12-11-dev-inbox-002-w2r2-handoff](artifacts/2026-12-11-dev-inbox-002-w2r2-handoff.md) — INBOX-002 W2 r2 dev handoff: 8 PR #281 review fixes (dev)
- [2026-12-11-inbox-002-w2r3-impl](artifacts/2026-12-11-inbox-002-w2r3-impl.md) — INBOX-002 W2 r3 impl note: window boundary, success-only gate, assignee retry (dev)
- [2026-12-11-dev-inbox-002-w2r3-handoff](artifacts/2026-12-11-dev-inbox-002-w2r3-handoff.md) — INBOX-002 W2 r3 dev handoff: 3 important + 4 nit review fixes (dev)
- [2026-12-10-dev-inbox-001-w2f-handoff](artifacts/2026-12-10-dev-inbox-001-w2f-handoff.md) — INBOX-001 W2f: develop (WAQ-015) merged, silent START in handover (dev)
- [2026-12-09-dev-inbox-001-w1-handoff](artifacts/2026-12-09-dev-inbox-001-w1-handoff.md) — INBOX-001 W1 dev handoff: inbox backend slice, draft PR #269 (dev)
- [2026-12-09-inbox-001-w1-impl](artifacts/2026-12-09-inbox-001-w1-impl.md) — INBOX-001 W1 impl note: mig 109, ingest, handover gate, send mirror, prune cron (dev)
- [2026-12-09-dev-inbox-001-w2-handoff](artifacts/2026-12-09-dev-inbox-001-w2-handoff.md) — INBOX-001 W2 dev handoff: inbox API + /dashboard/inbox, draft PR #269 (dev)
- [2026-12-09-inbox-001-w2-impl](artifacts/2026-12-09-inbox-001-w2-impl.md) — INBOX-001 W2 impl note: mig 110, staff inbox routes, UI, handover race fix, walk evidence (dev)
- [2026-12-09-dev-inbox-001-w2b-handoff](artifacts/2026-12-09-dev-inbox-001-w2b-handoff.md) — INBOX-001 W2b dev handoff: contact-us handover when AI off, one ack (dev)
- [2026-12-09-inbox-001-w2b-impl](artifacts/2026-12-09-inbox-001-w2b-impl.md) — INBOX-001 W2b impl note: mig 111 atomic start, contact-us decision, handover ack (dev)
- [2026-12-10-waq-015-stop-marketing-only-impl](artifacts/2026-12-10-waq-015-stop-marketing-only-impl.md) — WAQ-015 impl: STOP marketing-only, START/JOIN resubscribe (dev)
- [2026-12-08-eats365-stack-merge-develop-handoff](artifacts/2026-12-08-eats365-stack-merge-develop-handoff.md) — EATS-001 stack: develop 24cd6516 (#263) merged into all 5 branches (dev)
- [2026-12-07-stamp-reward-retry-r2-dev-handoff](artifacts/2026-12-07-stamp-reward-retry-r2-dev-handoff.md) — EATS-005 r2 dev handoff: review C1, I1, M1, M3 fixed (dev)
- [2026-12-07-stamp-reward-retry-dev-handoff](artifacts/2026-12-07-stamp-reward-retry-dev-handoff.md) — EATS-005 dev handoff: AC-1..AC-7 pass, PR #267 (dev)
- [2026-12-07-stamp-reward-retry-impl](artifacts/2026-12-07-stamp-reward-retry-impl.md) — EATS-005 impl note: mig 108, issue routine, cron reconcile (dev)
- [2026-12-06-eats365-pos-stamps-r2-dev-handoff](artifacts/2026-12-06-eats365-pos-stamps-r2-dev-handoff.md) — EATS-004 r2 dev handoff: S1, S2, M1, M3-M6 fixed (dev)
- [2026-12-05-eats365-pos-stamps-dev-handoff](artifacts/2026-12-05-eats365-pos-stamps-dev-handoff.md) — EATS-004 dev handoff: POS stamps (dev)
- [2026-12-05-eats365-pos-stamps-impl](artifacts/2026-12-05-eats365-pos-stamps-impl.md) — EATS-004 impl note: mig 107, stamp/unstamp (dev)
- [2026-12-04-eats365-p2-pos-terms-r2-dev-handoff](artifacts/2026-12-04-eats365-p2-pos-terms-r2-dev-handoff.md) — EATS-003 r2 handoff: review S1, S2, minors 1/3/4 fixed (dev)
- [2026-12-04-eats365-p2-pos-terms-dev-handoff](artifacts/2026-12-04-eats365-p2-pos-terms-dev-handoff.md) — EATS-003 dev handoff: till terms on reward/coupon forms (dev)
- [2026-12-04-eats365-p2-pos-terms-impl](artifacts/2026-12-04-eats365-p2-pos-terms-impl.md) — EATS-003 implementation note: migration 106, forms, mint copy (dev)
- [2026-12-04-eats365-p2-connect-r2-dev-handoff](artifacts/2026-12-04-eats365-p2-connect-r2-dev-handoff.md) — EATS-002 r2: M1-M5 fixed (dev)
- [2026-12-04-eats365-p2-connect-impl](artifacts/2026-12-04-eats365-p2-connect-impl.md) — EATS-002 implementation note: routes, connection use cases, card (dev)
- [2026-12-04-eats365-p2-connect-dev-handoff](artifacts/2026-12-04-eats365-p2-connect-dev-handoff.md) — EATS-002 dev handoff: connect card, PR stacked on #259 (dev)
- [2026-12-04-eats365-p1-r11-dev-handoff](artifacts/2026-12-04-eats365-p1-r11-dev-handoff.md) — EATS-001 P1 r11: sale: keys (S1), masked invalid-body log (S2), N1, N2, threat notes (dev)
- [2026-12-03-eats365-p1-impl](artifacts/2026-12-03-eats365-p1-impl.md) — EATS-001 P1 implementation note: mig 104, routes, tunnel (dev)
- [2026-12-03-eats365-p1-r3-dev-handoff](artifacts/2026-12-03-eats365-p1-r3-dev-handoff.md) — EATS-001 P1 r3 dev handoff: second /code-review G1-G9 (dev)
- [2026-12-04-eats365-p1-r4-dev-handoff](artifacts/2026-12-04-eats365-p1-r4-dev-handoff.md) — EATS-001 P1 r4 dev handoff: third /code-review H1-H8 (dev)
- [2026-12-04-eats365-p1-r5-dev-handoff](artifacts/2026-12-04-eats365-p1-r5-dev-handoff.md) — EATS-001 P1 r5 dev handoff: fixed member plan, leaked SID off (dev)
- [2026-12-04-eats365-p1-r6-dev-handoff](artifacts/2026-12-04-eats365-p1-r6-dev-handoff.md) — EATS-001 P1 r6: member query 500 (joined_at), possible phones, invalid-body log (dev)
- [2026-12-04-eats365-p1-r7-dev-handoff](artifacts/2026-12-04-eats365-p1-r7-dev-handoff.md) — EATS-001 P1 r7: phone_number '+852 9xxxxxxx', empty identifier -> 1000 (dev)
- [2026-12-03-eats365-p1-r2-dev-handoff](artifacts/2026-12-03-eats365-p1-r2-dev-handoff.md) — EATS-001 P1 r2 dev handoff: /code-review F1-F9 (dev)
- [2026-12-03-eats365-p1-dev-handoff](artifacts/2026-12-03-eats365-p1-dev-handoff.md) — EATS-001 P1 dev handoff (dev)
- [2026-12-04-sec-reward-coupon-scope-r2-dev-handoff](artifacts/2026-12-04-sec-reward-coupon-scope-r2-dev-handoff.md) — SEC-006 r2 handoff: 4 more handlers scoped (dev)
- [2026-12-02-book-022-handoff](artifacts/2026-12-02-book-022-handoff.md) — BOOK-022 dev handoff: Day view + Table, migration 102, walk 4×18/18 (dev)
- [2026-12-02-book-022-day-view-table-impl](artifacts/2026-12-02-book-022-day-view-table-impl.md) — BOOK-022 impl notes: Table, clash, Day view (dev)
- [evidence/2026-12-02-book-022/walk-log](artifacts/evidence/2026-12-02-book-022/walk-log.md) — BOOK-022 local walk: zh/en at 1280/390, 300 blocks ~115 ms (dev)
- [2026-12-02-book-019-handoff](artifacts/2026-12-02-book-019-handoff.md) — BOOK-019 dev handoff: seated slot limit, migration 099, walk + parity (dev)
- [2026-12-02-book-016-link-existing-stripe-impl](artifacts/2026-12-02-book-016-link-existing-stripe-impl.md) — BOOK-016 impl, PR #250 (dev)
- [2026-12-02-book-016-handoff](artifacts/2026-12-02-book-016-handoff.md) — BOOK-016 handoff; real Stripe walk deferred by owner (dev)
- [2026-11-27-book-013-phone-optional-impl](artifacts/2026-11-27-book-013-phone-optional-impl.md) — BOOK-013 decision 9: phone optional for staff bookings (096) + N1, PR #236 (dev)
- [2026-11-27-book-013-phone-optional-handoff](artifacts/2026-11-27-book-013-phone-optional-handoff.md) — BOOK-013 decision 9 handoff: AC-1..AC-4 pass, PR #236 open (dev)
- [2026-11-27-book-013-phone-optional-r2-handoff](artifacts/2026-11-27-book-013-phone-optional-r2-handoff.md) — BOOK-013 AC-26: no manual member link without a phone, PR #236 (dev)

**BOOK-014 — booking deposits (2026-11-27)**
- [2026-11-27-book-014-w1-handoff](artifacts/2026-11-27-book-014-w1-handoff.md) — BOOK-014 W1 handoff: deposit core, mig 096, Stripe adapter, webhook, /p; PR #237; evidence in artifacts/evidence/2026-11-27-book-014-w1/ (dev)
- [2026-11-27-book-014-w2-handoff](artifacts/2026-11-27-book-014-w2-handoff.md) — BOOK-014 W2 handoff: Stripe onboarding routes, account events, deposit rule settings + UI; evidence in artifacts/evidence/2026-11-27-book-014-w2/ (dev)
- [2026-11-27-book-014-w4-handoff](artifacts/2026-11-27-book-014-w4-handoff.md) — BOOK-014 W4 handoff: staff deposit state, decline auto-refund, Refund/Keep/Retry, staff create with deposit + booking_deposit_request template, Copy link; W1 firstDeposit fix; evidence in artifacts/evidence/2026-11-27-book-014-w4/ (dev)
- [2026-11-27-book-014-w1-fix-handoff](artifacts/2026-11-27-book-014-w1-fix-handoff.md) — BOOK-014 W1-fix handoff: develop merged, mig renumbered 097, PR #237 review findings 1+2 (refund re-drive, per-attempt refund matching) + nits; evidence in artifacts/evidence/2026-11-27-book-014-w1-fix/ (dev)
- [2026-11-26-book-012-release-r2-handoff](artifacts/2026-11-26-book-012-release-r2-handoff.md) — BOOK-012 release resumed: #231, #232, deploy 84057118 (dev)
- [2026-11-26-book-012-migration-094-handoff](artifacts/2026-11-26-book-012-migration-094-handoff.md) — BOOK-012: migration 094 applied ahead of the code deploy (dev)
- ~~[2026-11-26-book-012-release-handoff](artifacts/2026-11-26-book-012-release-handoff.md)~~ — first attempt, blocked at the build → release-r2 (dev)
- [2026-11-26-build-font-001-handoff](artifacts/2026-11-26-build-font-001-handoff.md) — BUILD-FONT-001: build fix, Noto off next/font (dev)
**TPL-012 — template edit in place on Meta (2026-11-24)**
- [2026-11-26-book-012-classifier-default-on-handoff](artifacts/2026-11-26-book-012-classifier-default-on-handoff.md) — BOOK-012: classifier default on, migration 094 flip + rev bump (dev)
- [2026-11-26-book-012-r2-review-fixes-handoff](artifacts/2026-11-26-book-012-r2-review-fixes-handoff.md) — BOOK-012 r2: retry after fallback/error keeps routing; 094 rollback (dev)
- [2026-11-24-dev-tpl-012-handoff](artifacts/2026-11-24-dev-tpl-012-handoff.md) — TPL-012: edit via POST /<id>, never delete; refusals, probe, AC table (dev)
- [2026-11-24-dev-tpl-012-r2-handoff](artifacts/2026-11-24-dev-tpl-012-r2-handoff.md) — TPL-012 r2: PR #227 review fixes F1-F4 (no-op, disabled, post-Meta save, Graph code) (dev)

**BOOK-009 — booking hours, slot form, terms (2026-11-20)**
- [2026-11-20-book-009-w1-impl](artifacts/2026-11-20-book-009-w1-impl.md) — W1 booking-hours domain, shared slot check, settings API, terms acceptance (091) (dev)
- [2026-11-20-book-009-w1-handoff](artifacts/2026-11-20-book-009-w1-handoff.md) — W1 handoff: AI tool call sites left for W4, PAP terms field pending (dev)
- [2026-11-20-book-009-w23-impl](artifacts/2026-11-20-book-009-w23-impl.md) — W2/W3 settings hours blocks + preview, diner slot page (dev)
- [2026-11-20-book-009-w23-handoff](artifacts/2026-11-20-book-009-w23-handoff.md) — W2/W3 handoff: done, not DB-walked (I-009) (dev)
- [2026-11-20-book-009-w4-impl](artifacts/2026-11-20-book-009-w4-impl.md) — W4 PAP /availability, suggested_times, accept_terms; AI rules + terms (dev)
- [2026-11-20-book-009-w4-handoff](artifacts/2026-11-20-book-009-w4-handoff.md) — W4 handoff: done, entity type edit outside scope awaits ruling (dev)
- [2026-11-20-book-010-w1-impl](artifacts/2026-11-20-book-010-w1-impl.md) — W1 guest limits + stops: migration 092 atomic room check, every channel, capacity/stops APIs, over-limit confirm; API table for W2 (dev)
- [2026-11-20-book-010-w1-handoff](artifacts/2026-11-20-book-010-w1-handoff.md) — W1 handoff: done, not pushed, 092 not on DEV/prod (dev)
- [2026-11-21-book-010-w2-impl](artifacts/2026-11-21-book-010-w2-impl.md) — W2 UI: limits settings, capacity + stops, month badges, over-limit prompt, diner 已滿 (dev)
- [2026-11-21-book-010-w2-handoff](artifacts/2026-11-21-book-010-w2-handoff.md) — W2 handoff: done, not pushed, walked on local stack (dev)
- [2026-11-21-book-010-i-impl](artifacts/2026-11-21-book-010-i-impl.md) — I-010: BOOK-009 F1 merged, room rules follow schedule switch, meal-full display (dev)
- [2026-11-21-book-010-rl-handoff](artifacts/2026-11-21-book-010-rl-handoff.md) — BOOK-010-RL: GET /availability own per-IP limit 30/min, apart from POST 10/min; PR into develop (dev)
- [2026-11-21-book-010-f1-handoff](artifacts/2026-11-21-book-010-f1-handoff.md) — F1 review fixes (P2-1, P3-1..5, migration 093): done, PR #223 updated, not merged (dev)
- [2026-11-21-book-010-i-handoff](artifacts/2026-11-21-book-010-i-handoff.md) — I-010 handoff: done, PR #223 stacked on #222, not merged (dev)
- [2026-11-20-book-009-i-handoff](artifacts/2026-11-20-book-009-i-handoff.md) — I-009 handoff: W4 merged, suite green, walked locally, PR #222 (dev)
- [2026-11-20-book-009-f1-handoff](artifacts/2026-11-20-book-009-f1-handoff.md) — F1 review fixes P2-1/P2-2 + 4 P3: schedule switch, confirm re-check (dev)

**AGENT-005 — agent skills + 訂座規則 (2026-11-20)**
- [2026-11-20-rel-agent005-handoff](artifacts/2026-11-20-rel-agent005-handoff.md) — AGENT-005 release handoff: prod on d05e647, no migration, omc config unchanged (dev)

**BOOK-008 — member ↔ booking linking (2026-11-20)**
- [2026-11-20-rel-book008-handoff](artifacts/2026-11-20-rel-book008-handoff.md) — BOOK-008 release handoff: prod on d74942c, mig 088 applied, backfill re-run 0 rows (dev)

**BOOK-007 — no-show marking (2026-11-20)**
- [2026-11-20-rel-book007-handoff](artifacts/2026-11-20-rel-book007-handoff.md) — BOOK-007 release handoff: prod on ca44103, mig 087 applied (dev)

**BOOK-006 — change-request pairs decided as one item (2026-11-20)**
- [2026-11-20-book-006-change-request-pairs-impl](artifacts/2026-11-20-book-006-change-request-pairs-impl.md) — BOOK-006 impl: marker on the original, pair counted once (dev)
- [2026-11-20-book-006-handoff](artifacts/2026-11-20-book-006-handoff.md) — BOOK-006 dev handoff (dev)
- [2026-11-20-rel-book006-handoff](artifacts/2026-11-20-rel-book006-handoff.md) — BOOK-006 release handoff: prod on 8de9aea, checks pass (dev)

**AGENT-004 — classifier skip when the agent owns bookings (2026-11-20)**
- [2026-11-20-agent-004-handoff](artifacts/2026-11-20-agent-004-handoff.md) — AGENT-004 dev handoff (dev)
- [2026-11-20-rel-agent004-handoff](artifacts/2026-11-20-rel-agent004-handoff.md) — AGENT-004 release handoff: prod on e5ddd70, checks pass (dev)

**BOOK-004 — bookings Calendar + Table views (2026-11-19)**
- [2026-11-19-book-004-bookings-views-ux](artifacts/2026-11-19-book-004-bookings-views-ux.md) — BOOK-004 UX spec + POC plan; Pencil mocks in designs/ (main)
- [2026-11-19-book-004-bookings-views-impl](artifacts/2026-11-19-book-004-bookings-views-impl.md) — BOOK-004 impl: ranged bookings API, calendar + table views, en/zh walk (dev)
- ~~[2026-11-19-dev-book-004-handoff](artifacts/2026-11-19-dev-book-004-handoff.md)~~ → replaced by 2026-11-19-dev-book-004-r2-handoff
- ~~[2026-11-19-dev-book-004-r2-handoff](artifacts/2026-11-19-dev-book-004-r2-handoff.md)~~ → replaced by 2026-11-19-dev-book-004-r3-handoff
- ~~[2026-11-19-dev-book-004-r3-handoff](artifacts/2026-11-19-dev-book-004-r3-handoff.md)~~ → replaced by 2026-11-19-dev-book-004-r4-handoff
- [2026-11-19-dev-book-004-r4-handoff](artifacts/2026-11-19-dev-book-004-r4-handoff.md) — BOOK-004 r4: develop merge, AGENT-003 rows + cancelled in the views (dev)
- [2026-11-19-rel-book004-handoff](artifacts/2026-11-19-rel-book004-handoff.md) — BOOK-004 release handoff: prod on 79c2634, smoke pass (dev)

**CAMP-016 — audience quality + lapsed filters, Settings regroup (2026-11-19)**
- [2026-11-19-camp-016-plan](artifacts/2026-11-19-camp-016-plan.md) — CAMP-016 POC plan: tenant defaults, one resolver, settings regroup (main)
- [2026-11-19-settings-campaign-quality-ux](artifacts/2026-11-19-settings-campaign-quality-ux.md) — CAMP-016 UX spec: Settings groups, Campaigns group, form Audience (main)
- [2026-11-19-camp-016-impl](artifacts/2026-11-19-camp-016-impl.md) — CAMP-016 impl: mig 085, shared resolver, routes, regroup, form; walk evidence (dev)
- ~~[2026-11-19-dev-camp-016-handoff](artifacts/2026-11-19-dev-camp-016-handoff.md)~~ → replaced by 2026-11-19-dev-camp-016-r2-handoff
- ~~[2026-11-19-dev-camp-016-r2-handoff](artifacts/2026-11-19-dev-camp-016-r2-handoff.md)~~ → replaced by 2026-11-19-dev-camp-016-r3-handoff
- [2026-11-19-dev-camp-016-r3-handoff](artifacts/2026-11-19-dev-camp-016-r3-handoff.md) — CAMP-016 r3: 9 /code-review fixes (lapsed, keyset, quota seed, PATCH) (dev)

**BOOK-003 — booking through personal agents (2026-11-19)**
- [2026-11-19-book-003-agent-booking-impl](artifacts/2026-11-19-book-003-agent-booking-impl.md) — BOOK-003 impl: mig 084, agent API, WhatsApp code, settings; AC evidence (dev)
- [2026-11-19-book-003-dev-handoff](artifacts/2026-11-19-book-003-dev-handoff.md) — BOOK-003 dev handoff (dev)
- [2026-11-19-book-003-review-fixes](artifacts/2026-11-19-book-003-review-fixes.md) — BOOK-003 r2: PR #186 review fixes F1–F10, promote RPC in 084, unverified purge on the 5-min cron (dev)
- [2026-11-19-book-003-review-fixes-r3](artifacts/2026-11-19-book-003-review-fixes-r3.md) — BOOK-003 r3: /review G1–G3, per-IP-per-restaurant cap (5/30 min) + 500 safety cap, poppy.json refused without WhatsApp, acknowledge failure stays handled (dev)
- [2026-11-19-book-003-merge-develop-r4](artifacts/2026-11-19-book-003-merge-develop-r4.md) — BOOK-003 r4: develop (AGENT-001) merged into PR #186, confirm code still before the AI reply agent (R31), gates green (dev)
**AGENT-001 — release finish (2026-11-19)**
- [2026-11-19-book-003-release-handoff](artifacts/2026-11-19-book-003-release-handoff.md) — BOOK-003 release handoff: gate, backup, 084, smoke, wt-finish outputs (dev)
- [2026-11-19-rel-agent-book-handoff](artifacts/2026-11-19-rel-agent-book-handoff.md) — r2 handoff: temp branch deleted, omc shadow, docs PR, worktree cleanup (dev)

**CAMP-012/013 — #161/#162 guardrail defaults + recipient RPCs (2026-09-10)**
- [2026-09-10-camp-012-guardrail-defaults-backend](artifacts/2026-09-10-camp-012-guardrail-defaults-backend.md) — WI-1 #161: mig 078 seed trigger (senior-backend-dev)
- [2026-09-10-camp-013-recipient-rpc-backend](artifacts/2026-09-10-camp-013-recipient-rpc-backend.md) — WI-2: mig 079 two set-returning RPCs, chunk path deleted, scratch-validated (senior-backend-dev)
- [2026-09-10-camp-012-013-integration-note](artifacts/2026-09-10-camp-012-013-integration-note.md) — WI-3: PASS on all 4 criteria (senior-backend-dev)
- [2026-09-10-camp-012-013-review-fixes-backend](artifacts/2026-09-10-camp-012-013-review-fixes-backend.md) — #161/#162 review round: 7 findings fixed, DB test added (senior-backend-dev)
- [2026-09-10-camp-012-013-gstack-review-fixes-backend](artifacts/2026-09-10-camp-012-013-gstack-review-fixes-backend.md) — gstack round: F1 promo/winback paging, F2 admin fallback, F3 test:db, F4 partition assertions (senior-backend-dev)

**SEC-005 — next 16.2.1 → 16.3.4 upgrade (2026-09-10)**
- [2026-09-10-sec-005-next-upgrade](artifacts/2026-09-10-sec-005-next-upgrade.md) — version chosen, advisories closed, supply-chain verdict clean; BLOCKING: vitest webhook-hang regression on 16.3.x, not CI-001 (senior-backend-dev)

**INT-001 — Bidirectional member-creation API (2026-09-10)**
- [2026-09-10-int-001-wi0-backend](artifacts/2026-09-10-int-001-wi0-backend.md) — WI-0: pre-existing integration-route vuln fixes (T-C4/T-H1/T-M5/OQ-5), full suite green (senior-backend-dev)
- [2026-09-10-int-001-wi1-backend](artifacts/2026-09-10-int-001-wi1-backend.md) — WI-1: migrations 069–072 (scratch-DB validated), domain/seam layer (T-C1/T-C2/T-H6/T-H1) (senior-backend-dev)
- [2026-09-10-int-001-wi2-backend](artifacts/2026-09-10-int-001-wi2-backend.md) — WI-2: inbound auth v2 guard + Redis rate limiter, job-id construction, admin limits (T-H2/T-H3/T-H5/T-M7/T-M12/T-L3) (senior-backend-dev)
- [2026-09-10-int-001-wi5-backend](artifacts/2026-09-10-int-001-wi5-backend.md) — WI-5: SSRF guard + resolve-and-pin undici sender, shared URL validator (T-C3/T-L3/T-M6), undici pin, fake+real contract suite (senior-backend-dev)
- [2026-09-10-int-001-wi3-backend](artifacts/2026-09-10-int-001-wi3-backend.md) — WI-3: inbound POST/GET routes, queue+worker, member-create job, welcome decision, job repo (T-H3b/H4/H7/M1) (senior-backend-dev)
- [2026-09-10-int-001-wi6-backend](artifacts/2026-09-10-int-001-wi6-backend.md) — WI-6: outbound queue, delivery processor, breaker, dead-letter, retry/resume/test, relay+sweeper (T-H7/T-M4/T-M8/T-L4/T-M2) (senior-backend-dev)
- [2026-09-10-int-001-wi8-backend](artifacts/2026-09-10-int-001-wi8-backend.md) — WI-8: dashboard settings/secret/deliveries/retry/resume/test/activity APIs (T-M5/T-M6/T-M11) (senior-backend-dev)
- [2026-09-10-int-001-wi7-backend](artifacts/2026-09-10-int-001-wi7-backend.md) — WI-7: 3 legacy paths routed through the seam, boundary test (T-H6), member.updated verified, mig 071 bugfix (senior-backend-dev)
- [2026-09-10-int-001-wi4-backend](artifacts/2026-09-10-int-001-wi4-backend.md) — WI-4: welcome-send job — send-time re-checks reuse decideWelcome, idempotent mint (OD-15), hourly send cap (T-H8/T-M11) (senior-backend-dev)
- [2026-09-10-int-001-wi11-backend](artifacts/2026-09-10-int-001-wi11-backend.md) — WI-11: partner API doc + ops playbook + .env.example + load test + fake-rate-limiter fix; prod Node version unconfirmed (senior-backend-dev)
- [2026-09-10-int-001-wi9-frontend](artifacts/2026-09-10-int-001-wi9-frontend.md) — WI-9: dashboard Integrations list+detail, 4 settings cards, sidebar nav, 88 i18n keys ×2 locales, 173 tests (react-frontend-dev)
- [2026-09-10-int-001-wi13-backend](artifacts/2026-09-10-int-001-wi13-backend.md) — WI-13: origin_integration_id on member.updated (mig 073) + depth-counter rebuild sweep (senior-backend-dev)
- [2026-09-10-int-001-wi10-frontend](artifacts/2026-09-10-int-001-wi10-frontend.md) — WI-10: delivery log + activity log tabs, paused banner + resume, retry, test-event→delivery link, 134 tests (react-frontend-dev)
- [2026-09-10-int-001-wi14-backend](artifacts/2026-09-10-int-001-wi14-backend.md) — WI-14+addendum: analyzer fix round + grok G-1..G-5, mig 074-076; gate green, see hand-off for open items (senior-backend-dev)
- [2026-09-10-int-001-wi15-frontend](artifacts/2026-09-10-int-001-wi15-frontend.md) — WI-15: settings-fetch failure now shows error panel + Retry, not silent/misleading text (react-frontend-dev)
- [2026-09-10-int-001-wi16-backend](artifacts/2026-09-10-int-001-wi16-backend.md) — WI-16: grok I-4 ruling + rest of G-5 mutation routes; parallel w/ WI-14 addendum (senior-backend-dev)
- [2026-09-10-int-001-wi17-backend](artifacts/2026-09-10-int-001-wi17-backend.md) — WI-17: N-1 trusted-ip bucket, N-2 (no fix needed), N-8/N-9 phone-resolver DRY, #6 generic error msg; gate green (senior-backend-dev)
- [2026-09-10-int-001-wi18-backend](artifacts/2026-09-10-int-001-wi18-backend.md) — WI-18: CSV merge pre-check normalises phone before query (red-green); partner-doc throttle paragraph now matches guard code (senior-backend-dev)
- [2026-09-10-int-001-wi19-backend](artifacts/2026-09-10-int-001-wi19-backend.md) — WI-19 prod fix-forward: D1 settings row trigger (077), D2 last_response_excerpt + schema-contract gate, cold-Redis warm-up (senior-backend-dev)

**TPL-011 — VIDEO template header (2026-09-09)**
- [2026-09-09-ui-test-runner-handoff](artifacts/2026-09-09-ui-test-runner-handoff.md) — I-1 UI verification handoff, incident note (ui-test-runner)
- [2026-09-09-tpl-011-stream-b-frontend](artifacts/2026-09-09-tpl-011-stream-b-frontend.md) — Stream B: form video header, VideoUploader + helpers, i18n hint (react-frontend-dev)
- [2026-09-09-tpl-011-stream-a-backend](artifacts/2026-09-09-tpl-011-stream-a-backend.md) — Stream A: upload-policy, Kapso mime map, media-neutral wording; A-6 inconclusive (senior-backend-dev)

**TAG-001 / WONB-017 — #138 member tags + #139 import preview (2026-08-28)**
- [2026-08-28-tag-001-review-fix-r1-backend](artifacts/2026-08-28-tag-001-review-fix-r1-backend.md) — review round 1 backend: paginated member_tags read, inner-join tag filter, exact delete count, serialised lookups, batch tagIds asserted pre-write, UUID → 400, 066 drop-by-lookup; gateway probe + scratch replay (senior-backend-dev)
- [2026-08-28-tag-001-review-fix-r1-frontend](artifacts/2026-08-28-tag-001-review-fix-r1-frontend.md) — review round 1 frontend: CSV tag feedback, reachable bulk success line, too_many_new_tags copy, gated fetches, clipboard hygiene, 500-row cap (react-frontend-dev)
- [2026-08-28-tag-001-review-fix-r2-backend](artifacts/2026-08-28-tag-001-review-fix-r2-backend.md) — review round 2 (recovered /code-review finders): claim point query, ordered paging by rows received, PATCH tagIds validation + ownership pre-write, setCampaignTags hardening, single CrossTenantTagError (403), wire-shape checks, chunked batch upsert (senior-backend-dev)
- [2026-08-28-tag-001-b0-i18n-backend](artifacts/2026-08-28-tag-001-b0-i18n-backend.md) — B0: 40 i18n keys both locales + parity test (senior-backend-dev)
- [2026-08-28-tag-001-b1-csv-tags-backend](artifacts/2026-08-28-tag-001-b1-csv-tags-backend.md) — B1: CSV `tags` column parsed/normalised, wire + preview echo, 45 tests (senior-backend-dev)
- [2026-08-28-tag-001-b2-commit-tags-backend](artifacts/2026-08-28-tag-001-b2-commit-tags-backend.md) — B2: RPC 068 upsert_tags_by_name, per-row member_tags after consent fan-out, cap before write, best-effort tagging; scratch-DB proof (senior-backend-dev)
- [2026-08-28-tag-001-b3-bulk-tags-backend](artifacts/2026-08-28-tag-001-b3-bulk-tags-backend.md) — B3: POST /api/dashboard/members/bulk-tags, 26 tests (senior-backend-dev)
- [2026-08-28-tag-001-b4-recipient-count-backend](artifacts/2026-08-28-tag-001-b4-recipient-count-backend.md) — B4: RPC 067 count_active_members_by_tags + recipient-count route + send-path chunking/active filter; scratch-DB proof (senior-backend-dev)
- [2026-08-28-tag-001-b5-preview-lookups-backend](artifacts/2026-08-28-tag-001-b5-preview-lookups-backend.md) — B5: read-only preview member/consent lookups, zero-write asserted, 42 tests (senior-backend-dev)
- [2026-08-28-tag-001-f1-preview-step-frontend](artifacts/2026-08-28-tag-001-f1-preview-step-frontend.md) — F1: rejections panel, AM-4 merge-aware warnings, CSV tag summary, 39 tests (react-frontend-dev)
- [2026-08-28-tag-001-f2-commit-rejections-frontend](artifacts/2026-08-28-tag-001-f2-commit-rejections-frontend.md) — F2: grouped rejections + copy/CSV, tagging warning, 28 tests (react-frontend-dev)
- [2026-08-28-tag-001-f3-campaign-multitag-frontend](artifacts/2026-08-28-tag-001-f3-campaign-multitag-frontend.md) — F3: multi-tag OR picker + debounced live recipient count, 30 tests (react-frontend-dev)
- [2026-08-28-tag-001-f4-bulk-tag-frontend](artifacts/2026-08-28-tag-001-f4-bulk-tag-frontend.md) — F4: members-list selection + bulk tag bar, 40 tests (react-frontend-dev)
- [2026-08-28-tag-001-issues-138-139-orchestrator-handoff](artifacts/2026-08-28-tag-001-issues-138-139-orchestrator-handoff.md) — orchestrator checkpoint: PR #51 merged with develop (7c05d63), migrations 065/066 scratch-validated, decisions, next steps (claude)

**WONB-018 / WONB-019 — #148 CSV column-shift bug + #147 import template**
- [2026-08-28-wonb-018-tokenizer-backend](artifacts/2026-08-28-wonb-018-tokenizer-backend.md) — A1: RFC 4180 tokeniser + parseCsv rejection, 152 tests (senior-backend-dev)
- [2026-08-28-wonb-019-upload-step-frontend](artifacts/2026-08-28-wonb-019-upload-step-frontend.md) — B1+A2: template download, format help, parse-rejections panel, upload-step wiring, 22 tests (react-frontend-dev)
- [2026-08-28-wonb-018-019-gemini](reviews/2026-08-28-wonb-018-019-gemini.md) — Gemini CLI review: APPROVED, 0 findings (gemini-cli-reviewer)
- [2026-08-28-wonb-018-019-grok](reviews/2026-08-28-wonb-018-019-grok.md) — Grok CLI review: CONDITIONAL — 1 Important (unterminated quote on the header line → fixed, T-A2.15/16), 4 Minor (grok-cli-reviewer)
- [2026-08-28-wonb-018-019-code-review-finders](reviews/2026-08-28-wonb-018-019-code-review-finders.md) — /code-review fork stalled; 4 finders harvested by hand: 8 fixed, 1 deferred (#151 Big5), 1 kept-as-designed (short-row strictness) (claude)
- [2026-08-28-wonb-018-019-release-runbook](deploys/2026-08-28-wonb-018-019-release-runbook.md) — #148 + #147 to production: PR #149 → #152 → main 5f2369a, release 3680ffe, BUILD_ID eg46F8RozAOtTEZ_2yaLt, health 200, no migrations (claude)
- [2026-08-28-wonb-018-019-acceptance](tests/2026-08-28-wonb-018-019-acceptance.md) — QA verdict ACCEPTED-WITH-GAPS: 11/12 ACs pass, perf 355/306 ms vs 500/750 budget, G-5 residual → issue #150 (qa-engineer)
- [2026-08-28-wonb-018-019-ui-verification](tests/2026-08-28-wonb-018-019-ui-verification.md) — Browser walk on dev PASS: 7/7 checkpoints, desktop+mobile layout audit, 2 findings fixed (number grouping, touch target) (ui-test-runner)
- [ui-map/flows/wonb-018-019-csv-import-upload-step](ui-map/flows/wonb-018-019-csv-import-upload-step.md) — confirmed flow + 9 selectors for the import upload step (ui-test-runner)

**Issue #111 — member-detail cross-tenant IDOR**
- [2026-08-24-issue-111-b1-scoped-repository-backend](artifacts/2026-08-24-issue-111-b1-scoped-repository-backend.md) — B-1 scoped repo, 8/8 tests
- [2026-08-24-issue-111-b2-get-detail-route-backend](artifacts/2026-08-24-issue-111-b2-get-detail-route-backend.md) — B-2 GET detail route threads restaurantId, 16/16 tests (senior-backend-dev)
- [2026-08-24-issue-111-b3-delete-route-backend](artifacts/2026-08-24-issue-111-b3-delete-route-backend.md) — B-3 DELETE route fetch-then-compare removed, 8/8 tests (senior-backend-dev)
- [2026-08-24-issue-111-i1-integration-verification-backend](artifacts/2026-08-24-issue-111-i1-integration-verification-backend.md) — I-1: full suite 3593 passed, live cross-tenant probe 404/no-PII, browser walk, journal + kanban SEC-004 done (senior-backend-dev)

**WAQ-014 — gate error diagnosability (#117)**
- [2026-08-24-waq-014-gate-error-backend](artifacts/2026-08-24-waq-014-gate-error-backend.md) — trustReason now rendered into the blocked-send message; 2 files, 10/10 tests, full suite green (senior-backend-dev)

**TPL-009 — template status sync (#93)**
- [2026-07-28-tpl-009-template-status-sync-backend-t2](artifacts/2026-07-28-tpl-009-template-status-sync-backend-t2.md) — T2: webhook classification + template-status extractor (senior-backend-dev)
- [2026-07-28-tpl-009-template-status-sync-backend-t3](artifacts/2026-07-28-tpl-009-template-status-sync-backend-t3.md) — T3: WABA tenant-resolution rung, new resolve-tenant.test.ts (deviates from the plan's stated test filename — see artifact) (senior-backend-dev)
- [2026-07-28-tpl-009-template-status-sync-backend-t5](artifacts/2026-07-28-tpl-009-template-status-sync-backend-t5.md) — T5: webhook handler + route wiring (senior-backend-dev)
- [2026-07-28-tpl-009-template-status-sync-backend-t6](artifacts/2026-07-28-tpl-009-template-status-sync-backend-t6.md) — T6: Forge scheduling script + README docs (senior-backend-dev)

**REPLY-007 — per-tenant contact Flow**
- [2026-07-26-reply-007-config-storage-backend](artifacts/2026-07-26-reply-007-config-storage-backend.md) — Stream A: per-tenant labels + flow-id storage (senior-backend-dev)
- [2026-07-26-reply-007-flow-json-labels-backend](artifacts/2026-07-26-reply-007-flow-json-labels-backend.md) — Stream B1: Flow JSON v2 label bindings + contract test guard (senior-backend-dev)
- [2026-07-26-reply-007-deploy-machinery-backend](artifacts/2026-07-26-reply-007-deploy-machinery-backend.md) — Stream B2: flow-client + ensureContactFlowDeployed (senior-backend-dev)
- [2026-07-26-reply-007-deploy-script-rework-backend](artifacts/2026-07-26-reply-007-deploy-script-rework-backend.md) — Stream B3: deploy-contact-flow.ts reworked to per-tenant + --force (senior-backend-dev)
- [2026-07-26-reply-007-send-path-backend](artifacts/2026-07-26-reply-007-send-path-backend.md) — Stream C1: send path — per-tenant flow id + label injection (senior-backend-dev)
- [2026-07-26-reply-007-patch-route-deploy-hook-backend](artifacts/2026-07-26-reply-007-patch-route-deploy-hook-backend.md) — Stream D1: contact-config PATCH route deploy hook (senior-backend-dev)
- [2026-07-26-reply-007-admin-ui-frontend](artifacts/2026-07-26-reply-007-admin-ui-frontend.md) — Stream D2: admin UI — per-tenant form labels + deploy-failure warning (react-frontend-dev)
- [2026-07-26-reply-007-review-fixes-backend](artifacts/2026-07-26-reply-007-review-fixes-backend.md) — Code-review fix pass (M3, L7, L4, L1, M4) (senior-backend-dev)
- [2026-07-26-reply-007-high-findings-fix-backend](artifacts/2026-07-26-reply-007-high-findings-fix-backend.md) — Code-review fix pass (H3, H1, H2, M1, M2) (senior-backend-dev)
- [2026-07-26-reply-007-flow-name-collision-fix-backend](artifacts/2026-07-26-reply-007-flow-name-collision-fix-backend.md) — CodeRabbit Critical: WhatsApp Flow name collision (PR #72) (senior-backend-dev)
- [2026-07-26-reply-007-waba-resolution-dry-fix-backend](artifacts/2026-07-26-reply-007-waba-resolution-dry-fix-backend.md) — WABA resolution DRY fix, derive-first de-duplication (senior-backend-dev)

**REPLY-005 — contact-us mode**
- [2026-07-26-reply-005-contact-config-backend](artifacts/2026-07-26-reply-005-contact-config-backend.md) — Stream A: config foundation (senior-backend-dev)
- [2026-07-26-reply-005-flow-send-backend](artifacts/2026-07-26-reply-005-flow-send-backend.md) — Stream B1: sendInteractiveFlow wired through the messaging port (senior-backend-dev)
- [2026-07-26-reply-005-flow-deploy-backend](artifacts/2026-07-26-reply-005-flow-deploy-backend.md) — Stream B2: Flow JSON asset + deploy script (senior-backend-dev)
- [2026-07-26-reply-005-email-backend](artifacts/2026-07-26-reply-005-email-backend.md) — Stream C: email capability (senior-backend-dev)
- [2026-07-26-reply-005-webhook-parser-flow-backend](artifacts/2026-07-26-reply-005-webhook-parser-flow-backend.md) — Stream D1: webhook-parser nfm_reply carrier (senior-backend-dev)
- [2026-07-26-reply-005-webhook-dispatch-backend](artifacts/2026-07-26-reply-005-webhook-dispatch-backend.md) — Stream D2: contact-form submission handler + webhook dispatch (senior-backend-dev)
- [2026-07-26-reply-005-contact-mode-branch-backend](artifacts/2026-07-26-reply-005-contact-mode-branch-backend.md) — Stream D3: contact-handler mode branch + Flow id resolver (senior-backend-dev)
- [2026-07-26-reply-005-contact-config-route-backend](artifacts/2026-07-26-reply-005-contact-config-route-backend.md) — Stream E1: PATCH /api/dashboard/settings/contact-config (senior-backend-dev)
- [2026-07-26-reply-005-contact-admin-ui-frontend](artifacts/2026-07-26-reply-005-contact-admin-ui-frontend.md) — Stream E2: admin UI — contact mode picker + form settings (react-frontend-dev)
- [2026-07-26-reply-005-review-fixes-backend](artifacts/2026-07-26-reply-005-review-fixes-backend.md) — CONDITIONAL review fixes, backend (senior-backend-dev)
- [2026-07-26-reply-005-review-fixes-frontend](artifacts/2026-07-26-reply-005-review-fixes-frontend.md) — CONDITIONAL review fixes, frontend (M1, M2) (react-frontend-dev)
- [2026-07-26-reply-005-coderabbit-fixes-backend](artifacts/2026-07-26-reply-005-coderabbit-fixes-backend.md) — CodeRabbit review fixes, PR #70 (senior-backend-dev)
- [2026-07-26-reply-005-coderabbit-fixes-frontend](artifacts/2026-07-26-reply-005-coderabbit-fixes-frontend.md) — CodeRabbit UI findings #1, #2, PR #70 (react-frontend-dev)

**CAMP-009 — #136/#134 create auto-send + marketing-only broadcast**
- [2026-08-28-camp-009-release-runbook](deploys/2026-08-28-camp-009-release-runbook.md) — release d4d7839 / build K_BSezxKjjMOgGpOtU8Pp, worktree-build notes, bundle verification (claude)
- [2026-08-28-camp-009-create-autosend-and-marketing-only-broadcast](plans/2026-08-28-camp-009-create-autosend-and-marketing-only-broadcast.md) — plan: Streams A (#136) + B (#134), ACs, risk (claude)
- [2026-08-28-camp-009-stream-a-create-autosend-frontend](artifacts/2026-08-28-camp-009-stream-a-create-autosend-frontend.md) — Stream A: auto-execute deleted, submitCampaign pinned, label rename (react-frontend-dev)
- [2026-08-28-camp-009-stream-b-marketing-only-broadcast-backend](artifacts/2026-08-28-camp-009-stream-b-marketing-only-broadcast-backend.md) — Stream B: marketing-only send path, no mint/QR (senior-backend-dev)
- [2026-08-28-camp-009-stream-c-coupon-param-preflight-backend](artifacts/2026-08-28-camp-009-stream-c-coupon-param-preflight-backend.md) — Stream C: review I-1 — enforceCouponParams preflight, route + worker (senior-backend-dev)
- [2026-08-28-camp-009-round-2-code-review-fixes-backend](artifacts/2026-08-28-camp-009-round-2-code-review-fixes-backend.md) — Round 2: /code-review PR #140 — gate invariant widened (discount, COPY_CODE, inline, claim), prefetch skip, DRY tail (senior-backend-dev)

**CAMP-008 — #131/#132 outbound status + claim-mode button**
- [2026-08-27-camp-008-outbound-status-and-claim-button](plans/2026-08-27-camp-008-outbound-status-and-claim-button.md) — plan D1–D6 + advisor amendment A1–A9 (claude)
- [2026-08-27-camp-008-stream-a-webhooks-v2-backend](artifacts/2026-08-27-camp-008-stream-a-webhooks-v2-backend.md) — Stream A: Kapso v2 outbound status classification + real 131042 fixture (senior-backend-dev)
- [2026-08-27-camp-008-stream-bc-failure-reconcile-rerun-backend](artifacts/2026-08-27-camp-008-stream-bc-failure-reconcile-rerun-backend.md) — Streams B+C: tracking opt-out, retract RPC 064, finalize CAS, re-run ledger + coupon reuse (claude)
- Stream D (#132 QUICK_REPLY) ships on its own branch/PR #133 — artifact lives there

**Earlier**
- [2026-07-16-tpl-003-template-meta-submission-backend](artifacts/2026-07-16-tpl-003-template-meta-submission-backend.md) — TPL-003 template Meta submission (B1 + B4 + B5 + B6) (senior-backend-dev)
- [2026-06-10-stamp-collection-backend](artifacts/2026-06-10-stamp-collection-backend.md) — Stamp Collection Phase B: granting loop (senior-backend-dev)
- [2026-06-10-stamp-collection-phase-c-backend](artifacts/2026-06-10-stamp-collection-phase-c-backend.md) — Phase C: owner CRUD + cap policy + enrollment token (senior-backend-dev)
- [2026-06-10-stamp-collection-phase-d-backend](artifacts/2026-06-10-stamp-collection-phase-d-backend.md) — Phase D: Slice-2 backend (senior-backend-dev)
- [2026-06-10-dev-whatsapp-mocks-backend](artifacts/2026-06-10-dev-whatsapp-mocks-backend.md) — Dev-only WhatsApp mock utilities (senior-backend-dev)
- [2026-06-07-stamp-collection-pricing-gtm](artifacts/2026-06-07-stamp-collection-pricing-gtm.md) — Stamp Collection pricing & go-to-market (product-manager)
- [2026-06-07-hk-loyalty-competitive-analysis](artifacts/2026-06-07-hk-loyalty-competitive-analysis.md) — HK loyalty / stamp-card competitive analysis, market sizing & pricing (deep-research)

## Superseded

- [2026-08-23-issue-102-send-feedback-gemini-round2](reviews/2026-08-23-issue-102-send-feedback-gemini-round2.md) — superseded by the round-3 Gemini review
- [2026-08-23-issue-102-send-feedback-gemini](reviews/2026-08-23-issue-102-send-feedback-gemini.md) — superseded by the round-2 Gemini review
- [2026-07-17-tpl-004-image-header-upload-gemini](reviews/2026-07-17-tpl-004-image-header-upload-gemini.md) — superseded by the round-2 Gemini review
- [2026-07-17-tpl-004-image-header-upload-grok](reviews/2026-07-17-tpl-004-image-header-upload-grok.md) — superseded by the round-2 Grok review
- [2026-06-09-stamp-collection-implementation](plans/2026-06-09-stamp-collection-implementation.md) — superseded by the build-ready plan

## Archived
(none)
