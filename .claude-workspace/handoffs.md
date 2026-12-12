# Handoff Log

| date | agent | item | status | artifact | next | blocker |
|---|---|---|---|---|---|---|
| 2026-12-12 | dev | WAQ-019 r1 review fix: canonical phone key for import opt-out (PR #299) | done | artifacts/2026-12-12-dev-waq-019-handoff | main: re-review PR #299 r1; rule on AC-1 '+852.9111.0001' (invalid_phone, not opted out) | none |
| 2026-12-12 | dev | WAQ-019 unsubscribed POS loyalty + import opt-out guard | blocked | artifacts/2026-12-12-dev-waq-019-handoff | owner: 2 rulings (inbox utility gate; import guard key); then review + release with mig 117 | inbox staff-send gate ambiguous; import source is free text |
| 2026-12-12 | dev | INBOX-002 W3 merge + release + cleanup | done | deploys/2026-12-12-inbox-002-release | owner: two-staff live journey (Owner checklist); second staff login | none |
| 2026-12-11 | dev | INBOX-002 W2 r3 round-2 review fixes (PR #281) | done | artifacts/2026-12-11-dev-inbox-002-w2r3-handoff | main: re-review PR #281 r3, then W3 release | none |
| 2026-12-11 | dev | INBOX-002 W2 r2 code-review fixes + develop merge (PR #281) | done | artifacts/2026-12-11-dev-inbox-002-w2r2-handoff | main: re-review PR #281 W2 r2, then W3 release | none |
| 2026-12-11 | dev | INBOX-002 W2 assignment UI + live updates (PR #281) | done | artifacts/2026-12-11-dev-inbox-002-w2-handoff | main: review PR #281 W2, then W3 release | none |
| 2026-12-11 | dev | INBOX-002 W1 r2 code-review fixes (PR #281) | done | artifacts/2026-12-11-dev-inbox-002-w1r2-handoff | main: re-review PR #281, then W2 on the r2 API | none |
| 2026-12-11 | dev | INBOX-002 W1 assignment + live-signal backend | done | artifacts/2026-12-11-dev-inbox-002-w1-handoff | main: review PR #281, then W2 (UI) | none |
| 2026-12-11 | dev | WAQ-016-REL release to prod | done | deploys/2026-12-11-waq-016-release | owner: phone Q1-Q4; merge docs PR | none |
| 2026-12-10 | dev | INBOX-001 W3 r4 pilot release (+ WAQ-015) | done | artifacts/2026-12-10-dev-inbox-001-w3r4-handoff | owner: Owner checklist (S1-S6, phone 1-10, W1-W4); merge docs PR | none |
| 2026-12-10 | dev | INBOX-001 W3 r3 pilot release (+ WAQ-015) | blocked | artifacts/2026-12-10-dev-inbox-001-w3r3-handoff | main: free the heavy lock (gym-pa gradle PID 71745), then r4 | heavy lock held 3.5 h |
| 2026-12-10 | dev | INBOX-001 W2f merge develop (WAQ-015) + silent START during handover | done | artifacts/2026-12-10-dev-inbox-001-w2f-handoff | main: review, then W3 r3 | none |
| 2026-12-10 | dev | INBOX-001 W3 r2 pilot release | blocked | artifacts/2026-12-10-dev-inbox-001-w3r2-handoff | main: rule on WAQ-015 (#276) riding with INBOX-001 | develop holds WAQ-015 code |
| 2026-12-10 | dev | INBOX-001 W3 pilot release (PR #269, mig 109–114, key, inbox-prune job) | blocked | artifacts/2026-12-10-dev-inbox-001-w3-handoff | main: rule on release order vs the in-flight EATS-007 release | main holds unreleased EATS-007 (#273) |
| 2026-12-09 | dev | INBOX-001 W2b contact-us hands over when AI off; one handover ack (mig 111) | done | artifacts/2026-12-09-dev-inbox-001-w2b-handoff | main: review W2b commit on PR #269; decide contact_us banner label | none |
| 2026-12-09 | dev | INBOX-001 W2 inbox API + /dashboard/inbox (mig 110, routes, UI, handover race fix) | done | artifacts/2026-12-09-dev-inbox-001-w2-handoff | main: review PR #269 W2 commit (security + code review on auth/send paths), then owner walk | none |
| 2026-12-09 | dev | INBOX-001 W1 inbox backend (mig 109, ingest, handover gate, send mirror, prune cron) | done | artifacts/2026-12-09-dev-inbox-001-w1-handoff | main: review PR #269 (7fc8a240..head), then W2 on the same branch | none |
| 2026-12-10 | dev | EATS-007 release to prod (a1237a08, till names, TEST rows) | done | artifacts/2026-12-10-eats365-name-release-handoff | main: merge docs PR | none |
| 2026-12-09 | dev | EATS-001 release to prod (104–108, job 2246944, TEST journeys) | done | artifacts/2026-12-09-eats365-release-handoff | main: owner decisions | none |
| 2026-12-09 | dev | EATS-001 stack: merge develop (#263) into #259-#267 | done | artifacts/2026-12-08-eats365-stack-merge-develop-handoff | main: review e452acbf, then merge the stack bottom-up | none |
| 2026-12-07 | dev | EATS-005 r2 review C1, I1, M1, M3 | done | artifacts/2026-12-07-stamp-reward-retry-r2-dev-handoff | main: re-review f9dc16f4..head (PR #267) | none |
| 2026-12-07 | dev | EATS-005 stamp card reward retry (mig 108, cron reconcile) | done | artifacts/2026-12-07-stamp-reward-retry-dev-handoff | main: review PR #267 (4f8aecc0..head) | none |
| 2026-12-04 | dev | EATS-002 r2 review M1-M5 | done | artifacts/2026-12-04-eats365-p2-connect-r2-dev-handoff | main: re-review 79151dfb..head (PR #262) | none |
| 2026-12-04 | dev | EATS-001 P1 r11 review S1 S2 S3 N1 N2 | done | artifacts/2026-12-04-eats365-p1-r11-dev-handoff | main: re-review S1/S2 on 12ae5820..head | none |
| 2026-12-04 | dev | EATS-001 P1 r10 coupons carry stored POS offer/condition lists | done | artifacts/2026-12-04-eats365-p1-r10-dev-handoff | main: re-review 8f7e7c32..head; owner: --reset-coupons + test-center rerun | none |
| 2026-12-04 | dev | EATS-001 P1 r9 phone_number back to plain E.164 | done | artifacts/2026-12-04-eats365-p1-r9-dev-handoff | main: re-review 04e7fb61..head; owner: test-center rerun | none |
| 2026-12-04 | dev | EATS-001 P1 r8 optional request_token, 2001, coupon reset | done | artifacts/2026-12-04-eats365-p1-r8-dev-handoff | main: re-review 61a563ae..head; owner: --reset-coupons, test-center rerun | none |
| 2026-12-04 | dev | EATS-001 P1 r7 phone format + empty identifier | done | artifacts/2026-12-04-eats365-p1-r7-dev-handoff | main: re-review 8b9891e2..head; owner: test-center rerun | none |
| 2026-12-04 | dev | EATS-001 P1 r6 test-center fixes | done | artifacts/2026-12-04-eats365-p1-r6-dev-handoff | main: re-review 527fd43e..head; owner: restart dev app, test-center rerun | none |
| 2026-12-04 | dev | EATS-001 P1 r5 member plan + leaked SID | done | artifacts/2026-12-04-eats365-p1-r5-dev-handoff | main: re-review fbe4007e..head; owner: test-center rerun | none |
| 2026-12-04 | dev | EATS-001 P1 r4 third review fixes | done | artifacts/2026-12-04-eats365-p1-r4-dev-handoff | main: re-review b8b229ac..head | none |
| 2026-12-03 | dev | EATS-001 P1 r3 second review fixes | done | artifacts/2026-12-03-eats365-p1-r3-dev-handoff | main: re-review 98400fab..head | none |
| 2026-12-03 | dev | EATS-001 P1 r2 review fixes | done | artifacts/2026-12-03-eats365-p1-r2-dev-handoff | main: F1 104-to-PROD/DEV ruling, F9 accept-false; re-review f4c37b27..head | none |
| 2026-12-03 | dev | EATS-001 P1 Eats365 CRM core | done | artifacts/2026-12-03-eats365-p1-dev-handoff | main: /code-review mig 104 + coupon/points; owner: test center run | none |
| 2026-12-02 | dev | BOOK-022 Day view + Table | done | artifacts/2026-12-02-book-022-handoff | main: review PR; merge after #252; apply 102 after 099–101 | none |
| 2026-12-02 | dev | BOOK-019 seated slot limit | done | artifacts/2026-12-02-book-019-handoff | main: review PR; apply 099 after 098 before deploy | none |
| 2026-12-02 | dev | BOOK-016 Link existing Stripe | done | artifacts/2026-12-02-book-016-handoff | main: review PR #250; owner: OAuth setup + client id (real walk deferred) | none |
| 2026-11-29 | dev | BOOK-017 Refunded another way | done | artifacts/2026-11-29-book-017-handoff · artifacts/evidence/2026-11-29-book-017 | main: review the PR; apply 098 after 097 before deploy | none |
| 2026-11-27 | dev | BOOK-013 AC-26 manual link | done | artifacts/2026-11-27-book-013-phone-optional-r2-handoff · artifacts/evidence/2026-11-27-book-013-phone-optional-r2 | main: review PR #236 delta faa2314f..tip | none |
| 2026-11-27 | dev | BOOK-013 decision 9 | done | artifacts/2026-11-27-book-013-phone-optional-handoff · artifacts/evidence/2026-11-27-book-013-phone-optional | main: review PR #236; release 096 after 095 | none |
| 2026-11-26 | dev | BOOK-013 r3 | done | artifacts/2026-11-26-book-013-r3-handoff · artifacts/evidence/2026-11-26-book-013-r3 | main: re-review PR #235 (9c2e52ba..branch tip): decision 8 removal + AC-25 sort | none |
| 2026-11-26 | dev | BOOK-013 r2 | done | artifacts/2026-11-26-book-013-r2-handoff · artifacts/evidence/2026-11-26-book-013-r2 | main: re-review PR #235 (review fixes R1 R2 R3 R7 R8 R10); QR items wait on owner | none |
| 2026-11-26 | dev | BOOK-013 | done | artifacts/2026-11-26-book-013-handoff | main: review PR #235; release needs 095 first, template backfill is an owner step | none |
| 2026-11-26 | dev | BOOK-012 release (resume) | done | artifacts/2026-11-26-book-012-release-r2-handoff | main: merge records PR, sync main into develop | none |
| 2026-11-26 | dev | BOOK-012 migration 094 | done | artifacts/2026-11-26-book-012-migration-094-handoff | main: resume the code deploy after BUILD-FONT-001 | none |
| 2026-11-26 | dev | BUILD-FONT-001 | done | artifacts/2026-11-26-build-font-001-handoff | main: review PR, merge, then resume the BOOK-012 release | none |
| 2026-11-26 | dev | BOOK-012 r2 | done | artifacts/2026-11-26-book-012-r2-review-fixes-handoff | main: re-review PR #230, then release (094 first) | none |
| 2026-11-26 | dev | BOOK-012 | done | artifacts/2026-11-26-book-012-classifier-default-on-handoff | main: review PR #230, then release (094 first) | none |
| 2026-11-24 | dev | TPL-012 r2 | done | artifacts/2026-11-24-dev-tpl-012-r2-handoff · tests/evidence/2026-11-24-tpl-012-r2 | main: re-review PR #227 (afe1a41) | none |
| 2026-11-24 | dev | TPL-012 | done | artifacts/2026-11-24-dev-tpl-012-handoff · tests/evidence/2026-11-24-tpl-012 | main: review PR #227 (/code-review, campaign send path) | none |
| 2026-11-21 | dev | BOOK-010 F1 | done | artifacts/2026-11-21-book-010-f1-handoff · tests/evidence/2026-11-21-book-010-f1/red-run | main: re-review PR #223; 091 → 092 → 093 before deploy | none |
| 2026-11-21 | dev | BOOK-010 I-010 | done | artifacts/2026-11-21-book-010-i-handoff · artifacts/2026-11-21-book-010-i-impl | main: review PR #223; merge #222 first, then retarget #223 to develop; 092 after 091 before deploy | none |
| 2026-11-21 | dev | BOOK-010 W2 | done | artifacts/2026-11-21-book-010-w2-handoff · artifacts/2026-11-21-book-010-w2-impl | main: review W2, then I-010 | none |
| 2026-11-21 | dev | BOOK-010 W1 | done | artifacts/2026-11-20-book-010-w1-handoff · artifacts/2026-11-20-book-010-w1-impl | main: review ea989937..74398f92, then W2 UI | none |
| 2026-11-21 | dev | BOOK-009 F1 | done | artifacts/2026-11-20-book-009-f1-handoff · tests/evidence/2026-11-20-book-009-f1/red-run | main: re-review the 6 findings, then merge PR #222 | none |
| 2026-11-20 | dev | BOOK-009 I-009 | done | artifacts/2026-11-20-book-009-i-handoff · tests/evidence/2026-11-20-book-009-i/walk-log | main: review PR #222; then W5 BOOK-010 from its head | none |
| 2026-11-20 | dev | BOOK-009 W2+W3 | done | artifacts/2026-11-20-book-009-w23-impl · artifacts/2026-11-20-book-009-w23-handoff | main: W4, then I-009 DB walk + PR | none |
| 2026-11-20 | dev | BOOK-009 W4 | blocked | artifacts/2026-11-20-book-009-w4-impl · artifacts/2026-11-20-book-009-w4-handoff | main: rule on 42949788; I-009 merge | NewAgentBooking terms fields outside files_allowed (own commit) — main |
| 2026-11-20 | dev | BOOK-009 W1 | blocked | artifacts/2026-11-20-book-009-w1-impl · artifacts/2026-11-20-book-009-w1-handoff | main: rule on AI tool call sites (W4?); dispatch W2/W3 + W4 | AI tools still pass maxPartySize (outside files_allowed) — main |
| 2026-11-20 | dev | WONB-020 release | done | deploys/2026-11-20-wonb-020-release-runbook | owner: real imported-member JOIN scan on prod | — |
| 2026-11-20 | dev | AGENT-005 release | done | deploys/2026-11-20-agent-005-release-runbook · artifacts/2026-11-20-rel-agent005-handoff | main: merge records PR; owner fills omc 訂座規則 and live-checks an out-of-hours booking ask | — |
| 2026-11-20 | dev | BOOK-008 release | done | deploys/2026-11-20-book-008-release-runbook · artifacts/2026-11-20-rel-book008-handoff | main: merge records PR; owner live member-panel / relink check | — |
| 2026-11-20 | dev | BOOK-007 release | blocked | deploys/2026-11-20-book-007-release-runbook · artifacts/2026-11-20-rel-book007-handoff | main: rule on the Kapso warn line; merge records PR; owner live no-show check | AC-4 literal fail: pre-existing [Kapso] warn line — main |
| 2026-11-20 | dev | BOOK-006 release | done | deploys/2026-11-20-book-006-release-runbook · artifacts/2026-11-20-rel-book006-handoff | main: merge records PR; owner live omc check | — |
| 2026-11-20 | dev | AGENT-004 release | done | deploys/2026-11-20-agent-004-release-runbook · artifacts/2026-11-20-rel-agent004-handoff | owner live omc check | — |
