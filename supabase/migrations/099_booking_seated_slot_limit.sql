-- BOOK-019 (owner 2026-12-02; spec specs/2026-12-02-book-019-seated-slot-limit):
-- the per-time-slot limit (每個時段最多) counts guests still seated when the
-- restaurant sets a dining time (每枱用餐時間).
--
-- Rule (spec AC-1/AC-2), mirrored from the TS domain function `slotLoad`
-- (src/domain/services/seated-guests.ts), with a parity test on real Postgres
-- (src/infrastructure/supabase/__tests__/booking-seated-parity.db.test.ts):
-- - dining time d set: a counted booking at t for p guests is seated over
--   [t, t + d). A request at T for p guests fits the slot limit L only if
--   seated + p <= L at T and at every counted booking start inside
--   (T, T + d), where seated(X) = sum of party sizes with t <= X < t + d.
--   Minutes from 00:00 of the booking date, the stay capped at 24:00, never
--   `time + interval` (it wraps at midnight). Off-grid (staff) bookings count
--   at their own times. Seconds are ignored, as the app's HH:MM counts do.
-- - d NULL (不限): the exact-time sum of 097, byte for byte.
-- The per-meal limit, the stops, the counted statuses (pending, confirmed,
-- awaiting_deposit) and booking_room_lock (097/092) are unchanged.
--
-- Additive on top of 097/098 (never edited):
-- 1. booking_room_refusal gains p_table_minutes and p_exclude_booking_id
--    (both default NULL). The 9-arg form is dropped so calls cannot become
--    ambiguous. p_exclude_booking_id: the booking a change request replaces.
--    With a dining time it is left out of the seated count (it would count
--    against its own move across its whole stay); with NULL dining time it
--    is ignored, so 097's exact-time result is unchanged. The TS twin is
--    `roomWithoutReplaced` (booking-room.ts).
-- 2. insert_booking_request_if_room gains a trailing p_table_minutes (default
--    NULL) and passes the row's replaces_booking_id as p_exclude_booking_id;
--    the 9-arg form is dropped. An app without BOOK-019 still calls it
--    by name without the argument and gets 097's behaviour, so 099 can be
--    applied before the app is deployed (apply 099 after 098).
-- 3. promote_agent_booking_with_room / promote_agent_booking_to_deposit read
--    'table_minutes' from their per-candidate room JSON and pass the
--    candidate's replaces_booking_id (same signatures).
-- booking_guest_counts is unchanged: the app derives seated counts from the
-- exact-time counts it already returns.

