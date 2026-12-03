-- EATS-001 P1: Eats365 Third-Party CRM endpoints (spec specs/2026-12-03-eats365-crm-p1,
-- threat threats/2026-12-03-eats365-crm-p1 R1 R3 R9 R10 R11).
--
-- The Eats365 POS calls us. The key's SHA-256 lives in pos_integrations.credentials.key_sha256
-- (jsonb, no column change); provider 'eats365' needs no schema change (provider is free text).
--
-- Three RPCs make the POS writes atomic; the app cannot express "consume only while still
-- unused" or "never reverse more than was earned" through PostgREST filters:
--   eats365_redeem_coupon      conditional consume + idempotent on (pos_integration_id, token)
--   eats365_rollback_coupon    conditional un-consume, once (rolled_back_at)
--   eats365_close_transaction  one sale row per order reference + its points, in one txn
--   eats365_reverse_points     void/refund capped at what the original earned, once per ref
-- Every lookup is scoped by restaurant and, for references, by pos_integration_id (R3).

-- 1. Coupon row IX: a POS-defined discount code.
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS pos_discount_code TEXT;

-- 2. Redemptions made by a POS integration (R10, R11).
ALTER TABLE coupon_redemptions
  ADD COLUMN IF NOT EXISTS pos_integration_id UUID REFERENCES pos_integrations(id),
  ADD COLUMN IF NOT EXISTS pos_request_token TEXT,
  ADD COLUMN IF NOT EXISTS rolled_back_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_coupon_redemptions_pos_token
  ON coupon_redemptions(pos_integration_id, pos_request_token)
  WHERE pos_request_token IS NOT NULL;

-- A rolled-back redemption gives the coupon back (spec AC-7), so the one-redemption-per-member
-- rule (004) must ignore rolled-back rows, or the member could never redeem it again.
-- No code uses this index as an ON CONFLICT target.
DROP INDEX IF EXISTS idx_coupon_redemptions_coupon_member;
CREATE UNIQUE INDEX idx_coupon_redemptions_coupon_member
  ON coupon_redemptions(coupon_id, member_id)
  WHERE rolled_back_at IS NULL;

-- 3. Void and refund rows point at the order they reverse (R9).
ALTER TABLE pos_transactions ADD COLUMN IF NOT EXISTS target_external_transaction_id TEXT;
ALTER TABLE pos_transactions DROP CONSTRAINT IF EXISTS pos_transactions_type_check;
ALTER TABLE pos_transactions ADD CONSTRAINT pos_transactions_type_check
  CHECK (type IN ('sale', 'refund', 'void'));
CREATE INDEX IF NOT EXISTS idx_pos_transactions_target
  ON pos_transactions(pos_integration_id, target_external_transaction_id)
  WHERE target_external_transaction_id IS NOT NULL;

-- 4. Redeem. Outcomes: redeemed | replay | not_found | inactive | expired | used | token_mismatch.
CREATE OR REPLACE FUNCTION public.eats365_redeem_coupon(
  p_integration_id UUID, p_restaurant_id UUID, p_member_id UUID, p_coupon_id UUID, p_request_token TEXT
) RETURNS JSONB AS $$
DECLARE
  v_coupon coupons%ROWTYPE;
  v_prior coupon_redemptions%ROWTYPE;
  v_id UUID;
BEGIN
  SELECT * INTO v_coupon FROM coupons
   WHERE id = p_coupon_id AND restaurant_id = p_restaurant_id AND member_id = p_member_id
   FOR UPDATE;
  -- Checked after the coupon lock, so a concurrent replay of the same token sees the first commit.
  SELECT * INTO v_prior FROM coupon_redemptions
   WHERE pos_integration_id = p_integration_id AND pos_request_token = p_request_token;
  IF FOUND THEN
    IF v_prior.coupon_id <> p_coupon_id OR v_prior.member_id <> p_member_id THEN
      RETURN jsonb_build_object('outcome', 'token_mismatch');
    END IF;
    RETURN jsonb_build_object('outcome', 'replay', 'reference_id', v_prior.id);
  END IF;
  IF v_coupon.id IS NULL THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
  IF NOT v_coupon.is_active THEN RETURN jsonb_build_object('outcome', 'inactive'); END IF;
  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at < now() THEN
    RETURN jsonb_build_object('outcome', 'expired');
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
  SELECT id INTO v_id FROM coupon_redemptions
   WHERE pos_integration_id = p_integration_id AND pos_request_token = p_request_token;
  IF v_id IS NOT NULL THEN RETURN jsonb_build_object('outcome', 'replay', 'reference_id', v_id); END IF;
  RETURN jsonb_build_object('outcome', 'used');
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- 5. Rollback. Outcomes: rolled_back | already_rolled_back | not_found.
CREATE OR REPLACE FUNCTION public.eats365_rollback_coupon(
  p_integration_id UUID, p_restaurant_id UUID, p_reference_id UUID
) RETURNS TEXT AS $$
DECLARE
  v_coupon_id UUID;
  v_campaign_id UUID;
