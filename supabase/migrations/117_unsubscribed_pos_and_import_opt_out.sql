-- WAQ-019 (#291, #292). Owner rule 2026-12-10 (WAQ-015): STOP opts a diner out of MARKETING only;
-- members.status = 'unsubscribed' is still a member for loyalty, and the STOP reply promises
-- "points and rewards aren't affected".
--
-- 1. eats365_redeem_coupon (#291): the member check no longer requires status = 'active', so an
--    unsubscribed member can redeem at the till. Body is 105's, with only that check changed.
--    eats365_member_coupons and eats365_close_transaction never checked members.status.
-- 2. consent_partner_guard (#292): the opted_out-is-absorbing trigger (072) now also blocks the
--    contact import. Import rows are identified by import_batch_id IS NOT NULL: the import's
--    `source` is the free text the owner types in the wizard (import-contacts-batch-validation.ts),
--    so no source string identifies it. Only the import path sets import_batch_id
--    (import-contacts-batch-row.ts). The member's own START / JOIN re-opt-in writes
--    import_batch_id NULL and a non-partner source, so it stays unblocked.
-- 3. marketing_opted_out_phones (#292): the phones whose LATEST marketing consent row
--    (captured_at DESC, the same order as the trigger) is opted_out. The import preview and
--    commit both call it, so they apply the trigger's rule before writing. Returns one TEXT[]
--    (a scalar, so PostgREST's row cap never truncates it) and takes the phones in the POST body
--    (memory: principle_postgrest_in_filter_header_overflow).
--
-- Marketing audiences (067/079/086 m.status = 'active', decide-welcome.ts) are unchanged.

-- 1. Redeem: 105, minus the members.status = 'active' condition.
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
  -- WAQ-019: any member of this restaurant, active or unsubscribed (marketing opt-out only).
  IF v_coupon.id IS NULL OR NOT EXISTS (
       SELECT 1 FROM members WHERE id = p_member_id AND restaurant_id = p_restaurant_id) THEN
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

-- 2. Guard: 072, plus the contact import (import_batch_id IS NOT NULL).
CREATE OR REPLACE FUNCTION consent_partner_guard()
RETURNS TRIGGER AS $$
DECLARE
  latest_status TEXT;
BEGIN
  IF NEW.source <> 'partner_api' AND NEW.import_batch_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT status INTO latest_status
  FROM consent_records
  WHERE restaurant_id = NEW.restaurant_id
    AND phone_e164 = NEW.phone_e164
    AND category = NEW.category
  ORDER BY captured_at DESC
  LIMIT 1;

  IF latest_status = 'opted_out' THEN
    RAISE EXCEPTION 'consent_opted_out_absorbing'
      USING DETAIL = format(
        '%s insert blocked: latest %s consent for this identity is opted_out',
        CASE WHEN NEW.import_batch_id IS NOT NULL THEN 'contact import' ELSE 'partner_api' END,
        NEW.category
      );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 3. The import's opted-out lookup: the trigger's rule, for many phones at once.
CREATE OR REPLACE FUNCTION public.marketing_opted_out_phones(p_restaurant_id UUID, p_phones TEXT[])
RETURNS TEXT[] AS $$
  SELECT COALESCE(array_agg(latest.phone_e164 ORDER BY latest.phone_e164), ARRAY[]::TEXT[])
  FROM (
    SELECT DISTINCT ON (c.phone_e164) c.phone_e164, c.status
    FROM consent_records c
    WHERE c.restaurant_id = p_restaurant_id
      AND c.category = 'marketing'
      AND c.phone_e164 = ANY (p_phones)
    ORDER BY c.phone_e164, c.captured_at DESC
  ) latest
  WHERE latest.status = 'opted_out';
$$ LANGUAGE sql STABLE SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.marketing_opted_out_phones(UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketing_opted_out_phones(UUID, TEXT[]) TO service_role;
