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
--   eats365_member_coupons     the redeemable coupons /member/query lists, filtered before the limit
--   eats365_close_transaction  one sale row per order reference + its points, in one txn,
--                              applying any void/refund that arrived before it
--   eats365_reverse_points     void/refund capped at what the original earned, once per ref
-- Points are floor(amount / p_points_per_dollar); the app passes POINTS_PER_DOLLAR.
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

-- 3. Void and refund rows point at the order they reverse (R9), by its sale key 'sale:<reference>'.
ALTER TABLE pos_transactions ADD COLUMN IF NOT EXISTS target_external_transaction_id TEXT;
ALTER TABLE pos_transactions DROP CONSTRAINT IF EXISTS pos_transactions_type_check;
ALTER TABLE pos_transactions ADD CONSTRAINT pos_transactions_type_check
  CHECK (type IN ('sale', 'refund', 'void'));
CREATE INDEX IF NOT EXISTS idx_pos_transactions_target
  ON pos_transactions(pos_integration_id, target_external_transaction_id)
  WHERE target_external_transaction_id IS NOT NULL;
-- A void or refund whose order has not closed yet waits here, 0 points, until that close (review F5).
ALTER TABLE pos_transactions ADD COLUMN IF NOT EXISTS pending_reversal BOOLEAN NOT NULL DEFAULT false;

-- 4a. What a request_token already used by this integration means for a redeem of (coupon, member):
-- NULL when the token is unused. The same rule for the main path and the unique_violation path
-- (review G2), so a concurrent call sharing a token never gets another coupon's reference.
CREATE OR REPLACE FUNCTION public.eats365_token_outcome(
  p_integration_id UUID, p_request_token TEXT, p_coupon_id UUID, p_member_id UUID
) RETURNS JSONB AS $$
DECLARE
  v_prior coupon_redemptions%ROWTYPE;
BEGIN
  SELECT * INTO v_prior FROM coupon_redemptions
   WHERE pos_integration_id = p_integration_id AND pos_request_token = p_request_token;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_prior.coupon_id <> p_coupon_id OR v_prior.member_id <> p_member_id THEN
    RETURN jsonb_build_object('outcome', 'token_mismatch');
  END IF;
  -- A rolled-back redemption is never replayed as a success: the till would apply a discount
  -- the member no longer holds (review F3). Answer 'used' (2001) and write nothing.
  IF v_prior.rolled_back_at IS NOT NULL THEN RETURN jsonb_build_object('outcome', 'used'); END IF;
  RETURN jsonb_build_object('outcome', 'replay', 'reference_id', v_prior.id);
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public, pg_temp;

-- 4. Redeem. Outcomes: redeemed | replay | not_found | inactive | expired | unsupported | used | token_mismatch.
-- Only an active member's coupon (spec AC-4, review F7) that the till can apply (spec AC-3, review F4:
-- a POS discount code, or a positive percentage / fixed-amount discount; src/domain/eats365/coupon-offer.ts).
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

-- 5. Rollback. Outcomes: rolled_back | already_rolled_back | not_found.
-- p_member_id NULL = the POS sent no member; otherwise it must be the redemption's member, else
-- not_found (2000), nothing written (review H6).
CREATE OR REPLACE FUNCTION public.eats365_rollback_coupon(
  p_integration_id UUID, p_restaurant_id UUID, p_reference_id UUID, p_member_id UUID
) RETURNS TEXT AS $$
DECLARE
  v_coupon_id UUID;
  v_campaign_id UUID;
BEGIN
  UPDATE coupon_redemptions SET rolled_back_at = now()
   WHERE id = p_reference_id AND pos_integration_id = p_integration_id
     AND restaurant_id = p_restaurant_id AND rolled_back_at IS NULL
     AND (p_member_id IS NULL OR member_id = p_member_id)
  RETURNING coupon_id INTO v_coupon_id;
  IF v_coupon_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM coupon_redemptions
                WHERE id = p_reference_id AND pos_integration_id = p_integration_id
                  AND restaurant_id = p_restaurant_id AND (p_member_id IS NULL OR member_id = p_member_id)) THEN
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