BEGIN
  UPDATE coupon_redemptions SET rolled_back_at = now()
   WHERE id = p_reference_id AND pos_integration_id = p_integration_id
     AND restaurant_id = p_restaurant_id AND rolled_back_at IS NULL
  RETURNING coupon_id INTO v_coupon_id;
  IF v_coupon_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM coupon_redemptions
                WHERE id = p_reference_id AND pos_integration_id = p_integration_id
                  AND restaurant_id = p_restaurant_id) THEN
      RETURN 'already_rolled_back';
    END IF;
    RETURN 'not_found';
  END IF;
  UPDATE coupons SET
    current_uses = GREATEST(current_uses - 1, 0),
    status = CASE WHEN type <> 'shared' AND status = 'redeemed' THEN 'active' ELSE status END,
    redeemed_at = CASE WHEN type <> 'shared' THEN NULL ELSE redeemed_at END
  WHERE id = v_coupon_id
  RETURNING campaign_id INTO v_campaign_id;
  IF v_campaign_id IS NOT NULL THEN
    UPDATE campaigns SET redeemed_count = GREATEST(redeemed_count - 1, 0) WHERE id = v_campaign_id;
  END IF;
  RETURN 'rolled_back';
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- 6. Close. One sale row per (integration, order reference); points only with a member.
-- Outcomes: closed | duplicate.
CREATE OR REPLACE FUNCTION public.eats365_close_transaction(
  p_integration_id UUID, p_restaurant_id UUID, p_member_id UUID, p_reference_id TEXT,
  p_amount NUMERIC, p_points INTEGER, p_payload JSONB
) RETURNS JSONB AS $$
DECLARE
  v_points INTEGER := CASE WHEN p_member_id IS NULL THEN 0 ELSE GREATEST(p_points, 0) END;
  v_tx UUID;
  v_balance INTEGER;
BEGIN
  INSERT INTO pos_transactions (pos_integration_id, restaurant_id, member_id, external_transaction_id,
                                type, amount, currency, points_awarded, raw_payload)
  VALUES (p_integration_id, p_restaurant_id, p_member_id, p_reference_id,
          'sale', p_amount, 'HKD', v_points, COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (pos_integration_id, external_transaction_id) DO NOTHING
  RETURNING id INTO v_tx;
  IF v_tx IS NULL THEN RETURN jsonb_build_object('outcome', 'duplicate'); END IF;
  IF v_points > 0 THEN v_balance := public.adjust_member_points(p_member_id, v_points); END IF;
  RETURN jsonb_build_object('outcome', 'closed', 'transaction_id', v_tx, 'points', v_points, 'balance', v_balance);
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- 7. Void / refund. The original sale row is locked, so concurrent reversals serialize and
-- their total never exceeds what the sale earned (R9); the balance is clamped at 0 by
-- adjust_member_points. A void of an unknown order is not recorded (an order closed later
-- must still be voidable). Outcomes: reversed | duplicate | unknown_target.
CREATE OR REPLACE FUNCTION public.eats365_reverse_points(
  p_integration_id UUID, p_restaurant_id UUID, p_type TEXT, p_external_id TEXT,
  p_target_id TEXT, p_requested INTEGER, p_amount NUMERIC, p_payload JSONB
) RETURNS JSONB AS $$
DECLARE
  v_sale pos_transactions%ROWTYPE;
  v_reversed INTEGER := 0;
  v_points INTEGER := 0;
  v_tx UUID;
  v_balance INTEGER;
BEGIN
  IF p_type NOT IN ('void', 'refund') THEN RAISE EXCEPTION 'eats365_reverse_points: bad type %', p_type; END IF;
  SELECT * INTO v_sale FROM pos_transactions
   WHERE pos_integration_id = p_integration_id AND restaurant_id = p_restaurant_id
     AND external_transaction_id = p_target_id AND type = 'sale'
   FOR UPDATE;
  IF v_sale.id IS NULL AND p_type = 'void' THEN RETURN jsonb_build_object('outcome', 'unknown_target'); END IF;
  IF v_sale.id IS NOT NULL THEN
    SELECT COALESCE(SUM(-points_awarded), 0) INTO v_reversed FROM pos_transactions
     WHERE pos_integration_id = p_integration_id AND target_external_transaction_id = p_target_id;
    v_points := GREATEST(v_sale.points_awarded - v_reversed, 0);
    IF p_type = 'refund' THEN v_points := LEAST(GREATEST(p_requested, 0), v_points); END IF;
  END IF;
  INSERT INTO pos_transactions (pos_integration_id, restaurant_id, member_id, external_transaction_id,
                                target_external_transaction_id, type, amount, currency, points_awarded, raw_payload)
  VALUES (p_integration_id, p_restaurant_id, v_sale.member_id, p_external_id, p_target_id, p_type,
          COALESCE(p_amount, v_sale.amount, 0), 'HKD', -v_points, COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (pos_integration_id, external_transaction_id) DO NOTHING
  RETURNING id INTO v_tx;
  IF v_tx IS NULL THEN RETURN jsonb_build_object('outcome', 'duplicate'); END IF;
  IF v_sale.member_id IS NOT NULL AND v_points > 0 THEN
    v_balance := public.adjust_member_points(v_sale.member_id, -v_points);
  END IF;
  RETURN jsonb_build_object('outcome', 'reversed', 'transaction_id', v_tx, 'member_id', v_sale.member_id,
                            'points', v_points, 'balance', v_balance);
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.eats365_redeem_coupon(UUID, UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_redeem_coupon(UUID, UUID, UUID, UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_rollback_coupon(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_rollback_coupon(UUID, UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_close_transaction(UUID, UUID, UUID, TEXT, NUMERIC, INTEGER, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_close_transaction(UUID, UUID, UUID, TEXT, NUMERIC, INTEGER, JSONB) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_reverse_points(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_reverse_points(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, NUMERIC, JSONB) TO service_role;
