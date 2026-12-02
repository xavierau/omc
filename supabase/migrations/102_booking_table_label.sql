-- BOOK-022 (owner 2026-12-02, ruling 1b; spec specs/2026-12-02-book-022-calendar-day-view-table):
-- a free-text Table on any booking ("T1", "T1+T2", "Bar 2"). Staff write it;
-- it is never shown to the guest on any channel.
--
-- - NULL = no table. The app trims it and stores '' as NULL (cleared).
-- - At most 20 characters, here as well as in the app.
-- - No table list, no seats, no history (spec: Out of scope / Not handled).
-- - Confirming a change request keeps the original's table (confirm_booking_change below, review finding 1).
-- - Not in the 095 edit_version trigger's list, so a table change never
--   makes an open edit form stale and never moves edit_version.
--
-- Additive; apply AFTER 099–101 and BEFORE deploying the BOOK-022 code: the
-- dashboard reads (STAFF_COLUMNS) select the column. The old code never
-- reads it, so applying 102 first changes nothing for it.

ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS table_label text NULL;

ALTER TABLE booking_requests DROP CONSTRAINT IF EXISTS booking_requests_table_label_length;
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_table_label_length CHECK (char_length(table_label) <= 20);

COMMENT ON COLUMN booking_requests.table_label IS
  'BOOK-022: staff-only free-text table (trimmed, <= 20 chars, NULL = none). Never in a guest-facing read.';

-- A change request (a new row with replaces_booking_id, AGENT-003 / 085) is
-- inserted without a table. confirm_booking_change confirms it and cancels the
-- original, so without this the table would stay on the cancelled row (review
-- finding 1, ruling: COALESCE(change.table_label, original.table_label)).
-- Redefined from 085 with the same signature, grants and behaviour; the only
-- change is the table_label line in the first UPDATE.
CREATE OR REPLACE FUNCTION public.confirm_booking_change(
  p_id uuid,
  p_restaurant_id uuid,
  p_decided_by uuid,
  p_decided_at timestamptz
) RETURNS SETOF booking_requests AS $$
DECLARE
  v_change booking_requests;
BEGIN
  UPDATE booking_requests c
     SET status = 'confirmed', decided_by = p_decided_by, decided_at = p_decided_at, decline_reason = NULL,
         table_label = COALESCE(c.table_label, (
           SELECT o.table_label FROM booking_requests o
            WHERE o.id = c.replaces_booking_id AND o.restaurant_id = p_restaurant_id))
   WHERE id = p_id
     AND restaurant_id = p_restaurant_id
     AND status = 'pending'
     AND replaces_booking_id IS NOT NULL
  RETURNING * INTO v_change;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE booking_requests
     SET status = 'cancelled', cancelled_by = 'change', cancelled_at = p_decided_at
   WHERE id = v_change.replaces_booking_id
     AND restaurant_id = p_restaurant_id
     AND status IN ('pending', 'confirmed');

  RETURN NEXT v_change;
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON FUNCTION public.confirm_booking_change(uuid, uuid, uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_booking_change(uuid, uuid, uuid, timestamptz) TO service_role;