-- 5a. The coupons /member/query lists (spec AC-3, review G3): the member's coupons the till could
-- redeem right now, filtered BEFORE the limit so expired or used ones never crowd out a valid one.
-- Same rules as eats365_redeem_coupon's refusals (and isCouponRedeemable + hasEats365Offer in TS).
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
          OR COALESCE(c.discount_type IN ('percentage', 'fixed_amount') AND c.discount_value > 0, false))
     AND NOT EXISTS (SELECT 1 FROM coupon_redemptions r
                      WHERE r.coupon_id = c.id AND r.member_id = p_member_id AND r.rolled_back_at IS NULL)
   ORDER BY c.expires_at ASC NULLS LAST, c.id
   LIMIT LEAST(GREATEST(COALESCE(p_limit, 0), 0), 200);
$$ LANGUAGE sql STABLE SET search_path = public, pg_temp;

-- 6. Shared pieces of close and void/refund.
-- One order reference of one integration is handled by one transaction at a time, so a void
-- racing its own close is either applied by the close or finds the sale (review F5).
CREATE OR REPLACE FUNCTION public.eats365_lock_order(p_integration_id UUID, p_reference_id TEXT)
RETURNS VOID AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(p_integration_id::text || '|' || p_reference_id, 104));
$$ LANGUAGE sql SET search_path = public, pg_temp;

-- Points a reversal takes back (R9). p_reversed = points already taken back from this order;
-- p_refunded = every refund amount against it so far, this one included. A void takes the rest;
-- a refund takes floor(p_refunded / p_points_per_dollar) less what is already back (review F8),
-- so ten $9.99 refunds of a $100 sale take 9. Never more than the order earned.
CREATE OR REPLACE FUNCTION public.eats365_reversal_points(
  p_award INTEGER, p_reversed INTEGER, p_type TEXT, p_refunded NUMERIC, p_points_per_dollar NUMERIC
) RETURNS INTEGER AS $$
  SELECT CASE WHEN p_type = 'void' THEN GREATEST(p_award - p_reversed, 0)
              ELSE LEAST(GREATEST(floor(p_refunded / p_points_per_dollar)::INTEGER - p_reversed, 0),
                         GREATEST(p_award - p_reversed, 0)) END;
$$ LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp;

-- Applies the voids/refunds that arrived before this order's close (oldest first, same cap) to the
-- new sale row; returns the points they take back. Runs inside eats365_close_transaction's lock.
-- A pending void was stored with amount 0 (its own call carries none); it takes the sale's p_amount
-- here, as a void that finds its sale does (review G8).
CREATE OR REPLACE FUNCTION public.eats365_apply_pending_reversals(
  p_integration_id UUID, p_reference_id TEXT, p_member_id UUID, p_award INTEGER, p_points_per_dollar NUMERIC,
  p_amount NUMERIC
) RETURNS INTEGER AS $$
DECLARE
  r RECORD;
  v_reversed INTEGER := 0;
  v_refunded NUMERIC := 0;
  v_points INTEGER;
BEGIN
  FOR r IN SELECT id, type, amount FROM pos_transactions
            WHERE pos_integration_id = p_integration_id AND target_external_transaction_id = p_reference_id
              AND pending_reversal
            ORDER BY processed_at, id
            FOR UPDATE LOOP
    IF r.type = 'refund' THEN v_refunded := v_refunded + r.amount; END IF;
    v_points := public.eats365_reversal_points(p_award, v_reversed, r.type, v_refunded, p_points_per_dollar);
    UPDATE pos_transactions SET pending_reversal = false, member_id = p_member_id, points_awarded = -v_points,
                                amount = CASE WHEN r.type = 'void' THEN COALESCE(p_amount, amount) ELSE amount END
     WHERE id = r.id;
    v_reversed := v_reversed + v_points;
  END LOOP;
  RETURN v_reversed;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- 7. Close. One sale row per (integration, order reference); points only with a member.
