BEGIN;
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

ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_pos_offer_list_or_discount_code;
ALTER TABLE coupons ADD CONSTRAINT coupons_pos_offer_list_or_discount_code
  CHECK (pos_offer_list IS NULL OR NULLIF(btrim(pos_discount_code), '') IS NULL);
COMMIT;
