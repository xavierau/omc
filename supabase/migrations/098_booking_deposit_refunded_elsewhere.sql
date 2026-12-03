-- BOOK-017 (owner 2026-11-29, option A; threat R67-R70): "Refunded another way".
--
-- A provider can refuse a deposit refund for good: Stripe fails a refund to a
-- closed card (failure_reason expired_or_canceled_card / lost_or_stolen_card)
-- and refuses every new refund of that charge. Staff then refund the guest
-- some other way and close the deposit here.
--
-- Additive on top of 097 (never edited):
-- 1. booking_deposit_refund_attempts.failure_reason: why the provider failed
--    that attempt's refund, as a two-value code ('card_unavailable' | 'other'),
--    never the provider's text (R70). Only on a failed attempt. Written only
--    from what the app READ back from the provider (refund retrieve / list),
--    never from a webhook payload (R70).
--    booking_deposits.refund_card_unavailable: true once any attempt of the
--    deposit failed with card_unavailable (the deposit-level read; the app
--    reads refundFailure = card_unavailable, else 'other' while refund_failed).
-- 2. booking_deposits.status 'refunded_elsewhere' (terminal, provider-neutral)
--    and deposit_events 'refunded_elsewhere'.
-- 3. note_booking_deposit_refund_failure: stores a failed attempt's reason.
-- 4. mark_booking_deposit_refunded_elsewhere: refund_failed ->
--    refunded_elsewhere, one CAS scoped by restaurant (R67, R68), one
--    deposit_events row naming the staff user (R69; deposit_events stays
--    append-only, R60). No provider call, no diner message.
-- 5. finish_booking_deposit_refund_with_failure (review F1/F5): a refund the
--    provider's read reports failed is settled AND its reason stored in ONE
--    transaction, and the row returned is the one after the reason.
-- 6. claim_late_booking_deposit_refund_retries redefined (review F2): a
--    deposit whose card is unavailable is never retried (the provider refuses
--    every new refund of that charge).
-- Every other 097 function is unchanged: none of them moves a deposit out of
-- refunded_elsewhere (booking_deposit_settle_from_attempts only acts on
-- refund_pending / refund_failed / refunded; the sweeps only list
-- refund_pending, paid or late-payment refund_failed rows).

-- ---------------------------------------------------------------------------
-- 1. The failure reason, per attempt and per deposit.
ALTER TABLE booking_deposit_refund_attempts
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;

ALTER TABLE booking_deposit_refund_attempts
  DROP CONSTRAINT IF EXISTS booking_deposit_refund_attempts_failure_reason;
ALTER TABLE booking_deposit_refund_attempts
  ADD CONSTRAINT booking_deposit_refund_attempts_failure_reason CHECK (
    failure_reason IS NULL OR (failure_reason IN ('card_unavailable', 'other') AND provider_status = 'failed')
  );

ALTER TABLE booking_deposits
  ADD COLUMN IF NOT EXISTS refund_card_unavailable BOOLEAN NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------
-- 2. The new status and its audit event.
ALTER TABLE booking_deposits DROP CONSTRAINT IF EXISTS booking_deposits_status_check;
ALTER TABLE booking_deposits
  ADD CONSTRAINT booking_deposits_status_check
  CHECK (status IN ('awaiting', 'paid', 'lapsed', 'refund_pending', 'refunded', 'refund_failed', 'kept', 'refunded_elsewhere'));

ALTER TABLE deposit_events DROP CONSTRAINT IF EXISTS deposit_events_event_type_check;
ALTER TABLE deposit_events
  ADD CONSTRAINT deposit_events_event_type_check CHECK (event_type IN (
    'created', 'session_created', 'session_failed', 'paid', 'lapsed', 'late_payment',
    'refund_requested', 'refund_succeeded', 'refund_failed', 'kept', 'waived', 'refunded_elsewhere'
  ));

