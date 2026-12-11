-- INBOX-001 W2e (code review r2 #4): the sidebar's unread total counts only conversations that are not
-- resolved. Resolving keeps a conversation's unread_count (reopening brings its unread back), so the
-- total filters on resolved_at instead. A later inbound on a resolved conversation reopens it
-- (record_inbox_inbound, 109), so it counts again from then on.
--
-- ROLLBACK: re-run the inbox_unread_total definition in 110_inbox_staff_read.sql (CREATE OR REPLACE
-- without the resolved_at filter). Grants are unchanged either way.

CREATE OR REPLACE FUNCTION inbox_unread_total(p_restaurant_id UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(SUM(c.unread_count), 0)::INT
    FROM inbox_conversations c
   WHERE c.restaurant_id = p_restaurant_id
     AND c.resolved_at IS NULL;
$$;

REVOKE ALL ON FUNCTION inbox_unread_total(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inbox_unread_total(UUID) TO service_role;