-- p_reference_id is the sale's key, 'sale:<reference>', so it can never equal a void/refund key
-- (review S1, r11); anything else is refused.
-- Outcomes: closed (points = earned, reversed_points = taken back by earlier voids/refunds) | duplicate.
CREATE OR REPLACE FUNCTION public.eats365_close_transaction(
  p_integration_id UUID, p_restaurant_id UUID, p_member_id UUID, p_reference_id TEXT,
  p_amount NUMERIC, p_points_per_dollar NUMERIC, p_payload JSONB
) RETURNS JSONB AS $$
DECLARE
  v_points INTEGER;
  v_reversed INTEGER;
  v_tx UUID;
  v_balance INTEGER;
BEGIN
  IF p_reference_id IS NULL OR left(p_reference_id, 5) <> 'sale:' OR length(p_reference_id) = 5 THEN
    RAISE EXCEPTION 'eats365_close_transaction: key must be sale:<reference>';
  END IF;
  IF p_points_per_dollar IS NULL OR p_points_per_dollar <= 0 THEN
    RAISE EXCEPTION 'eats365_close_transaction: bad points_per_dollar %', p_points_per_dollar;
  END IF;
  v_points := CASE WHEN p_member_id IS NULL OR p_amount IS NULL OR p_amount <= 0 THEN 0
                   ELSE floor(p_amount / p_points_per_dollar)::INTEGER END;
  PERFORM public.eats365_lock_order(p_integration_id, p_reference_id);
  INSERT INTO pos_transactions (pos_integration_id, restaurant_id, member_id, external_transaction_id,
                                type, amount, currency, points_awarded, raw_payload)
  VALUES (p_integration_id, p_restaurant_id, p_member_id, p_reference_id,
          'sale', p_amount, 'HKD', v_points, COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (pos_integration_id, external_transaction_id) DO NOTHING
  RETURNING id INTO v_tx;
  IF v_tx IS NULL THEN RETURN jsonb_build_object('outcome', 'duplicate'); END IF;
  v_reversed := public.eats365_apply_pending_reversals(p_integration_id, p_reference_id, p_member_id, v_points,
                                                       p_points_per_dollar, p_amount);
  IF v_points - v_reversed > 0 THEN
    v_balance := public.adjust_member_points(p_member_id, v_points - v_reversed);
  ELSIF p_member_id IS NOT NULL THEN
    SELECT points_balance INTO v_balance FROM members WHERE id = p_member_id;
  END IF;
  RETURN jsonb_build_object('outcome', 'closed', 'transaction_id', v_tx, 'points', v_points,
                            'reversed_points', v_reversed, 'balance', v_balance);
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_temp;

-- 8. Void / refund. The order lock and the locked sale row serialize reversals, so their total never
-- exceeds what the sale earned (R9); the balance is clamped at 0 by adjust_member_points. One whose
-- order has not closed is kept as a pending reversal and applied by that close (review F5).
-- p_external_id is this reversal's own key, '<type>:<reference>' ('void:o-1', 'refund:r-1'), and
-- p_target_id the sale's key, 'sale:<reference>', so the two kinds can never collide (review H2, S1);
-- anything else is refused.
-- A refund amount counts by its absolute value: the spec gives final_price no sign rule (review H3).
-- Outcomes: reversed | pending | duplicate.
CREATE OR REPLACE FUNCTION public.eats365_reverse_points(
  p_integration_id UUID, p_restaurant_id UUID, p_type TEXT, p_external_id TEXT,
  p_target_id TEXT, p_amount NUMERIC, p_points_per_dollar NUMERIC, p_payload JSONB
) RETURNS JSONB AS $$
DECLARE
  v_sale pos_transactions%ROWTYPE;
  v_reversed INTEGER := 0;
  v_refunded NUMERIC := 0;
  v_points INTEGER := 0;
  v_tx UUID;
  v_balance INTEGER;
  v_amount NUMERIC := CASE WHEN p_type = 'refund' THEN abs(p_amount) ELSE p_amount END;
BEGIN
  IF p_type NOT IN ('void', 'refund') THEN RAISE EXCEPTION 'eats365_reverse_points: bad type %', p_type; END IF;
  IF p_external_id IS NULL OR left(p_external_id, length(p_type) + 1) <> p_type || ':'
     OR length(p_external_id) = length(p_type) + 1 THEN
    RAISE EXCEPTION 'eats365_reverse_points: % key must be %:<reference>', p_type, p_type;
  END IF;
  IF p_target_id IS NULL OR left(p_target_id, 5) <> 'sale:' OR length(p_target_id) = 5 THEN
    RAISE EXCEPTION 'eats365_reverse_points: target must be sale:<reference>';
  END IF;
  IF p_points_per_dollar IS NULL OR p_points_per_dollar <= 0 THEN
    RAISE EXCEPTION 'eats365_reverse_points: bad points_per_dollar %', p_points_per_dollar;
  END IF;
  PERFORM public.eats365_lock_order(p_integration_id, p_target_id);
  IF EXISTS (SELECT 1 FROM pos_transactions
              WHERE pos_integration_id = p_integration_id AND external_transaction_id = p_external_id) THEN
    RETURN jsonb_build_object('outcome', 'duplicate');
  END IF;
  SELECT * INTO v_sale FROM pos_transactions
   WHERE pos_integration_id = p_integration_id AND restaurant_id = p_restaurant_id
     AND external_transaction_id = p_target_id AND type = 'sale'
   FOR UPDATE;
  IF v_sale.id IS NULL THEN
    INSERT INTO pos_transactions (pos_integration_id, restaurant_id, external_transaction_id, target_external_transaction_id,
                                  type, amount, currency, points_awarded, pending_reversal, raw_payload)
    VALUES (p_integration_id, p_restaurant_id, p_external_id, p_target_id, p_type, COALESCE(v_amount, 0), 'HKD', 0, true,
            COALESCE(p_payload, '{}'::jsonb))
    ON CONFLICT (pos_integration_id, external_transaction_id) DO NOTHING
    RETURNING id INTO v_tx;
    IF v_tx IS NULL THEN RETURN jsonb_build_object('outcome', 'duplicate'); END IF;
    RETURN jsonb_build_object('outcome', 'pending', 'transaction_id', v_tx);
  END IF;
  SELECT COALESCE(SUM(-points_awarded), 0), COALESCE(SUM(amount) FILTER (WHERE type = 'refund'), 0)
    INTO v_reversed, v_refunded
    FROM pos_transactions
   WHERE pos_integration_id = p_integration_id AND target_external_transaction_id = p_target_id;
  IF p_type = 'refund' THEN v_refunded := v_refunded + COALESCE(v_amount, 0); END IF;
  v_points := public.eats365_reversal_points(v_sale.points_awarded, v_reversed, p_type, v_refunded, p_points_per_dollar);
  INSERT INTO pos_transactions (pos_integration_id, restaurant_id, member_id, external_transaction_id,
                                target_external_transaction_id, type, amount, currency, points_awarded, raw_payload)
  VALUES (p_integration_id, p_restaurant_id, v_sale.member_id, p_external_id, p_target_id, p_type,
          COALESCE(v_amount, v_sale.amount, 0), 'HKD', -v_points, COALESCE(p_payload, '{}'::jsonb))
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
REVOKE ALL ON FUNCTION public.eats365_rollback_coupon(UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_rollback_coupon(UUID, UUID, UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_close_transaction(UUID, UUID, UUID, TEXT, NUMERIC, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_close_transaction(UUID, UUID, UUID, TEXT, NUMERIC, NUMERIC, JSONB) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_reverse_points(UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_reverse_points(UUID, UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, JSONB) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_lock_order(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_lock_order(UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_reversal_points(INTEGER, INTEGER, TEXT, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_reversal_points(INTEGER, INTEGER, TEXT, NUMERIC, NUMERIC) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_apply_pending_reversals(UUID, TEXT, UUID, INTEGER, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_apply_pending_reversals(UUID, TEXT, UUID, INTEGER, NUMERIC, NUMERIC) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_token_outcome(UUID, TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_token_outcome(UUID, TEXT, UUID, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_member_coupons(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_member_coupons(UUID, UUID, INTEGER) TO service_role;
