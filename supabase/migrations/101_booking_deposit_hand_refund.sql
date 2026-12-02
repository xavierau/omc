-- BOOK-018: close a late-payment deposit that nothing will refund automatically.
-- Apply after 099 and 100.
--
-- A diner who pays after the hold lapsed is refunded automatically (097,
-- refund_reason late_payment). When that refund ends refund_failed, the
-- late-refund sweep (098 claim_late_booking_deposit_refund_retries) retries it,
-- except when the card is closed (098 refund_card_unavailable) and once it has
-- made its last allowed attempt (p_max_attempts, the app's
-- LATE_REFUND_MAX_ATTEMPTS = 5). Those deposits are then owed back by hand:
-- staff refund the guest another way and close them from the Bookings page's
-- "Deposits to refund by hand" list.
--
-- 1. booking_deposit_late_refund_max_attempts(): the sweep's cap, the number
--    the app passes as p_max_attempts (a contract test keeps the two equal).
-- 2. mark_booking_deposit_refunded_elsewhere is redefined so it also moves a
--    late-payment deposit, but ONLY when its card is unavailable or it reached
--    the cap. Everything else is the 098 function unchanged: one CAS from
--    refund_failed scoped by restaurant (R67, R68), one deposit_events row
--    naming the staff user (R69). A late payment the sweep still retries stays
--    refused. The sweep claims only attempts below the cap and never a
--    card-unavailable row, so the two never select the same deposit; both
--    write under the row lock and re-check the status, so neither can move a
--    row the other already moved.
-- 3. A partial index for the list (read through PostgREST, restaurant in the
--    query).

CREATE OR REPLACE FUNCTION public.booking_deposit_late_refund_max_attempts()
RETURNS int AS $$
  SELECT 5
$$ LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.booking_deposit_late_refund_max_attempts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_deposit_late_refund_max_attempts() TO service_role;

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
     AND (d.refund_reason IS DISTINCT FROM 'late_payment' OR d.refund_card_unavailable
          OR d.refund_attempts >= public.booking_deposit_late_refund_max_attempts())
  RETURNING d.* INTO v_deposit;
  IF FOUND THEN
    PERFORM public.booking_deposit_event(v_deposit, 'refunded_elsewhere', 'user', p_actor_user, NULL);
    RETURN NEXT v_deposit;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.mark_booking_deposit_refunded_elsewhere(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_booking_deposit_refunded_elsewhere(uuid, uuid, uuid) TO service_role;

CREATE INDEX IF NOT EXISTS booking_deposits_hand_refund_idx
  ON booking_deposits (restaurant_id, paid_at)
  WHERE status = 'refund_failed' AND refund_reason = 'late_payment';
