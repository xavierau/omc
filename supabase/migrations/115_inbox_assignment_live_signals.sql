-- INBOX-002 W1: conversation assignment and the PII-free live-signal table
-- (spec specs/2026-12-11-inbox-002-assignment-live-updates AC-1..AC-5, AC-8; plan D1-D3;
-- threat threats/2026-12-11-inbox-002-assignment-live-updates R1-R8). 109-114 are not edited.
--
--   * D1: inbox_conversations.assigned_user_id (+ assigned_at). A deleted auth user unassigns.
--   * D2 / R3 / R4: inbox_claim_conversation is the one gate in front of every staff send and of
--     "Assign to me", decided under the conversation's row lock, so two parallel claims give one
--     winner. A send (p_for_send) claims only an open conversation that is unassigned or already the
--     actor's. Assign to me is a compare-and-set on the assignee the user saw (p_expected_user_id,
--     spec AC-1 take-over, AC-4): it also wins when the holder is still that user. Otherwise
--     'assigned_to_other' names the holder (the app answers 409, sends nothing).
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
--     Supabase Realtime does not apply RLS to DELETE events, and they carry the old primary key
--     (REPLICA IDENTITY DEFAULT). So the primary key is a random surrogate id: a DELETE event (only the
--     cascade when retention deletes a conversation) carries no conversation or restaurant id.
--   * Lock order (code review PR #281 F1): every writer takes the conversation row before the
--     conversation's signal row. finish_inbox_staff_send and finish_inbox_retry (112) updated the
--     message (its trigger takes the signal row) before the conversation, which deadlocked against
--     mark read, inbound, claim and assign; they are replaced below with the conversation locked first.
--   * discard_inbox_staff_send removes a pending staff message whose send was refused by the claim
--     (F4: the claim runs after the pending row exists, so a refused send leaves nothing behind).
--
-- ROLLBACK: ALTER PUBLICATION supabase_realtime DROP TABLE inbox_live_signals; DROP TRIGGER
-- inbox_messages_live_signal ON inbox_messages; DROP TRIGGER inbox_conversations_live_signal ON
-- inbox_conversations; DROP FUNCTION inbox_messages_live_signal(), inbox_conversations_live_signal(),
-- inbox_emit_live_signal(UUID, UUID, TEXT), inbox_signal_rank(TEXT),
-- inbox_claim_conversation(UUID, UUID, UUID, UUID, BOOLEAN), inbox_assign_conversation(UUID, UUID, UUID),
-- discard_inbox_staff_send(UUID, UUID); re-run the 112 bodies of finish_inbox_staff_send and
-- finish_inbox_retry (grants are kept by CREATE OR REPLACE); DROP TABLE inbox_live_signals; DROP FUNCTION
-- list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) and re-run its 110 definition with
-- its grants; ALTER TABLE inbox_conversations DROP COLUMN assigned_at, DROP COLUMN assigned_user_id.

-- ── 1. Assignee (D1) ─────────────────────────────────────────────────────────
ALTER TABLE inbox_conversations ADD COLUMN assigned_user_id UUID NULL REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE inbox_conversations ADD COLUMN assigned_at TIMESTAMPTZ;
CREATE INDEX idx_inbox_conversations_assignee
  ON inbox_conversations (restaurant_id, assigned_user_id) WHERE assigned_user_id IS NOT NULL;

