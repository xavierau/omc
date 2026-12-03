-- BOOK-023 (owner default 2026-12-02, BOOK-019 review decision 5): a change
-- request no longer counts its own original booking against the per-slot and
-- per-meal limits with dining time 不限 either.
--
-- 099 left p_exclude_booking_id (the booking a change request replaces) out of
-- the count only in the seated branch (dining time set). With 不限 the original
-- still counted at its own time, so moving a confirmed 18:00 table of 10 to
-- 18:00 for 12 under a slot limit of 20 was refused (10 + 12 > 20), and the
-- per-meal sum never left it out in either mode.
--
-- This migration redefines only booking_room_refusal: the exact-time sum (不限)
-- and the per-meal sum now leave p_exclude_booking_id out too. Every other
-- booking still counts; with p_exclude_booking_id NULL (every non-change
-- request) results are identical to 099. Same signature, STABLE, invoker,
-- search_path and grants as 099. The callers (insert_booking_request_if_room,
-- promote_agent_booking_with_room, promote_agent_booking_to_deposit) already
-- pass the row's replaces_booking_id since 099, so none is redefined.
--
-- TS twin: `roomWithoutReplaced` (src/domain/services/booking-room.ts), which
-- takes the original off the slot and meal counts in both modes; parity test:
-- src/infrastructure/supabase/__tests__/booking-seated-parity.db.test.ts.
-- Needs 099; applies after 102 (BOOK-022, 102_booking_table_label.sql).

CREATE OR REPLACE FUNCTION public.booking_room_refusal(
  p_restaurant_id uuid,
  p_date date,
  p_time time,
  p_party int,
  p_period_key text,
  p_period_first time,
  p_period_last time,
  p_slot_limit int,
  p_meal_limit int,
  p_table_minutes int DEFAULT NULL,
  p_exclude_booking_id uuid DEFAULT NULL
) RETURNS jsonb AS $$
DECLARE
  v_scope text;
  v_guests int;
  v_start int;
  v_end int;
BEGIN
  IF p_table_minutes IS NOT NULL AND p_table_minutes <= 0 THEN
    RAISE EXCEPTION 'booking_room_refusal: table minutes must be positive' USING ERRCODE = '22023';
  END IF;

  SELECT s.scope INTO v_scope
  FROM booking_stops s
  WHERE s.restaurant_id = p_restaurant_id
    AND s.booking_date = p_date
    AND (
      s.scope = 'day'
      OR (s.scope = 'period' AND s.period_label = p_period_key)
      OR (s.scope = 'slot' AND s.slot_time = to_char(p_time, 'HH24:MI'))
    )
  ORDER BY CASE s.scope WHEN 'day' THEN 0 WHEN 'period' THEN 1 ELSE 2 END
  LIMIT 1;
  IF v_scope IS NOT NULL THEN
    RETURN jsonb_build_object('kind', 'stopped', 'scope', v_scope);
  END IF;

  IF p_slot_limit IS NOT NULL THEN
    IF p_table_minutes IS NULL THEN
      SELECT coalesce(sum(b.party_size), 0) INTO v_guests
      FROM booking_requests b
      WHERE b.restaurant_id = p_restaurant_id AND b.booking_date = p_date AND b.booking_time = p_time
        AND b.status IN ('pending', 'confirmed', 'awaiting_deposit')
        AND b.id IS DISTINCT FROM p_exclude_booking_id;
    ELSE
      v_start := extract(hour FROM p_time)::int * 60 + extract(minute FROM p_time)::int;
      v_end := least(v_start + p_table_minutes, 24 * 60);
      WITH counted AS (
        SELECT extract(hour FROM b.booking_time)::int * 60 + extract(minute FROM b.booking_time)::int AS m, b.party_size
        FROM booking_requests b
        WHERE b.restaurant_id = p_restaurant_id AND b.booking_date = p_date
          AND b.status IN ('pending', 'confirmed', 'awaiting_deposit')
          AND b.id IS DISTINCT FROM p_exclude_booking_id
      ), points AS (
        SELECT v_start AS at
        UNION
        SELECT c.m FROM counted c WHERE c.m > v_start AND c.m < v_end
      )
      SELECT coalesce(max(x.seated), 0)::int INTO v_guests
      FROM (
        SELECT (
          SELECT coalesce(sum(c.party_size), 0) FROM counted c WHERE c.m <= p.at AND p.at < c.m + p_table_minutes
        ) AS seated
        FROM points p
      ) x;
    END IF;
    IF v_guests + p_party > p_slot_limit THEN
      RETURN jsonb_build_object('kind', 'full', 'scope', 'slot', 'guests', v_guests, 'limit', p_slot_limit);
    END IF;
  END IF;

  IF p_meal_limit IS NOT NULL AND p_period_first IS NOT NULL AND p_period_last IS NOT NULL THEN
    SELECT coalesce(sum(b.party_size), 0) INTO v_guests
    FROM booking_requests b
    WHERE b.restaurant_id = p_restaurant_id AND b.booking_date = p_date
      AND b.booking_time BETWEEN p_period_first AND p_period_last
      AND b.status IN ('pending', 'confirmed', 'awaiting_deposit')
      AND b.id IS DISTINCT FROM p_exclude_booking_id;
    IF v_guests + p_party > p_meal_limit THEN
      RETURN jsonb_build_object('kind', 'full', 'scope', 'meal', 'guests', v_guests, 'limit', p_meal_limit);
    END IF;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.booking_room_refusal(uuid, date, time, int, text, time, time, int, int, int, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_room_refusal(uuid, date, time, int, text, time, time, int, int, int, uuid) TO service_role;

