-- EATS-001 P1 r10 (owner decision 2026-12-04 "1a", plans/2026-12-03-eats365-roadmap): a coupon may
-- carry the Eats365 offer_list and condition_list the POS applies and checks at the till.
-- OhMyClient stores them and /member/query returns them as stored; it never evaluates them.
-- The shapes (coupon_list item of docs.eats365pos.net/yaml/api.yaml) are validated in the app on
-- write and on read (src/application/eats365-crm/pos-terms.ts); the database only keeps them arrays.
--
-- A stored, non-empty offer list makes a coupon one the till can apply, so the two places that
-- decide that (eats365_redeem_coupon's 'unsupported', eats365_member_coupons' filter) now accept it:
-- the free-item coupon (offer_type 5) has no discount of its own. Both bodies are 104's otherwise.

ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS pos_offer_list JSONB,
  ADD COLUMN IF NOT EXISTS pos_condition_list JSONB;

ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_pos_offer_list_is_array;
ALTER TABLE coupons ADD CONSTRAINT coupons_pos_offer_list_is_array
  CHECK (pos_offer_list IS NULL OR jsonb_typeof(pos_offer_list) = 'array');
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_pos_condition_list_is_array;
ALTER TABLE coupons ADD CONSTRAINT coupons_pos_condition_list_is_array
  CHECK (pos_condition_list IS NULL OR jsonb_typeof(pos_condition_list) = 'array');
-- r11 (review N2): a stored offer list or a POS discount code, not both, so the till is never handed
-- two discounts. The app's write path refuses it too (CouponPosTermsWrite).
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_pos_offer_list_or_discount_code;
ALTER TABLE coupons ADD CONSTRAINT coupons_pos_offer_list_or_discount_code
  CHECK (pos_offer_list IS NULL OR NULLIF(btrim(pos_discount_code), '') IS NULL);

-- Redeem: 104 section 4, plus a stored POS offer list counts as an offer.
CREATE OR REPLACE FUNCTION public.eats365_redeem_coupon(
  p_integration_id UUID, p_restaurant_id UUID, p_member_id UUID, p_coupon_id UUID, p_request_token TEXT
) RETURNS JSONB AS $$
DECLARE
  v_coupon coupons%ROWTYPE;
  v_prior JSONB;
  v_id UUID;
BEGIN
  SELECT * INTO v_coupon FROM coupons
   WHERE id = p_coupon_id AND restaurant_id = p_restaurant_id AND member_id = p_member_id
   FOR UPDATE;
  -- Checked after the coupon lock, so a concurrent replay of the same token sees the first commit.
  v_prior := public.eats365_token_outcome(p_integration_id, p_request_token, p_coupon_id, p_member_id);
  IF v_prior IS NOT NULL THEN RETURN v_prior; END IF;
  IF v_coupon.id IS NULL OR NOT EXISTS (
       SELECT 1 FROM members WHERE id = p_member_id AND restaurant_id = p_restaurant_id AND status = 'active') THEN
    RETURN jsonb_build_object('outcome', 'not_found');
  END IF;
  IF NOT v_coupon.is_active THEN RETURN jsonb_build_object('outcome', 'inactive'); END IF;
  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at < now() THEN
    RETURN jsonb_build_object('outcome', 'expired');
  END IF;
  IF NULLIF(btrim(v_coupon.pos_discount_code), '') IS NULL
     AND COALESCE(jsonb_array_length(v_coupon.pos_offer_list), 0) = 0
     AND NOT COALESCE(v_coupon.discount_type IN ('percentage', 'fixed_amount') AND v_coupon.discount_value > 0, false) THEN
    RETURN jsonb_build_object('outcome', 'unsupported');
  END IF;
  IF (v_coupon.max_uses IS NOT NULL AND v_coupon.current_uses >= v_coupon.max_uses)
     OR (v_coupon.type <> 'shared' AND v_coupon.status <> 'active')
     OR EXISTS (SELECT 1 FROM coupon_redemptions
                 WHERE coupon_id = v_coupon.id AND member_id = p_member_id AND rolled_back_at IS NULL) THEN
    RETURN jsonb_build_object('outcome', 'used');
  END IF;

  -- Same writes as a staff scan (merchant-redeem-coupon.ts); the redeem event is emitted by the app.
  UPDATE coupons SET
    current_uses = current_uses + 1,
    status = CASE WHEN type <> 'shared' THEN 'redeemed' ELSE status END,
    redeemed_at = CASE WHEN type <> 'shared' THEN now() ELSE redeemed_at END
  WHERE id = v_coupon.id;
  INSERT INTO coupon_redemptions (coupon_id, member_id, restaurant_id, pos_integration_id, pos_request_token)
  VALUES (v_coupon.id, p_member_id, p_restaurant_id, p_integration_id, p_request_token)
  RETURNING id INTO v_id;
  IF v_coupon.campaign_id IS NOT NULL THEN
    UPDATE campaigns SET redeemed_count = redeemed_count + 1 WHERE id = v_coupon.campaign_id;
  END IF;
  RETURN jsonb_build_object('outcome', 'redeemed', 'reference_id', v_id,
                            'coupon_code', v_coupon.code, 'coupon_type', v_coupon.type);
EXCEPTION WHEN unique_violation THEN
  -- A concurrent call committed this token (or this coupon for this member) first; this block's
  -- writes are already undone. Judge the token exactly as the main path does (review G2).
  RETURN COALESCE(public.eats365_token_outcome(p_integration_id, p_request_token, p_coupon_id, p_member_id),
                  jsonb_build_object('outcome', 'used'));
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- The coupons /member/query lists: 104 section 5a, the same rule.
CREATE OR REPLACE FUNCTION public.eats365_member_coupons(
  p_restaurant_id UUID, p_member_id UUID, p_limit INTEGER
) RETURNS SETOF coupons AS $$
  SELECT c.* FROM coupons c
   WHERE c.restaurant_id = p_restaurant_id AND c.member_id = p_member_id
     AND c.is_active
     AND (c.type = 'shared' OR c.status = 'active')
     AND (c.expires_at IS NULL OR c.expires_at >= now())
     AND (c.max_uses IS NULL OR c.current_uses < c.max_uses)
     AND (NULLIF(btrim(c.pos_discount_code), '') IS NOT NULL
          OR COALESCE(jsonb_array_length(c.pos_offer_list), 0) > 0
          OR COALESCE(c.discount_type IN ('percentage', 'fixed_amount') AND c.discount_value > 0, false))
     AND NOT EXISTS (SELECT 1 FROM coupon_redemptions r
                      WHERE r.coupon_id = c.id AND r.member_id = p_member_id AND r.rolled_back_at IS NULL)
   ORDER BY c.expires_at ASC NULLS LAST, c.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 0), 0), 200);
$$ LANGUAGE sql STABLE SET search_path = public, pg_temp;
