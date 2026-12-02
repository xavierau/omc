-- BOOK-018: close a late-payment deposit whose refund failed on a closed card.
--
-- A diner who pays after the hold lapsed is refunded automatically (097,
-- refund_reason late_payment). When the provider fails that refund because the
-- card is closed (098 refund_card_unavailable), the late-refund sweep stops
-- retrying it (098 claim_late_booking_deposit_refund_retries), so staff refund
-- the guest another way and close it from the Bookings page's
-- "Deposits to refund by hand" list.
--
-- mark_booking_deposit_refunded_elsewhere is redefined so it also moves a
-- late-payment deposit, but ONLY when its card is unavailable. Everything else
-- is the 098 function unchanged: one CAS from refund_failed scoped by
-- restaurant (R67, R68), one deposit_events row naming the staff user (R69).
-- A late-payment deposit that failed for any other reason stays refused: the
-- sweep still re-drives it. The sweep never claims a card-unavailable row, so
-- the two never select the same deposit.

CREATE OR REPLACE FUNCTION public.mark_booking_deposit_refunded_elsewhere(
  p_deposit_id uuid,
  p_restaurant_id uuid,
  p_actor_user uuid
) RETURNS SETOF booking_deposits AS $$
DECLARE
  v_deposit booking_deposits;
BEGIN
  IF p_actor_user IS NULL THEN
    RAISE EXCEPTION 'mark_booking_deposit_refunded_elsewhere: a staff user is required' USING ERRCODE = '22023';
  END IF;
  UPDATE booking_deposits d
     SET status = 'refunded_elsewhere', updated_at = now()
   WHERE d.id = p_deposit_id AND d.restaurant_id = p_restaurant_id AND d.status = 'refund_failed'
     AND (d.refund_reason IS DISTINCT FROM 'late_payment' OR d.refund_card_unavailable)
  RETURNING d.* INTO v_deposit;
  IF FOUND THEN
    PERFORM public.booking_deposit_event(v_deposit, 'refunded_elsewhere', 'user', p_actor_user, NULL);
    RETURN NEXT v_deposit;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.mark_booking_deposit_refunded_elsewhere(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_booking_deposit_refunded_elsewhere(uuid, uuid, uuid) TO service_role;

-- The list (read through PostgREST, restaurant in the query): every deposit of
-- one restaurant owed back by hand. Few rows ever; the index keeps the read
-- off the whole table.
CREATE INDEX IF NOT EXISTS booking_deposits_hand_refund_idx
  ON booking_deposits (restaurant_id, paid_at)
  WHERE status = 'refund_failed' AND refund_reason = 'late_payment' AND refund_card_unavailable;