-- ── 2. Claim (D2, R3, R4): Assign to me (with take-over), and every staff send before the provider call ──
-- p_expected_user_id: the assignee the user saw (NULL = unassigned); a send passes NULL.
-- p_for_send: the claim of a staff send, which also needs the conversation open (slice-1 AC-9).
-- outcome: 'claimed' (was unassigned), 'taken_over' (was p_expected_user_id; previous_user_id = them),
-- 'already_mine', 'assigned_to_other' (assignee_user_id = the holder), 'resolved' (send only) or
-- 'not_found' (not this restaurant's). Only 'claimed' and 'taken_over' write.
CREATE FUNCTION inbox_claim_conversation(
  p_restaurant_id UUID,
  p_conversation_id UUID,
  p_actor_user_id UUID,
  p_expected_user_id UUID,
  p_for_send BOOLEAN
) RETURNS TABLE (outcome TEXT, assignee_user_id UUID, previous_user_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev UUID;
  v_resolved TIMESTAMPTZ;
BEGIN
  SELECT c.assigned_user_id, c.resolved_at INTO v_prev, v_resolved FROM inbox_conversations c
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::TEXT, NULL::UUID, NULL::UUID;
    RETURN;
  END IF;
  IF p_for_send AND v_resolved IS NOT NULL THEN
    RETURN QUERY SELECT 'resolved'::TEXT, v_prev, v_prev;
    RETURN;
  END IF;
  IF v_prev = p_actor_user_id THEN
    RETURN QUERY SELECT 'already_mine'::TEXT, v_prev, v_prev;
    RETURN;
  END IF;
  IF v_prev IS NOT NULL AND (p_for_send OR v_prev IS DISTINCT FROM p_expected_user_id) THEN
    RETURN QUERY SELECT 'assigned_to_other'::TEXT, v_prev, v_prev;
    RETURN;
  END IF;

  UPDATE inbox_conversations c
     SET assigned_user_id = p_actor_user_id, assigned_at = now()
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id;
  RETURN QUERY SELECT CASE WHEN v_prev IS NULL THEN 'claimed' ELSE 'taken_over' END, p_actor_user_id, v_prev;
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
-- id: a random surrogate, so a Realtime DELETE event (old primary key only) names no conversation (R6, R7).
CREATE TABLE inbox_live_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL,
  restaurant_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('message', 'status', 'assignment', 'state')),
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inbox_live_signals_conversation_key UNIQUE (conversation_id),
  CONSTRAINT inbox_live_signals_conversation_fk FOREIGN KEY (conversation_id, restaurant_id)
    REFERENCES inbox_conversations (id, restaurant_id) ON DELETE CASCADE
);
ALTER TABLE inbox_live_signals REPLICA IDENTITY DEFAULT;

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

