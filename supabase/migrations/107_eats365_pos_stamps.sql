-- EATS-004 (P2 slice 4): stamps from Eats365 POS bills (spec specs/2026-12-05-eats365-pos-stamps,
-- threat threats/2026-12-05-eats365-pos-stamps R1-R4).
--
-- A closed bill with a member and final_price > 0 adds one stamp to the member's stampable campaign;
-- a void of that bill takes it back while the card is still in progress. Both go through the staff
-- path's own RPCs (050): apply_stamp (same dedup key, so the daily cap is shared with staff scans)
-- and reverse_stamp, with actor NULL. The POS details (source, integration, sale key) are then added
-- to the event that RPC wrote (R4).
--
-- The sale row remembers the stamp decision (stamp_outcome), so whatever the number of close calls
-- for one order, the stamp step decides once (R2); a close whose stamp step never ran (it failed
-- after the points committed) is completed by its retry, which arrives as a 'duplicate'.
-- Every call takes the order lock of migration 104, so close, void and their retries for one order
-- run one at a time.
--
-- stamp_outcome:
--   stamped                a stamp was added (stamp_event_id = that event)
--   already_stamped_today  the campaign's daily cap was already reached
--   no_campaign            no stampable campaign for the member at close time
--   voided                 a void came first, or arrived before any stamp: no stamp, nothing to take back
--   reversed               the stamp was taken back by the void
--
-- A void that takes a stamp back also frees that stamp's own daily slot (review S1, owner 2026-12-06):
-- the till's correction is void then re-ring, and the re-rung bill must be able to earn the stamp.
-- The voided stamp event stays for audit with its dedup_key suffixed. Each freed slot belongs to a
-- stamp that was taken back, so net stamps per member per day never exceed the cap. A staff
-- reverse_stamp keeps its slot, as before.

ALTER TABLE pos_transactions
  ADD COLUMN IF NOT EXISTS stamp_outcome TEXT,
  ADD COLUMN IF NOT EXISTS stamp_event_id UUID REFERENCES events(id) ON DELETE SET NULL;
ALTER TABLE pos_transactions DROP CONSTRAINT IF EXISTS pos_transactions_stamp_outcome_check;
ALTER TABLE pos_transactions ADD CONSTRAINT pos_transactions_stamp_outcome_check
  CHECK (stamp_outcome IS NULL OR stamp_outcome IN ('stamped', 'already_stamped_today', 'no_campaign', 'voided', 'reversed'));
-- Review M3: event deletes (member cascade, tenant cleanup) look up the referencing sale rows.
CREATE INDEX IF NOT EXISTS idx_pos_transactions_stamp_event
  ON pos_transactions(stamp_event_id) WHERE stamp_event_id IS NOT NULL;

-- The calling integration's sale row for p_sale_key, locked. NULL when this integration of this
-- restaurant has no such sale (R1, R3).
CREATE OR REPLACE FUNCTION public.eats365_lock_sale(p_integration_id UUID, p_restaurant_id UUID, p_sale_key TEXT)
RETURNS pos_transactions AS $$
DECLARE
  v_sale pos_transactions%ROWTYPE;
BEGIN
  IF p_sale_key IS NULL OR left(p_sale_key, 5) <> 'sale:' OR length(p_sale_key) = 5 THEN
    RAISE EXCEPTION 'eats365 stamps: key must be sale:<reference>';
  END IF;
  PERFORM public.eats365_lock_order(p_integration_id, p_sale_key);
  SELECT s.* INTO v_sale FROM pos_transactions s
    JOIN pos_integrations i ON i.id = s.pos_integration_id AND i.restaurant_id = s.restaurant_id
   WHERE s.pos_integration_id = p_integration_id AND s.restaurant_id = p_restaurant_id
     AND s.external_transaction_id = p_sale_key AND s.type = 'sale'
   FOR UPDATE OF s;
  RETURN v_sale;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- The POS fields every stamp / reversal event from a bill carries (R4).
CREATE OR REPLACE FUNCTION public.eats365_pos_event_data(p_integration_id UUID, p_sale_key TEXT)
RETURNS JSONB AS $$
  SELECT jsonb_build_object('source', 'eats365', 'pos_integration_id', p_integration_id, 'sale_key', p_sale_key);
