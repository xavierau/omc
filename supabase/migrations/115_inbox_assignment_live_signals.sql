-- INBOX-002 W1: conversation assignment and the PII-free live-signal table
-- (spec specs/2026-12-11-inbox-002-assignment-live-updates AC-1..AC-5, AC-8; plan D1-D3;
-- threat threats/2026-12-11-inbox-002-assignment-live-updates R1-R8). 109-114 are not edited.
--
--   * D1: inbox_conversations.assigned_user_id (+ assigned_at). A deleted auth user unassigns.
--   * D2 / R3 / R4: inbox_claim_conversation is the one gate in front of every staff send and of
--     "Assign to me": a conditional UPDATE that succeeds only when the conversation is unassigned or
--     already the actor's, taken under the conversation's row lock, so two parallel claims give one
--     winner. Zero rows = assigned to someone else (the app answers 409, sends nothing).
--   * R1 / R2: inbox_assign_conversation (reassign / unassign) is scoped by restaurant AND checks the
--     target is an admin|staff user_tenants row of the same restaurant in the same UPDATE.
--   * AC-5: list_inbox_conversations gains p_actor_user_id, the views 'mine' and 'unassigned' (open
--     conversations only, as every slice-1 view but 'resolved') and returns assigned_user_id.
--     The new parameter has a default, so the slice-1 app keeps working during the deploy.
--   * D3 / R6-R8: inbox_live_signals holds ONE row per conversation (conversation id, restaurant id,
--     kind, time; never text, phone, name or a message id), upserted by AFTER triggers on
--     inbox_messages and inbox_conversations, so web and worker writes both signal. Only restaurants
--     with the inbox switched on get rows. RLS on, one SELECT policy for authenticated users of the
--     restaurant, no write policy or grant; the table is in supabase_realtime so the browser hears
--     postgres_changes, which Realtime checks against that policy per subscriber.
--     Note: Supabase Realtime does not apply RLS to DELETE events. Signal rows are deleted only by the
--     cascade when retention deletes a conversation, so such an event carries a dead conversation id.
--
-- ROLLBACK: ALTER PUBLICATION supabase_realtime DROP TABLE inbox_live_signals; DROP TRIGGER
-- inbox_messages_live_signal ON inbox_messages; DROP TRIGGER inbox_conversations_live_signal ON
-- inbox_conversations; DROP FUNCTION inbox_messages_live_signal(), inbox_conversations_live_signal(),
-- inbox_emit_live_signal(UUID, UUID, TEXT), inbox_signal_rank(TEXT), inbox_claim_conversation(UUID, UUID, UUID),
-- inbox_assign_conversation(UUID, UUID, UUID); DROP TABLE inbox_live_signals; DROP FUNCTION
-- list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) and re-run its 110 definition with
-- its grants; ALTER TABLE inbox_conversations DROP COLUMN assigned_at, DROP COLUMN assigned_user_id.

-- ── 1. Assignee (D1) ─────────────────────────────────────────────────────────
ALTER TABLE inbox_conversations ADD COLUMN assigned_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE inbox_conversations ADD COLUMN assigned_at TIMESTAMPTZ;
CREATE INDEX idx_inbox_conversations_assignee
  ON inbox_conversations (restaurant_id, assigned_user_id) WHERE assigned_user_id IS NOT NULL;