-- ---------------------------------------------------------------------------
-- 3. A failed refund's reason, read back from the provider (R70). Under the
-- deposit row lock. Only an attempt of this deposit whose refund id is
-- p_refund_ref and whose provider status is failed, and only once (failed is
-- terminal, so the reason never changes). card_unavailable also sets the
-- deposit's refund_card_unavailable. True when a reason was stored.
CREATE OR REPLACE FUNCTION public.note_booking_deposit_refund_failure(
  p_deposit_id uuid,
  p_refund_ref text,
  p_failure_reason text
) RETURNS boolean AS $$
BEGIN
  IF p_failure_reason IS NULL OR p_failure_reason NOT IN ('card_unavailable', 'other') THEN
    RAISE EXCEPTION 'note_booking_deposit_refund_failure: reason % is not allowed', p_failure_reason USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM booking_deposits WHERE id = p_deposit_id FOR UPDATE;
  IF NOT FOUND OR p_refund_ref IS NULL THEN RETURN false; END IF;
  UPDATE booking_deposit_refund_attempts
     SET failure_reason = p_failure_reason
   WHERE deposit_id = p_deposit_id AND refund_ref = p_refund_ref AND provider_status = 'failed' AND failure_reason IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_failure_reason = 'card_unavailable' THEN
    UPDATE booking_deposits SET refund_card_unavailable = true, updated_at = now()
     WHERE id = p_deposit_id AND NOT refund_card_unavailable;
  END IF;
  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.note_booking_deposit_refund_failure(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_booking_deposit_refund_failure(uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Refunded another way (R67, R68, R69): refund_failed -> refunded_elsewhere,
-- one conditional UPDATE scoped by id AND restaurant, so a foreign id or any
-- other status changes nothing and of two presses exactly one wins. A
-- late-payment refund is not staff's to close (the sweep re-drives it).
-- decided_by / decided_at keep the Refund / decline decision; who closed it
-- and when (the database clock) is the event row.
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
     AND d.refund_reason IS DISTINCT FROM 'late_payment'
  RETURNING d.* INTO v_deposit;
  IF FOUND THEN
    PERFORM public.booking_deposit_event(v_deposit, 'refunded_elsewhere', 'user', p_actor_user, NULL);
    RETURN NEXT v_deposit;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.mark_booking_deposit_refunded_elsewhere(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_booking_deposit_refunded_elsewhere(uuid, uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Review F1/F5: a refund the provider's READ reports failed (refund webhook
-- settle, sweep re-read of a pending refund, the create path's status read):
-- the 097 finish (outcome refund_failed) and the 098 note of its reason run in
-- this one transaction, so the deposit is never refund_failed without the
-- reason that read gave (a closed card then still offered Retry). Same
-- arguments and answer as finish_booking_deposit_refund, outcome fixed to
-- refund_failed: the deposit only when its status changed, and then the row
-- AFTER the reason (refund_card_unavailable already set). On a redelivery that
-- changes nothing else, a reason not stored yet is still stored.
CREATE OR REPLACE FUNCTION public.finish_booking_deposit_refund_with_failure(
  p_deposit_id uuid,
  p_attempt int,
  p_refund_ref text,
  p_actor_kind text,
  p_failure_reason text
) RETURNS SETOF booking_deposits AS $$
DECLARE
  v_moved booking_deposits;
BEGIN
  IF p_failure_reason IS NULL OR p_failure_reason NOT IN ('card_unavailable', 'other') THEN
    RAISE EXCEPTION 'finish_booking_deposit_refund_with_failure: reason % is not allowed', p_failure_reason USING ERRCODE = '22023';
  END IF;
  IF p_refund_ref IS NULL THEN
    RAISE EXCEPTION 'finish_booking_deposit_refund_with_failure: the refund id is required (a provider read names its refund)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_moved FROM public.finish_booking_deposit_refund(p_deposit_id, p_attempt, 'refund_failed', p_refund_ref, p_actor_kind);
  PERFORM public.note_booking_deposit_refund_failure(p_deposit_id, p_refund_ref, p_failure_reason);
  IF v_moved.id IS NOT NULL THEN
    RETURN QUERY SELECT * FROM booking_deposits WHERE id = p_deposit_id;
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.finish_booking_deposit_refund_with_failure(uuid, int, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_booking_deposit_refund_with_failure(uuid, int, text, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Review F2: 097's late-refund claim, verbatim except that a deposit whose
-- card is unavailable (refund_card_unavailable) is never claimed: the provider
-- refuses every new refund of that charge. It stays refund_failed; the app
-- logs it once (deposit.late_refund_card_unavailable) when the failure settles.
CREATE OR REPLACE FUNCTION public.claim_late_booking_deposit_refund_retries(
  p_limit int,
  p_max_attempts int,
  p_base_seconds int,
  p_factor int
) RETURNS SETOF booking_deposits AS $$
DECLARE
  v_id uuid;
  v_deposit booking_deposits;
BEGIN
  FOR v_id IN
    SELECT d.id
      FROM booking_deposits d
      LEFT JOIN booking_deposit_refund_attempts a ON a.deposit_id = d.id AND a.attempt = d.refund_attempts
     WHERE d.status = 'refund_failed' AND d.refund_reason = 'late_payment' AND NOT d.refund_card_unavailable
       AND d.refund_attempts BETWEEN 1 AND greatest(p_max_attempts, 0) - 1
       AND coalesce(a.created_at, d.updated_at)
           <= now() - make_interval(secs => greatest(p_base_seconds, 0) * power(greatest(p_factor, 1), d.refund_attempts - 1))
     ORDER BY coalesce(a.created_at, d.updated_at), d.id
     LIMIT greatest(p_limit, 0)
       FOR UPDATE OF d SKIP LOCKED
  LOOP
    UPDATE booking_deposits
       SET status = 'refund_pending', refund_attempts = refund_attempts + 1, refund_ref = NULL, updated_at = now()
     WHERE id = v_id AND status = 'refund_failed' AND refund_reason = 'late_payment' AND NOT refund_card_unavailable
    RETURNING * INTO v_deposit;
    IF FOUND THEN
      INSERT INTO booking_deposit_refund_attempts (deposit_id, attempt) VALUES (v_deposit.id, v_deposit.refund_attempts)
        ON CONFLICT DO NOTHING;
      PERFORM public.booking_deposit_event(v_deposit, 'refund_requested', 'cron', NULL, NULL);
      RETURN NEXT v_deposit;
    END IF;
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.claim_late_booking_deposit_refund_retries(int, int, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_late_booking_deposit_refund_retries(int, int, int, int) TO service_role;