$$ LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp;

-- Stamp step of /transaction/close. p_campaign_id is the campaign findStampableCampaignForMember picked
-- (NULL = none); p_member_id must be the member the sale was closed for.
-- Outcomes: the stamp_outcome values above, plus no_sale | no_member | no_amount (nothing recorded:
-- those facts of the sale never change). replay = true when an earlier call already decided.
CREATE OR REPLACE FUNCTION public.eats365_pos_stamp(
  p_integration_id UUID, p_restaurant_id UUID, p_member_id UUID, p_sale_key TEXT, p_campaign_id UUID
) RETURNS JSONB AS $$
DECLARE
  v_sale pos_transactions%ROWTYPE;
  v_cap INTEGER;
  v_stamp RECORD;
  v_event UUID;
  v_outcome TEXT;
  v_rows INTEGER;
BEGIN
  v_sale := public.eats365_lock_sale(p_integration_id, p_restaurant_id, p_sale_key);
  IF v_sale.id IS NULL THEN RETURN jsonb_build_object('outcome', 'no_sale'); END IF;
  IF v_sale.stamp_outcome IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', v_sale.stamp_outcome, 'replay', true);
  END IF;
  IF v_sale.member_id IS NULL OR v_sale.member_id IS DISTINCT FROM p_member_id THEN
    RETURN jsonb_build_object('outcome', 'no_member');
  END IF;
  IF v_sale.amount IS NULL OR v_sale.amount <= 0 THEN RETURN jsonb_build_object('outcome', 'no_amount'); END IF;

  IF EXISTS (SELECT 1 FROM pos_transactions
              WHERE pos_integration_id = p_integration_id AND target_external_transaction_id = p_sale_key
                AND type = 'void') THEN
    v_outcome := 'voided';
  ELSIF p_campaign_id IS NULL THEN
    v_outcome := 'no_campaign';
  END IF;
  IF v_outcome IS NOT NULL THEN
    UPDATE pos_transactions SET stamp_outcome = v_outcome WHERE id = v_sale.id;
    RETURN jsonb_build_object('outcome', v_outcome, 'replay', false);
  END IF;

  SELECT max_stamps_per_day INTO v_cap FROM stamp_campaigns
   WHERE id = p_campaign_id AND restaurant_id = p_restaurant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'eats365_pos_stamp: campaign not found or cross-tenant';
  END IF;
  -- The staff path's own grant: card lock + snapshot, server-side HK date, shared daily cap (050).
  SELECT * INTO v_stamp FROM public.apply_stamp(p_restaurant_id, v_sale.member_id, p_campaign_id, NULL, v_cap);
  IF v_stamp.out_outcome = 'stamped' THEN
    UPDATE events SET source = 'eats365', data_json = data_json || public.eats365_pos_event_data(p_integration_id, p_sale_key)
     WHERE restaurant_id = p_restaurant_id AND member_id = v_sale.member_id AND type = 'stamp'
       AND dedup_key = v_stamp.out_dedup_key
    RETURNING id INTO v_event;
    -- Review M1: an untagged stamp would lose its R4 audit fields; fail the step, the retry decides.
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
      RAISE EXCEPTION 'eats365_pos_stamp: stamp event tag matched % rows', v_rows;
    END IF;
  END IF;
  UPDATE pos_transactions SET stamp_outcome = v_stamp.out_outcome, stamp_event_id = v_event WHERE id = v_sale.id;
  RETURN jsonb_build_object('outcome', v_stamp.out_outcome, 'replay', false, 'member_id', v_sale.member_id,
                            'campaign_id', p_campaign_id, 'card_id', v_stamp.out_card_id,
                            'stamps_count', v_stamp.out_stamps_count, 'stamps_required', v_stamp.out_stamps_required,
                            'completed', v_stamp.out_completed);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Unstamp step of /transaction/void: takes back the stamp this integration's sale added, once, while