-- ── 2. Claim (D2, R3, R4): Assign to me, and every staff send before the provider call ──
-- outcome: 'claimed' (was unassigned, now the actor's), 'already_mine', 'assigned_to_other'
-- (assignee_user_id = the holder; nothing written) or 'not_found' (not this restaurant's).
CREATE FUNCTION inbox_claim_conversation(p_restaurant_id UUID, p_conversation_id UUID, p_actor_user_id UUID)
RETURNS TABLE (outcome TEXT, assignee_user_id UUID, previous_user_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev UUID;
BEGIN
  SELECT c.assigned_user_id INTO v_prev FROM inbox_conversations c
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::TEXT, NULL::UUID, NULL::UUID;
    RETURN;
  END IF;

  UPDATE inbox_conversations c
     SET assigned_user_id = p_actor_user_id,
         assigned_at = CASE WHEN c.assigned_user_id IS NULL THEN now() ELSE c.assigned_at END
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id
     AND (c.assigned_user_id IS NULL OR c.assigned_user_id = p_actor_user_id);
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'assigned_to_other'::TEXT, v_prev, v_prev;
    RETURN;
  END IF;
  RETURN QUERY SELECT CASE WHEN v_prev IS NULL THEN 'claimed' ELSE 'already_mine' END, p_actor_user_id, v_prev;
END;
$$;

-- ── 3. Reassign / unassign (R1, R2) ──────────────────────────────────────────
-- p_target_user_id NULL = unassign. outcome: 'assigned' (changed), 'unchanged', 'invalid_target'
-- (not an admin|staff user of this restaurant; nothing written) or 'not_found'.
CREATE FUNCTION inbox_assign_conversation(p_restaurant_id UUID, p_conversation_id UUID, p_target_user_id UUID)
RETURNS TABLE (outcome TEXT, previous_user_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev UUID;
BEGIN
  SELECT c.assigned_user_id INTO v_prev FROM inbox_conversations c
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::TEXT, NULL::UUID;
    RETURN;
  END IF;

  UPDATE inbox_conversations c
     SET assigned_user_id = p_target_user_id,
         assigned_at = CASE WHEN p_target_user_id IS NULL THEN NULL
                            WHEN c.assigned_user_id IS NOT DISTINCT FROM p_target_user_id THEN c.assigned_at
                            ELSE now() END
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id
     AND (p_target_user_id IS NULL OR EXISTS (
           SELECT 1 FROM user_tenants ut
            WHERE ut.user_id = p_target_user_id AND ut.restaurant_id = p_restaurant_id
              AND ut.role IN ('admin', 'staff')));
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid_target'::TEXT, v_prev;
    RETURN;
  END IF;
  RETURN QUERY SELECT CASE WHEN v_prev IS NOT DISTINCT FROM p_target_user_id THEN 'unchanged' ELSE 'assigned' END, v_prev;
END;
$$;

-- ── 4. List with Mine / Unassigned (AC-5) ────────────────────────────────────
-- Same body as 110 plus assigned_user_id and the two views. The return type changes, so DROP first.
DROP FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT);
CREATE FUNCTION list_inbox_conversations(
  p_restaurant_id UUID,
  p_view TEXT,
  p_before_at TIMESTAMPTZ,
  p_before_id UUID,
  p_limit INT,
  p_actor_user_id UUID DEFAULT NULL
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
  last_body_purged_at TIMESTAMPTZ,
  assigned_user_id UUID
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
         lm.body_ciphertext, lm.body_key_id, lm.body_purged_at,
         c.assigned_user_id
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
           WHEN 'mine' THEN c.resolved_at IS NULL AND p_actor_user_id IS NOT NULL
                AND c.assigned_user_id = p_actor_user_id
           WHEN 'unassigned' THEN c.resolved_at IS NULL AND c.assigned_user_id IS NULL
           ELSE FALSE
         END
   ORDER BY c.last_message_at DESC, c.id DESC
   LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$;

-- ── 5. Live signals (D3, R6, R7, R8) ─────────────────────────────────────────
CREATE TABLE inbox_live_signals (
  conversation_id UUID PRIMARY KEY,
  restaurant_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'status', 'assignment', 'state')),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inbox_live_signals_conversation_fk FOREIGN KEY (conversation_id, restaurant_id)
    REFERENCES inbox_conversations (id, restaurant_id) ON DELETE CASCADE
);

ALTER TABLE inbox_live_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inbox_live_signals FROM PUBLIC, anon, authenticated, service_role;
-- Realtime needs SELECT to check the policy for a subscriber; no write privilege for any API role.
GRANT SELECT ON inbox_live_signals TO authenticated, service_role;
CREATE POLICY inbox_live_signals_select ON inbox_live_signals
  FOR SELECT TO authenticated
  USING (restaurant_id IN (SELECT user_restaurant_ids()));

-- Several writes in one transaction keep the most telling kind; a later transaction always overwrites.
CREATE FUNCTION inbox_signal_rank(p_kind TEXT)
RETURNS INT
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE p_kind WHEN 'assignment' THEN 4 WHEN 'message' THEN 3 WHEN 'status' THEN 2 ELSE 1 END;
$$;

CREATE FUNCTION inbox_emit_live_signal(p_restaurant_id UUID, p_conversation_id UUID, p_kind TEXT)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  INSERT INTO inbox_live_signals AS s (conversation_id, restaurant_id, kind, changed_at)
  SELECT p_conversation_id, p_restaurant_id, p_kind, now()
   WHERE EXISTS (SELECT 1 FROM inbox_enabled_restaurants e WHERE e.restaurant_id = p_restaurant_id)
  ON CONFLICT (conversation_id) DO UPDATE
     SET kind = CASE WHEN s.changed_at = EXCLUDED.changed_at
                      AND inbox_signal_rank(s.kind) > inbox_signal_rank(EXCLUDED.kind)
                     THEN s.kind ELSE EXCLUDED.kind END,
         changed_at = EXCLUDED.changed_at;
$$;

-- A new message (inbound, bot, staff) → 'message'; a delivery status change → 'status'.
CREATE FUNCTION inbox_messages_live_signal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM inbox_emit_live_signal(NEW.restaurant_id, NEW.conversation_id, 'message');
  ELSIF NEW.status IS DISTINCT FROM OLD.status OR NEW.status_error IS DISTINCT FROM OLD.status_error THEN
    PERFORM inbox_emit_live_signal(NEW.restaurant_id, NEW.conversation_id, 'status');
  END IF;
  RETURN NULL;
END;
$$;

-- Assignee change → 'assignment'. A last-message move is already signalled by the message trigger.
-- Resolve/reopen, handover, unread (mark read) or name changes → 'state'.
CREATE FUNCTION inbox_conversations_live_signal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM inbox_emit_live_signal(NEW.restaurant_id, NEW.id, 'state');
  ELSIF NEW.assigned_user_id IS DISTINCT FROM OLD.assigned_user_id THEN
    PERFORM inbox_emit_live_signal(NEW.restaurant_id, NEW.id, 'assignment');
  ELSIF NEW.last_message_id IS DISTINCT FROM OLD.last_message_id THEN
    NULL;
  ELSIF NEW.resolved_at IS DISTINCT FROM OLD.resolved_at OR NEW.handoff_at IS DISTINCT FROM OLD.handoff_at
     OR NEW.unread_count IS DISTINCT FROM OLD.unread_count OR NEW.contact_name IS DISTINCT FROM OLD.contact_name THEN
    PERFORM inbox_emit_live_signal(NEW.restaurant_id, NEW.id, 'state');
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER inbox_messages_live_signal
  AFTER INSERT OR UPDATE OF status, status_error ON inbox_messages
  FOR EACH ROW EXECUTE FUNCTION inbox_messages_live_signal();
CREATE TRIGGER inbox_conversations_live_signal
  AFTER INSERT OR UPDATE OF assigned_user_id, last_message_id, resolved_at, handoff_at, unread_count, contact_name
  ON inbox_conversations
  FOR EACH ROW EXECUTE FUNCTION inbox_conversations_live_signal();

ALTER PUBLICATION supabase_realtime ADD TABLE inbox_live_signals;

-- ── 6. Grants: service role only for the callable functions ──────────────────
REVOKE ALL ON FUNCTION inbox_claim_conversation(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_assign_conversation(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_signal_rank(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_emit_live_signal(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_messages_live_signal() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_conversations_live_signal() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION inbox_claim_conversation(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_assign_conversation(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) TO service_role;