-- ---------------------------------------------------------------------------
-- 1. The room check.
DROP FUNCTION IF EXISTS public.booking_room_refusal(uuid, date, time, int, text, time, time, int, int);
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
        AND b.status IN ('pending', 'confirmed', 'awaiting_deposit');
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
      AND b.status IN ('pending', 'confirmed', 'awaiting_deposit');
    IF v_guests + p_party > p_meal_limit THEN
      RETURN jsonb_build_object('kind', 'full', 'scope', 'meal', 'guests', v_guests, 'limit', p_meal_limit);
    END IF;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.booking_room_refusal(uuid, date, time, int, text, time, time, int, int, int, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.booking_room_refusal(uuid, date, time, int, text, time, time, int, int, int, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Check-and-insert: 097's body, passing p_table_minutes to the room check.
DROP FUNCTION IF EXISTS public.insert_booking_request_if_room(jsonb, text, time, time, int, int, text, jsonb, int);
CREATE OR REPLACE FUNCTION public.insert_booking_request_if_room(
  p_row jsonb,
  p_period_key text,
  p_period_first time,
  p_period_last time,
  p_slot_limit int,
  p_meal_limit int,
  p_status text DEFAULT 'pending',
  p_deposit jsonb DEFAULT NULL,
  p_max_pending int DEFAULT NULL,
  p_table_minutes int DEFAULT NULL
) RETURNS jsonb AS $$
DECLARE
  v_allowed text[] := ARRAY[
    'restaurant_id', 'member_id', 'phone', 'name', 'party_size', 'booking_date', 'booking_time', 'notes', 'source',
    'campaign_id', 'token', 'replaces_booking_id', 'terms_accepted_at', 'terms_text', 'created_by'
  ];
  v_deposit_keys text[] := ARRAY[
    'id', 'provider_code', 'account_id', 'provider_account_id', 'amount_minor', 'currency', 'hold_expires_at', 'link_token_hash'
  ];
  v_restaurant uuid := (p_row ->> 'restaurant_id')::uuid;
  v_date date := (p_row ->> 'booking_date')::date;
  v_time time := (p_row ->> 'booking_time')::time;
  v_party int := (p_row ->> 'party_size')::int;
  v_phone text := p_row ->> 'phone';
  v_bad text;
  v_cols text;
  v_refusal jsonb;
  v_held int;
  v_row booking_requests;
  v_deposit booking_deposits;
BEGIN
  IF v_restaurant IS NULL OR v_date IS NULL OR v_time IS NULL OR v_party IS NULL THEN
    RAISE EXCEPTION 'insert_booking_request_if_room: restaurant_id, booking_date, booking_time and party_size are required'
      USING ERRCODE = '22023';
  END IF;
  SELECT k INTO v_bad FROM jsonb_object_keys(p_row) AS k WHERE k <> ALL (v_allowed) LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'insert_booking_request_if_room: column % is not allowed', v_bad USING ERRCODE = '22023';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('pending', 'awaiting_deposit') THEN
    RAISE EXCEPTION 'insert_booking_request_if_room: status % is not allowed', p_status USING ERRCODE = '22023';
  END IF;
  IF (p_status = 'awaiting_deposit') <> (p_deposit IS NOT NULL) THEN
    RAISE EXCEPTION 'insert_booking_request_if_room: a deposit is required exactly for awaiting_deposit' USING ERRCODE = '22023';
  END IF;
  IF p_deposit IS NOT NULL THEN
    SELECT k INTO v_bad FROM jsonb_object_keys(p_deposit) AS k WHERE k <> ALL (v_deposit_keys) LIMIT 1;
    IF v_bad IS NOT NULL THEN
      RAISE EXCEPTION 'insert_booking_request_if_room: deposit key % is not allowed', v_bad USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_phone IS NULL THEN
    p_row := p_row || jsonb_build_object('notify_diner', false);
  END IF;

  IF p_max_pending IS NOT NULL AND v_phone IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('book003:promote:' || v_restaurant::text || ':' || v_phone, 0));
    SELECT count(*) INTO v_held
    FROM booking_requests
    WHERE restaurant_id = v_restaurant AND phone = v_phone AND status IN ('pending', 'awaiting_deposit');
    IF v_held >= p_max_pending THEN
      RETURN jsonb_build_object('ok', false, 'refusal', jsonb_build_object('kind', 'pending_cap'));
    END IF;
  END IF;

  PERFORM public.booking_room_lock(v_restaurant, v_date);
  v_refusal := public.booking_room_refusal(
    v_restaurant, v_date, v_time, v_party, p_period_key, p_period_first, p_period_last, p_slot_limit, p_meal_limit,
    p_table_minutes, (p_row ->> 'replaces_booking_id')::uuid
  );
  IF v_refusal IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'refusal', v_refusal);
  END IF;

  SELECT string_agg(quote_ident(k), ', ') INTO v_cols FROM jsonb_object_keys(p_row) AS k;
  EXECUTE format(
    'INSERT INTO booking_requests (%s, status) SELECT %s, $2 FROM jsonb_populate_record(NULL::booking_requests, $1) RETURNING *',
    v_cols, v_cols
  ) USING p_row, p_status INTO v_row;

  IF p_deposit IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'row', to_jsonb(v_row));
  END IF;

  INSERT INTO booking_deposits (
    id, restaurant_id, booking_id, account_id, provider_code, provider_account_id, amount_minor, currency,
    status, hold_expires_at, link_token_hash
  ) VALUES (
    (p_deposit ->> 'id')::uuid, v_restaurant, v_row.id, (p_deposit ->> 'account_id')::uuid, p_deposit ->> 'provider_code',
    p_deposit ->> 'provider_account_id', (p_deposit ->> 'amount_minor')::int, p_deposit ->> 'currency',
    'awaiting', (p_deposit ->> 'hold_expires_at')::timestamptz, p_deposit ->> 'link_token_hash'
  ) RETURNING * INTO v_deposit;
  PERFORM public.booking_deposit_event(v_deposit, 'created', 'system', NULL, NULL);
  RETURN jsonb_build_object('ok', true, 'row', to_jsonb(v_row), 'deposit', to_jsonb(v_deposit));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.insert_booking_request_if_room(jsonb, text, time, time, int, int, text, jsonb, int, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.insert_booking_request_if_room(jsonb, text, time, time, int, int, text, jsonb, int, int) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Agent code step with room (097's body): the candidate's room JSON carries 'table_minutes'.
CREATE OR REPLACE FUNCTION public.promote_agent_booking_with_room(
  p_restaurant_id uuid,
  p_phone text,
  p_codes text[],
  p_wamid text,
  p_at timestamptz,
  p_max_pending int,
  p_rooms jsonb
) RETURNS SETOF booking_requests AS $$
DECLARE
  v_room int;
  v_date date;
  v_candidate booking_requests;
  v_check jsonb;
  v_refusal jsonb;
  v_row booking_requests;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('book003:promote:' || p_restaurant_id::text || ':' || p_phone, 0));

  SELECT p_max_pending - count(*) INTO v_room
  FROM booking_requests
  WHERE restaurant_id = p_restaurant_id AND phone = p_phone AND status IN ('pending', 'awaiting_deposit');

  FOR v_date IN
    SELECT DISTINCT c.booking_date
    FROM booking_requests c
    WHERE c.restaurant_id = p_restaurant_id AND c.phone = p_phone AND c.status = 'unverified'
      AND c.confirm_code = ANY (p_codes) AND c.verify_expires_at > p_at
    ORDER BY 1
  LOOP
    PERFORM public.booking_room_lock(p_restaurant_id, v_date);
  END LOOP;

  FOR v_candidate IN
    SELECT c.*
    FROM booking_requests c
    WHERE c.restaurant_id = p_restaurant_id AND c.phone = p_phone AND c.status = 'unverified'
      AND c.confirm_code = ANY (p_codes) AND c.verify_expires_at > p_at
    ORDER BY c.created_at, c.id
  LOOP
    v_check := coalesce(p_rooms -> v_candidate.id::text, '{}'::jsonb);
    v_refusal := public.booking_room_refusal(
      p_restaurant_id, v_candidate.booking_date, v_candidate.booking_time, v_candidate.party_size,
      v_check ->> 'period_key', (v_check ->> 'period_first')::time, (v_check ->> 'period_last')::time,
      (v_check ->> 'slot_limit')::int, (v_check ->> 'meal_limit')::int, (v_check ->> 'table_minutes')::int,
      v_candidate.replaces_booking_id
    );
    IF v_refusal IS NOT NULL THEN
      UPDATE booking_requests
         SET status = 'declined', decline_reason = 'full', decided_at = p_at, decided_by = NULL,
             verified_at = p_at, verified_wamid = p_wamid, confirm_code = NULL
       WHERE id = v_candidate.id AND status = 'unverified'
      RETURNING * INTO v_row;
      IF FOUND THEN RETURN NEXT v_row; END IF;
    ELSIF v_room > 0 THEN
      UPDATE booking_requests
         SET status = 'pending', verified_at = p_at, verified_wamid = p_wamid, confirm_code = NULL
       WHERE id = v_candidate.id AND status = 'unverified'
      RETURNING * INTO v_row;
      IF FOUND THEN
        v_room := v_room - 1;
        RETURN NEXT v_row;
      END IF;
    END IF;
  END LOOP;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.promote_agent_booking_with_room(uuid, text, text[], text, timestamptz, int, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_agent_booking_with_room(uuid, text, text[], text, timestamptz, int, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Agent code step to a deposit (097's body): p_room carries 'table_minutes'.
CREATE OR REPLACE FUNCTION public.promote_agent_booking_to_deposit(
  p_restaurant_id uuid,
  p_phone text,
  p_booking_id uuid,
  p_codes text[],
  p_wamid text,
  p_at timestamptz,
  p_max_pending int,
  p_room jsonb,
  p_deposit jsonb
) RETURNS jsonb AS $$
DECLARE
  v_keys text[] := ARRAY[
    'id', 'provider_code', 'account_id', 'provider_account_id', 'amount_minor', 'currency', 'hold_expires_at', 'link_token_hash'
  ];
  v_bad text;
  v_held int;
  v_candidate booking_requests;
  v_refusal jsonb;
  v_row booking_requests;
  v_deposit booking_deposits;
BEGIN
  IF p_restaurant_id IS NULL OR p_phone IS NULL OR p_booking_id IS NULL OR p_deposit IS NULL OR p_max_pending IS NULL THEN
    RAISE EXCEPTION 'promote_agent_booking_to_deposit: restaurant, phone, booking, cap and deposit are required' USING ERRCODE = '22023';
  END IF;
  SELECT k INTO v_bad FROM jsonb_object_keys(p_deposit) AS k WHERE k <> ALL (v_keys) LIMIT 1;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'promote_agent_booking_to_deposit: deposit key % is not allowed', v_bad USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('book003:promote:' || p_restaurant_id::text || ':' || p_phone, 0));

  SELECT c.* INTO v_candidate
  FROM booking_requests c
  WHERE c.id = p_booking_id AND c.restaurant_id = p_restaurant_id AND c.phone = p_phone
    AND c.status = 'unverified' AND c.confirm_code = ANY (p_codes) AND c.verify_expires_at > p_at;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'refusal', jsonb_build_object('kind', 'not_promotable'));
  END IF;

  SELECT count(*) INTO v_held
  FROM booking_requests
  WHERE restaurant_id = p_restaurant_id AND phone = p_phone AND status IN ('pending', 'awaiting_deposit');
  IF v_held >= p_max_pending THEN
    RETURN jsonb_build_object('ok', false, 'refusal', jsonb_build_object('kind', 'pending_cap'));
  END IF;

  IF p_room IS NOT NULL THEN
    PERFORM public.booking_room_lock(p_restaurant_id, v_candidate.booking_date);
    v_refusal := public.booking_room_refusal(
      p_restaurant_id, v_candidate.booking_date, v_candidate.booking_time, v_candidate.party_size,
      p_room ->> 'period_key', (p_room ->> 'period_first')::time, (p_room ->> 'period_last')::time,
      (p_room ->> 'slot_limit')::int, (p_room ->> 'meal_limit')::int, (p_room ->> 'table_minutes')::int,
      v_candidate.replaces_booking_id
    );
    IF v_refusal IS NOT NULL THEN
      UPDATE booking_requests
         SET status = 'declined', decline_reason = 'full', decided_at = p_at, decided_by = NULL,
             verified_at = p_at, verified_wamid = p_wamid, confirm_code = NULL
       WHERE id = v_candidate.id AND status = 'unverified'
      RETURNING * INTO v_row;
      IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'refusal', jsonb_build_object('kind', 'not_promotable'));
      END IF;
      RETURN jsonb_build_object('ok', false, 'refusal', v_refusal, 'row', to_jsonb(v_row));
    END IF;
  END IF;

  UPDATE booking_requests
     SET status = 'awaiting_deposit', verified_at = p_at, verified_wamid = p_wamid, confirm_code = NULL
   WHERE id = v_candidate.id AND status = 'unverified'
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'refusal', jsonb_build_object('kind', 'not_promotable'));
  END IF;

  INSERT INTO booking_deposits (
    id, restaurant_id, booking_id, account_id, provider_code, provider_account_id, amount_minor, currency,
    status, hold_expires_at, link_token_hash
  ) VALUES (
    (p_deposit ->> 'id')::uuid, p_restaurant_id, v_row.id, (p_deposit ->> 'account_id')::uuid, p_deposit ->> 'provider_code',
    p_deposit ->> 'provider_account_id', (p_deposit ->> 'amount_minor')::int, p_deposit ->> 'currency',
    'awaiting', (p_deposit ->> 'hold_expires_at')::timestamptz, p_deposit ->> 'link_token_hash'
  ) RETURNING * INTO v_deposit;
  PERFORM public.booking_deposit_event(v_deposit, 'created', 'system', NULL, NULL);
  RETURN jsonb_build_object('ok', true, 'row', to_jsonb(v_row), 'deposit', to_jsonb(v_deposit));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.promote_agent_booking_to_deposit(uuid, text, uuid, text[], text, timestamptz, int, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.promote_agent_booking_to_deposit(uuid, text, uuid, text[], text, timestamptz, int, jsonb, jsonb) TO service_role;