-- that card is still in progress (R3). A completed card keeps its stamp and reward (spec AC-3).
-- Outcomes: reversed | already_reversed | card_completed | not_stamped | no_sale | at_zero.
-- not_stamped also covers a stamped sale whose stamp event or card no longer exists (review M6).
CREATE OR REPLACE FUNCTION public.eats365_pos_unstamp(
  p_integration_id UUID, p_restaurant_id UUID, p_sale_key TEXT
) RETURNS JSONB AS $$
DECLARE
  v_sale pos_transactions%ROWTYPE;
  v_card member_stamp_cards%ROWTYPE;
  v_rev RECORD;
  v_rows INTEGER;
BEGIN
  v_sale := public.eats365_lock_sale(p_integration_id, p_restaurant_id, p_sale_key);
  IF v_sale.id IS NULL THEN RETURN jsonb_build_object('outcome', 'no_sale'); END IF;
  IF v_sale.stamp_outcome = 'reversed' THEN RETURN jsonb_build_object('outcome', 'already_reversed'); END IF;
  IF v_sale.stamp_outcome IS DISTINCT FROM 'stamped' THEN
    -- Not stamped (yet): a close retry after this void must not stamp it either.
    UPDATE pos_transactions SET stamp_outcome = COALESCE(stamp_outcome, 'voided') WHERE id = v_sale.id;
    RETURN jsonb_build_object('outcome', 'not_stamped');
  END IF;

  SELECT c.* INTO v_card FROM member_stamp_cards c
    JOIN events e ON e.id = v_sale.stamp_event_id AND c.id = (e.data_json->>'card_id')::uuid
   WHERE c.restaurant_id = p_restaurant_id
   FOR UPDATE OF c;
  IF v_card.id IS NULL THEN
    RETURN jsonb_build_object('outcome', 'not_stamped', 'member_id', v_sale.member_id);
  END IF;
  IF v_card.status <> 'in_progress' THEN
    RETURN jsonb_build_object('outcome', 'card_completed', 'member_id', v_sale.member_id, 'card_id', v_card.id);
  END IF;

  -- The staff path's own reversal (050): audited stamp_reversal event, floored at 0.
  SELECT * INTO v_rev FROM public.reverse_stamp(p_restaurant_id, v_card.member_id, v_card.campaign_id, NULL);
  IF v_rev.out_outcome <> 'reversed' THEN
    UPDATE pos_transactions SET stamp_outcome = 'voided' WHERE id = v_sale.id;
    RETURN jsonb_build_object('outcome', 'at_zero', 'member_id', v_sale.member_id, 'card_id', v_card.id);
  END IF;
  -- reverse_stamp's event is the only one this transaction wrote for the card (the card is locked).
  UPDATE events SET source = 'eats365', data_json = data_json || public.eats365_pos_event_data(p_integration_id, p_sale_key)
   WHERE id = (SELECT id FROM events
                WHERE restaurant_id = p_restaurant_id AND member_id = v_card.member_id AND type = 'stamp_reversal'
                  AND actor_user_id IS NULL AND created_at = now() AND data_json->>'card_id' = v_card.id::text
                  AND NOT data_json ? 'sale_key'
                ORDER BY id LIMIT 1);
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'eats365_pos_unstamp: reversal event tag matched % rows', v_rows;
  END IF;
  -- Review S1: free this sale's own daily slot (the row stays for audit), so the re-rung bill can stamp.
  UPDATE events SET dedup_key = dedup_key || ':void:' || v_sale.id::text
   WHERE id = v_sale.stamp_event_id AND type = 'stamp' AND dedup_key IS NOT NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'eats365_pos_unstamp: stamp slot release matched % rows', v_rows;
  END IF;
  UPDATE pos_transactions SET stamp_outcome = 'reversed' WHERE id = v_sale.id;
  RETURN jsonb_build_object('outcome', 'reversed', 'member_id', v_sale.member_id, 'card_id', v_card.id,
                            'stamps_count', v_rev.out_stamps_count, 'stamps_required', v_rev.out_stamps_required);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.eats365_lock_sale(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_lock_sale(UUID, UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_pos_event_data(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_pos_event_data(UUID, TEXT) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_pos_stamp(UUID, UUID, UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_pos_stamp(UUID, UUID, UUID, TEXT, UUID) TO service_role;
REVOKE ALL ON FUNCTION public.eats365_pos_unstamp(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.eats365_pos_unstamp(UUID, UUID, TEXT) TO service_role;
