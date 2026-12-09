-- INBOX-001 W2: the staff inbox's read side and the atomic retry claim
-- (spec specs/2026-12-09-inbox-001-operator-inbox AC-5..AC-9, threat threats/2026-12-09-inbox-001-operator-inbox
-- R1, R13, R14). Additive only: two functions for the list and the badge, two for retry, one partial index.
-- Migration 109 is not edited (already applied to a shared local stack).
--
--   * list_inbox_conversations: one page of a restaurant's conversations by last message (keyset on
--     last_message_at, id), filtered by view in SQL. Reads the denormalised conversation row, its ONE
--     last message by primary key, one EXISTS on the failed-message partial index, and the member by
--     (restaurant_id, phone). No per-row message scan (R13). restaurant_id is in every WHERE (R1).
--   * inbox_unread_total: the sidebar badge, one SUM over the restaurant's conversations.
--   * claim_inbox_retry: one conditional UPDATE, so a double click or two tabs claim a failed staff
--     message once and make one provider call (R14). A claim older than 2 minutes (a crashed request)
--     can be taken again.
--   * finish_inbox_retry: writes the retry's result and releases the claim, only for the claimant.
--
-- ROLLBACK: DROP FUNCTION the four functions below; DROP INDEX idx_inbox_messages_failed_staff.

CREATE INDEX idx_inbox_messages_failed_staff
  ON inbox_messages (conversation_id)
  WHERE status = 'failed' AND NOT automated;

CREATE FUNCTION list_inbox_conversations(
  p_restaurant_id UUID,
  p_view TEXT,
  p_before_at TIMESTAMPTZ,
  p_before_id UUID,
  p_limit INT
) RETURNS TABLE (
  id UUID,
  phone_e164 TEXT,
  contact_name TEXT,
  unread_count INT,
  last_message_at TIMESTAMPTZ,
  last_inbound_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  handoff_at TIMESTAMPTZ,
  handoff_reason TEXT,
  has_failed BOOLEAN,
  member_id UUID,
  member_name TEXT,
  last_kind TEXT,
  last_automated BOOLEAN,
  last_message_type TEXT,
  last_status TEXT,
  last_template_name TEXT,
  last_body_ciphertext TEXT,
  last_body_key_id TEXT,
  last_body_purged_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.phone_e164, c.contact_name, c.unread_count, c.last_message_at, c.last_inbound_at,
         c.resolved_at, c.handoff_at, c.handoff_reason,
         EXISTS (SELECT 1 FROM inbox_messages f
                  WHERE f.conversation_id = c.id AND f.restaurant_id = c.restaurant_id
                    AND f.status = 'failed' AND NOT f.automated) AS has_failed,
         mb.id, mb.name,
         lm.kind, lm.automated, lm.message_type, lm.status, lm.template_name,
         lm.body_ciphertext, lm.body_key_id, lm.body_purged_at
    FROM inbox_conversations c
    LEFT JOIN inbox_messages lm ON lm.id = c.last_message_id AND lm.restaurant_id = c.restaurant_id
    LEFT JOIN members mb ON mb.restaurant_id = c.restaurant_id AND mb.phone = c.phone_e164
   WHERE c.restaurant_id = p_restaurant_id
     AND (p_before_at IS NULL OR (c.last_message_at, c.id) < (p_before_at, p_before_id))
     AND CASE p_view
           WHEN 'open' THEN c.resolved_at IS NULL
           WHEN 'awaiting_staff' THEN c.resolved_at IS NULL AND c.handoff_at IS NOT NULL
           WHEN 'window_closed' THEN c.resolved_at IS NULL
                AND (c.last_inbound_at IS NULL OR c.last_inbound_at <= now() - interval '24 hours')
           WHEN 'failed' THEN c.resolved_at IS NULL AND EXISTS (
                SELECT 1 FROM inbox_messages f
                 WHERE f.conversation_id = c.id AND f.restaurant_id = c.restaurant_id
                   AND f.status = 'failed' AND NOT f.automated)
           WHEN 'resolved' THEN c.resolved_at IS NOT NULL
           ELSE FALSE
         END
   ORDER BY c.last_message_at DESC, c.id DESC
   LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$;

CREATE FUNCTION inbox_unread_total(p_restaurant_id UUID)
RETURNS INT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(SUM(c.unread_count), 0)::INT FROM inbox_conversations c WHERE c.restaurant_id = p_restaurant_id;
$$;

-- Returns the claimed message (with its conversation's phone), or no row when the message is not a
-- failed staff message of this restaurant's conversation, or another request holds the claim.
CREATE FUNCTION claim_inbox_retry(p_restaurant_id UUID, p_conversation_id UUID, p_message_id UUID)
RETURNS TABLE (message_id UUID, claimed_at TIMESTAMPTZ, message_type TEXT, body_ciphertext TEXT,
               body_key_id TEXT, template_name TEXT, phone_e164 TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH claimed AS (
    UPDATE inbox_messages m
       SET retry_claimed_at = clock_timestamp()
     WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id AND m.conversation_id = p_conversation_id
       AND m.kind = 'out' AND NOT m.automated AND m.status = 'failed'
       AND (m.retry_claimed_at IS NULL OR m.retry_claimed_at < now() - interval '2 minutes')
    RETURNING m.id, m.retry_claimed_at, m.message_type, m.body_ciphertext, m.body_key_id, m.template_name, m.conversation_id
  )
  SELECT k.id, k.retry_claimed_at, k.message_type, k.body_ciphertext, k.body_key_id, k.template_name, c.phone_e164
    FROM claimed k
    JOIN inbox_conversations c ON c.id = k.conversation_id AND c.restaurant_id = p_restaurant_id;
$$;

-- p_status 'sent' (with the new provider id) or 'failed' (with the new error, or the old one kept when NULL);
-- releases the claim either way.
-- FALSE when the caller no longer holds the claim (it was taken over after going stale).
CREATE FUNCTION finish_inbox_retry(
  p_restaurant_id UUID,
  p_message_id UUID,
  p_claimed_at TIMESTAMPTZ,
  p_status TEXT,
  p_provider_message_id TEXT,
  p_status_error TEXT
) RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH done AS (
    UPDATE inbox_messages m
       SET status = p_status,
           provider_message_id = COALESCE(p_provider_message_id, m.provider_message_id),
           status_error = CASE WHEN p_status = 'failed' THEN COALESCE(p_status_error, m.status_error) END,
           retry_claimed_at = NULL
     WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
       AND m.retry_claimed_at = p_claimed_at AND p_status IN ('sent', 'failed')
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM done);
$$;

REVOKE ALL ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_unread_total(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_inbox_retry(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finish_inbox_retry(UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_unread_total(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION claim_inbox_retry(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION finish_inbox_retry(UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT) TO service_role;
