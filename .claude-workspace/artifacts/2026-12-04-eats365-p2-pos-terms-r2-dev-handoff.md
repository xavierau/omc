---
id: artifacts/2026-12-04-eats365-p2-pos-terms-r2-dev-handoff
type: handoff
contract: handoff-file-v1
author: dev
created: 2026-12-04
status: active
supersedes: null
superseded_by: null
related: [reviews/2026-12-04-eats365-p2-pos-terms-review, artifacts/2026-12-04-eats365-p2-pos-terms-dev-handoff, tests/evidence/2026-12-04-eats365-p2-pos-terms-r2, kanban:EATS-003]
item: EATS-003
stage: poc
state: done
brief: inline (EATS-003 r2, review fixes)
base: 93180dfb63a046d8614efdb5d1cfde3293cc392c
head: 3d939ed4 (fix); the docs commit that adds ac5-push.log follows it
branch: feature/eats365-p2-pos-terms-forms
pushed: true
gate: {result: "pass (no gate script: tsc + full suite, heavy lock)", at: 2026-12-04T08:47:14Z}
next: {owner: main, action: "verifier re-review of reviews/2026-12-04-eats365-p2-pos-terms-review on S1 and S2"}
blockers: []
refs: [reviews/2026-12-04-eats365-p2-pos-terms-review, tests/evidence/2026-12-04-eats365-p2-pos-terms-r2]
---
ac:
  AC-1: "pass: red-db.log 'S1 ... keeps expires_at byte-identical' expected '2026-12-31 15:59:59+00', received '2026-12-31 00:00:00+00' (the review's bug, reproduced through couponRequestBody + real PATCH); red-unit.log 3 S1 model cases red. green-db.log 54/54 incl. unchanged date -> byte-identical, changed date -> 2027-01-15T00:00Z. Live: ac3-walk.log, 3 UI edits from the row Edit action, expires_at still 2026-12-31 15:59:59+00"
  AC-2: "pass: red-unit.log / red-db.log red first; green: blank-after-trim, 65 chars, control char -> 400 and nothing written on reward POST/PUT and coupon POST/PATCH (3 rows added to both INVALID tables); 64 chars accepted; non-UUID id -> 404 on reward PUT and coupon PATCH (was 500)"
  AC-3: "pass: screenshots 01 (zh-HK) / 04 (en) / 07 (en, 390) edit dialog: type select disabled, code read-only, Generate hidden (DOM-checked); 02/05 coupon and 03/06 reward 'Saved' toast ('已儲存' / 'Saved', role=status). 390 audit 0 blocking (layout-coupon-edit-390.json)"
  AC-4: "pass: ac4-gate.log, heavy-locked tsc --noEmit exit 0; pnpm test exit 0, 831 files passed / 33 skipped (DB-gated), 9936 tests passed; r1 was 830 files / 9923, no test removed"
  AC-5: "pass: pushed feature/eats365-p2-pos-terms-forms, ls-remote == HEAD; PR #264 body gained an r2 section (ac5-push.log)"
decisions:
  - "S1: the first of the two approaches. An edit sends expiresAt only when the date field differs from the date it opened with (couponRequestBody in the new pure module coupon-form-model.ts); clearing the date sends null. Edit bodies no longer carry type/code."
  - "S1: a changed date still saves as 00:00 UTC of that day (existing create behaviour, unchanged)."
  - "S2: posDiscountCode = z.string().trim().min(1).max(64).regex(/^\\P{Cc}+$/u). api.yaml (docs.eats365pos.net/yaml/api.yaml, fetched 2026-12-04, /member/query discount_code line 9733) has type string and no maxLength, so no escalation. The setup script's codes (null, 'ref_id') pass; scripts/eats365-crm-setup-coupons.test.ts green."
  - "S2: a blank code is now refused (400) instead of stored as none, per the brief. The forms never send one: code mode already requires a code, other modes send null."
  - "Minor 1: no app-wide toast exists (bookings has its own). New SavedToast/useSavedToast (saved-toast.tsx) styled as the bookings toast, 6 s like it; key common.saved in en/zh-HK."
  - "Minor 3: isValidUUID from infrastructure/validation/validators before the query."
suite_changes:
  - "Two pre-existing assertions changed to the new S2 rule, none removed: pos-terms-input.test.ts 'a blank one is none' now lives in the refused table; pos-terms.test.ts 'a blank code counts as none' split into an accepted case and a 'blank code is refused' case."
failed:
  - "First toast screenshot missed the toast (taken after it had closed); re-taken by a script that clicks Save and waits for [data-testid=saved-toast]."
invariants:
  - "Owner app :3130 never stopped or called (1 listener before and after); own app :3197 stopped (0 listeners)"
  - "Walk data (1 restaurant, 1 auth user, 1 integration, 1 member, 1 coupon, 1 reward) deleted by id; 0 left (cleanup.log). Integration 5db591fd and member cf793669 untouched (read-only presence check)"
  - "DB tests run under resource-lock supabase-whatsapp-crm against local Supabase only; their rows deleted by their own restaurant ids"
unverified:
  - "Real Eats365 POS accepting a 64-character discount_code (the YAML states no limit)"
  - "Playwright @layout spec for these dialogs: none exists for rewards/coupons; evidence is the MCP walk + audit"
review_focus:
  - "coupon-form-model.ts couponRequestBody: edit-mode omission of expiresAt/type/code"
  - "pos-terms.ts discountCode: trim then min/max then the \\P{Cc} regex; refine now tests posDiscountCode === null"
scope_drift:
  - "AGENTS.md and supabase/.temp/cli-latest untouched and not staged"
  - "testid-registry.md not updated for data-testid saved-toast: outside files_allowed"
  - "Pre-existing lint errors (react-hooks/set-state-in-effect) in coupon-form-dialog.tsx:40 and rewards/page.tsx:126 also exist at base 93180dfb; not touched"
next_step: "verifier re-review on S1 and S2; main adds coupons/[id]/toggle to the fix/scope-reward-coupon-by-restaurant scope (review open question)."
