-- EATS-003 (P2 slice 2): a reward carries the Eats365 till terms its minted coupons get.
-- Same three columns and the same three CHECKs as coupons (104 pos_discount_code, 105 lists).
-- mintAndDeliverReward copies them onto each coupon it mints; /member/query returns them from
-- the coupon. The shapes are validated in the app on write (CouponPosTermsWrite,
-- src/application/eats365-crm/pos-terms.ts); the database only keeps them arrays and refuses a
-- discount code together with an offer list.

ALTER TABLE rewards
  ADD COLUMN IF NOT EXISTS pos_discount_code TEXT,
  ADD COLUMN IF NOT EXISTS pos_offer_list JSONB,
  ADD COLUMN IF NOT EXISTS pos_condition_list JSONB;

ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_pos_offer_list_is_array;
ALTER TABLE rewards ADD CONSTRAINT rewards_pos_offer_list_is_array
  CHECK (pos_offer_list IS NULL OR jsonb_typeof(pos_offer_list) = 'array');
ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_pos_condition_list_is_array;
ALTER TABLE rewards ADD CONSTRAINT rewards_pos_condition_list_is_array
  CHECK (pos_condition_list IS NULL OR jsonb_typeof(pos_condition_list) = 'array');
ALTER TABLE rewards DROP CONSTRAINT IF EXISTS rewards_pos_offer_list_or_discount_code;
ALTER TABLE rewards ADD CONSTRAINT rewards_pos_offer_list_or_discount_code
  CHECK (pos_offer_list IS NULL OR NULLIF(btrim(pos_discount_code), '') IS NULL);
