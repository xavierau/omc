---
id: artifacts/2026-12-04-eats365-p2-pos-terms-impl
type: impl
author: dev
created: 2026-12-04
status: active
item: EATS-003
stage: poc
branch: feature/eats365-p2-pos-terms-forms
refs: [specs/2026-12-04-eats365-pos-terms-forms, plans/2026-12-04-eats365-pos-terms-forms, tests/evidence/2026-12-04-eats365-p2-pos-terms, artifacts/2026-12-04-eats365-p2-pos-terms-dev-handoff]
---

# EATS-003 implementation note: Eats365 till terms on the reward and coupon forms

## What changed

- **Migration 106** (`supabase/migrations/106_reward_pos_terms.sql`): `rewards` gets `pos_discount_code`, `pos_offer_list`, `pos_condition_list` and the three CHECKs that 105 put on `coupons` (both lists are JSON arrays; code and offer list are not both set). Idempotent; applied to the local stack only.
- **One write schema.** The routes and use cases validate with the existing `CouponPosTermsWrite` from `src/application/eats365-crm/pos-terms.ts` (now `strictObject`) through the new `parsePosTermsInput`. Absent `posTerms` = no change; `null` = clear. Stored rows are read back with `readPosTerms` (quiet: an unreadable list reads as none).
- **Domain:** `PosTerms` and `NO_POS_TERMS` in `src/domain/eats365/pos-terms.ts`; optional `posTerms` on `Reward` and `Coupon`. The form model is pure and lives in `src/domain/eats365/pos-terms-form.ts`: the three choices, the item offers 3/4/5 and conditions 2/1, the parse/validate step, round-trip from stored terms, and the row tag.
- **Repositories:** `pos-terms-columns.ts` maps terms to and from columns. `createReward` and `createCoupon` write them. `updateRewardForRestaurant` and `updateCouponForRestaurant` filter by `id` and `restaurant_id`, and return `null` on 0 rows.
- **Routes:**
  - rewards POST/PUT and coupons POST and `coupons/[id]` PATCH take `posTerms` and return 400 with nothing written when it is invalid.
  - PUT and PATCH use the session's restaurant and return 404 when the row is not that restaurant's.
  - Reward GET uses the repository mapper; the route's duplicate mapper was removed.
- **Mint:** `mintAndDeliverReward` copies `reward.posTerms` to the coupon it mints, for both the points path and the stamp-card path.
- **UI:**
  - `PosTermsFields` adds a fieldset to the reward sheet and the coupon dialog. It is shown only when the restaurant has an Eats365 integration (`useHasEats365Integration`, built on the existing integrations client).
  - Errors show inline under the failing field (`role=alert`), and server messages surface in the form's error line.
  - `PosTermsTag` adds a tag to reward and coupon rows.
  - The coupon table gains an Edit row action. Before this change the coupon form's edit mode had no entry point.
- **i18n:** a `posTerms` namespace in en and zh-HK.

## Key decisions

- Product codes are entered in a textarea, separated by commas, spaces or new lines, and de-duplicated.
- Stored terms the form cannot show, such as whole-bill offers, offer 6, conditions 3/4 or several offers (the setup script writes these), open as "Keep the current till terms". Saving that choice sends no `posTerms`, so editing a certification coupon does not wipe its terms.
- The server accepts every type the existing schema accepts. Only the form is limited to offers 3/4/5 and conditions 1/2. The form requires 1-100 for % off; the schema allows anything above 0 up to 100.
## Not changed

WhatsApp messages, staff scan, campaign coupons and the reward's own discount fields.