-- ── 6. Lock order: conversation row before the signal row (code review PR #281 F1) ──
-- The 112 bodies, with the conversation locked before the message UPDATE whose trigger takes the
-- signal row. Same signatures; CREATE OR REPLACE keeps their grants (service_role only).
CREATE OR REPLACE FUNCTION finish_inbox_staff_send(
  p_restaurant_id UUID,
  p_message_id UUID,
  p_status TEXT,
  p_provider_message_id TEXT,
  p_status_error TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv UUID;
BEGIN
  IF p_status NOT IN ('sent', 'failed') OR (p_status = 'sent' AND p_provider_message_id IS NULL) THEN
    RAISE EXCEPTION 'finish_inbox_staff_send: sent needs a provider id; status must be sent or failed' USING ERRCODE = '22023';
  END IF;
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM inbox_status_lock(p_restaurant_id, p_provider_message_id);
  END IF;
  SELECT m.conversation_id INTO v_conv FROM inbox_messages m
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id;
  IF v_conv IS NULL THEN
    RETURN FALSE;
  END IF;
  PERFORM 1 FROM inbox_conversations c WHERE c.id = v_conv AND c.restaurant_id = p_restaurant_id FOR UPDATE;

  UPDATE inbox_messages m
     SET status = p_status,
         provider_message_id = p_provider_message_id,
         status_error = CASE WHEN p_status = 'failed' THEN p_status_error END
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
     AND m.kind = 'out' AND NOT m.automated AND m.status = 'pending';
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM inbox_apply_parked_status(p_restaurant_id, p_message_id, p_provider_message_id);
  END IF;
  IF p_status = 'sent' THEN
    UPDATE inbox_conversations c
       SET handoff_at = now(), handoff_reason = 'staff_reply'
     WHERE c.id = v_conv AND c.restaurant_id = p_restaurant_id AND c.handoff_at IS NULL;
  END IF;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION finish_inbox_retry(
  p_restaurant_id UUID,
  p_message_id UUID,
  p_claimed_at TIMESTAMPTZ,
  p_status TEXT,
  p_provider_message_id TEXT,
  p_status_error TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv UUID;
BEGIN
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM inbox_status_lock(p_restaurant_id, p_provider_message_id);
  END IF;
  SELECT m.conversation_id INTO v_conv FROM inbox_messages m
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id;
  IF v_conv IS NULL THEN
    RETURN FALSE;
  END IF;
  PERFORM 1 FROM inbox_conversations c WHERE c.id = v_conv AND c.restaurant_id = p_restaurant_id FOR UPDATE;

  UPDATE inbox_messages m
     SET status = p_status,
         provider_message_id = COALESCE(p_provider_message_id, m.provider_message_id),
         status_error = CASE WHEN p_status = 'failed' THEN COALESCE(p_status_error, m.status_error) END,
         retry_claimed_at = NULL
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
     AND m.retry_claimed_at = p_claimed_at AND p_status IN ('sent', 'failed');
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM inbox_apply_parked_status(p_restaurant_id, p_message_id, p_provider_message_id);
  END IF;
  IF p_status = 'sent' THEN
    UPDATE inbox_conversations c
       SET handoff_at = now(), handoff_reason = 'staff_reply'
     WHERE c.id = v_conv AND c.restaurant_id = p_restaurant_id AND c.handoff_at IS NULL;
  END IF;
  RETURN TRUE;
END;
$$;

-- ── 7. Discard a pending staff send the claim refused (code review PR #281 F4) ──
-- Only a pending, provider-less staff message of this restaurant goes; FALSE otherwise. The
-- conversation's last-message pointer moves back to the newest remaining message, and a 'message'
-- signal tells open screens to refetch (the bubble disappears).
CREATE FUNCTION discard_inbox_staff_send(p_restaurant_id UUID, p_message_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv UUID;
  v_last_id UUID;
  v_last_at TIMESTAMPTZ;
BEGIN
  SELECT m.conversation_id INTO v_conv FROM inbox_messages m
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id;
  IF v_conv IS NULL THEN
    RETURN FALSE;
  END IF;
  PERFORM 1 FROM inbox_conversations c WHERE c.id = v_conv AND c.restaurant_id = p_restaurant_id FOR UPDATE;

  DELETE FROM inbox_messages m
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
     AND m.kind = 'out' AND NOT m.automated AND m.status = 'pending' AND m.provider_message_id IS NULL;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;
  SELECT m.id, m.sent_at INTO v_last_id, v_last_at FROM inbox_messages m
   WHERE m.conversation_id = v_conv AND m.restaurant_id = p_restaurant_id
   ORDER BY m.sent_at DESC, m.arrival_seq DESC LIMIT 1;
  UPDATE inbox_conversations c
     SET last_message_id = v_last_id, last_message_at = COALESCE(v_last_at, c.created_at)
   WHERE c.id = v_conv AND c.restaurant_id = p_restaurant_id AND c.last_message_id = p_message_id;
  PERFORM inbox_emit_live_signal(p_restaurant_id, v_conv, 'message');
  RETURN TRUE;
END;
$$;

-- ── 8. Grants: service role only for the callable functions ──────────────────
REVOKE ALL ON FUNCTION inbox_claim_conversation(UUID, UUID, UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION discard_inbox_staff_send(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_assign_conversation(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_signal_rank(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_emit_live_signal(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_messages_live_signal() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_conversations_live_signal() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION inbox_claim_conversation(UUID, UUID, UUID, UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION discard_inbox_staff_send(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_assign_conversation(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) TO service_role;
