# 2026-12-12 — STOP still cost diners their POS loyalty, and an import could re-subscribe them (WAQ-019, #291, #292)

## Problem
Owner rule 2026-12-10 (WAQ-015): STOP opts a diner out of marketing only. The diner stays a member, and the STOP reply says "points and rewards aren't affected". Two paths broke that promise (member-lifecycle audit D1 and D3, `investigations/2026-12-12-member-lifecycle-tracking`):
- **D1, #291.** At the Eats365 till an unsubscribed member was "not found". `findActivePosMember` filtered `members.status = 'active'`, so `/member/query` returned 1000 and `transaction/close` credited no points. `eats365_redeem_coupon` (migration 105) returned `not_found` unless the member was `active`.
- **D3, #292.** The contact import wrote an `opted_in` marketing row for every accepted phone. Nothing checked whether that phone's latest marketing consent was `opted_out`. The DB guard `consent_partner_guard` (072) only covered `source = 'partner_api'`. Re-importing an old paper list could quietly re-subscribe a diner who replied STOP.

## Root cause
- D1: EATS-001 was specified (spec AC-4, review F7) before WAQ-015 changed what `unsubscribed` means. Both the app filter and the SQL function encoded "unsubscribed = not a member". The F7 DB test asserted that rule, so the suite defended it.
- D3: the import's preview and commit only knew about *active* consent (`opted_in`/`pending`). `opted_out` was treated as "no consent". The absorbing-opt-out invariant existed only for the partner API. Its trigger keyed on a source string, and the import has no fixed source: `source` is the free text the owner types in the wizard.

## Fix (branch `fix/waq-019-unsubscribed-pos-and-import-optout`)
- `findPosMember` (renamed from `findActivePosMember`) has no status filter. Migration 117 re-creates `eats365_redeem_coupon` from 105's body with only the member check changed. The F7 test is replaced by "unsubscribed → redeemed".
- Migration 117 adds `marketing_opted_out_phones(restaurant, phones[])`. It is `STABLE` and only `service_role` may call it. It returns the phones whose latest marketing row (`captured_at DESC`, the trigger's order) is `opted_out`, as one TEXT[]. The import preview (new "opted out" line) and the import commit both call it. The commit runs it before any write and skips those rows entirely: no member write, no consent row, no event. They are reported as `optedOutPhones`, not as rejections. A lookup error fails the import closed.
- `consent_partner_guard` now also covers `import_batch_id IS NOT NULL`. Only the import sets that column, and START/JOIN rows leave it NULL. A refusal (a STOP landing mid-batch) maps to `ConsentImportError('opted_out')` and is counted as opted out.
- Marketing audiences are unchanged and still exclude unsubscribed members (067/079/086, `execute-campaign`, `decide-welcome`).

## Prevention
- When a status's meaning changes (WAQ-015), grep every gate on that status, in `src/` and in the live SQL function bodies. Classify each gate as loyalty or marketing in the same change. Old tests that assert the old meaning must be rewritten, not kept green.
- An absorbing invariant belongs in the database, keyed on something the writer cannot vary (`import_batch_id`), not on free text.
- One SQL definition serves the check that runs before the write and the trigger that runs on the write, so the two cannot disagree. `marketing-opt-out.db.test.ts` pins both on real Postgres.
