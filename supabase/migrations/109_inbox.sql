-- INBOX-001 W1: the restaurant WhatsApp inbox's storage
-- (spec specs/2026-12-09-inbox-001-operator-inbox, threat threats/2026-12-09-inbox-001-operator-inbox
-- R2, R3, R4, R5, R6, R12). Ported from ebclub EB-020 (128_inbox.sql), rekeyed for multi-tenancy.
--
--   * One conversation per (restaurant_id, phone_e164). The same diner writing to two restaurants
--     has two conversations (R2). Members are joined on phone at read time, so a non-member has a
--     conversation too (F5).
--   * A message carries its conversation's restaurant_id, enforced by the composite FK
--     (conversation_id, restaurant_id) → inbox_conversations (id, restaurant_id): a message whose
--     restaurant differs from its conversation's cannot be written (R2).
--   * Dedupe is per restaurant: UNIQUE (restaurant_id, provider_message_id) (R4).
--   * Bodies are AES-256-GCM ciphertext written by the app (src/domain/inbox/inbox-keyring.ts) with
--     the key id beside them. No plaintext body, preview or caption column exists (R3).
--   * RLS on, no policies; anon/authenticated hold nothing; only service_role reads and writes (R2,
--     the 082/083 pattern). Every writer that must be atomic is a SECURITY DEFINER function with a
--     pinned search_path, executable by service_role only, and takes restaurant_id (R1).
--   * Handover (O1): handoff_at set = "awaiting staff"; the webhook sends no reply while it is set.
--     Resolving clears it (and the agent's own silence row); a later inbound on a resolved
--     conversation reopens it with handover cleared (F2).
--   * Retention (R12): run_inbox_prune nulls inbox bodies after p_body_days, deletes conversations
--     p_conversation_months after their last message, and nulls whatsapp_messages.content_preview and
--     its raw payload columns after p_body_days (status and metadata kept).
--
-- ROLLBACK: DROP FUNCTION the nine functions below, then DROP TABLE inbox_messages, inbox_conversations.
-- Destroys stored inbox messages. The whatsapp_messages purge is not reversible (by design).

-- ── 1. Tables ────────────────────────────────────────────────────────────────
CREATE TABLE inbox_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  phone_e164 TEXT NOT NULL CHECK (phone_e164 ~ '^\+[0-9]{8,15}$'),
  contact_name TEXT CHECK (char_length(contact_name) <= 128),
  unread_count INT NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  -- Denormalised pointer for the list query (R13); no FK, so a cascade never has to update it.
  last_message_id UUID,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_inbound_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolved_by_user_id UUID,            -- auth.users.id; not FK'd (cross-schema, as 044/046/048)
  handoff_at TIMESTAMPTZ,
  handoff_reason TEXT CHECK (handoff_reason IN ('agent', 'keyword', 'staff_reply')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT inbox_conversations_restaurant_phone_key UNIQUE (restaurant_id, phone_e164),
  CONSTRAINT inbox_conversations_id_restaurant_key UNIQUE (id, restaurant_id),
  CONSTRAINT inbox_conversations_handoff_pair CHECK ((handoff_at IS NULL) = (handoff_reason IS NULL))
);
CREATE INDEX idx_inbox_conversations_list ON inbox_conversations (restaurant_id, last_message_at DESC, id);
CREATE INDEX idx_inbox_conversations_retention ON inbox_conversations (last_message_at);

CREATE TABLE inbox_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL,
  conversation_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('in', 'out')),
  -- out only: true = the bot or a system send (mirrored by the port decorator), false = staff.
  automated BOOLEAN NOT NULL DEFAULT false,
  message_type TEXT NOT NULL CHECK (char_length(message_type) BETWEEN 1 AND 32),
  body_ciphertext TEXT,
  body_key_id TEXT,
  body_purged_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ NOT NULL,
  provider_message_id TEXT,
  status TEXT CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'failed')),
  status_error TEXT CHECK (char_length(status_error) <= 200),
  author_user_id UUID,                 -- staff sender (W2); auth.users.id, not FK'd
  template_name TEXT,
  retry_claimed_at TIMESTAMPTZ,        -- W2's atomic retry claim (R14)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Arrival order for mark-read: drawn after the writer holds the conversation row lock.
  arrival_seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  CONSTRAINT inbox_messages_conversation_fk FOREIGN KEY (conversation_id, restaurant_id)
    REFERENCES inbox_conversations (id, restaurant_id) ON DELETE CASCADE,
  CONSTRAINT inbox_messages_restaurant_provider_key UNIQUE (restaurant_id, provider_message_id),
  CONSTRAINT inbox_messages_body_key_pair CHECK ((body_ciphertext IS NULL) = (body_key_id IS NULL)),
  CONSTRAINT inbox_messages_status_by_kind CHECK ((kind = 'in') = (status IS NULL)),
  CONSTRAINT inbox_messages_automated_out CHECK (kind = 'out' OR NOT automated),
  CONSTRAINT inbox_messages_author_staff CHECK (author_user_id IS NULL OR (kind = 'out' AND NOT automated))
);
CREATE INDEX idx_inbox_messages_thread ON inbox_messages (conversation_id, sent_at DESC, id);
CREATE INDEX idx_inbox_messages_body_due ON inbox_messages (sent_at) WHERE body_purged_at IS NULL;

ALTER TABLE inbox_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inbox_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inbox_conversations, inbox_messages FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON inbox_conversations, inbox_messages TO service_role;

-- ── 2. Shared helper: move the last-message pointer forward only ─────────────
CREATE FUNCTION inbox_touch_last_message(p_conversation_id UUID, p_message_id UUID, p_sent_at TIMESTAMPTZ)
RETURNS VOID
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  UPDATE inbox_conversations c
     SET last_message_id = CASE WHEN c.last_message_id IS NULL OR p_sent_at >= c.last_message_at
                                THEN p_message_id ELSE c.last_message_id END,
         last_message_at = GREATEST(c.last_message_at, p_sent_at)
   WHERE c.id = p_conversation_id;
$$;

-- ── 3. Inbound ingest (R4) ───────────────────────────────────────────────────
-- One call per inbound message. The conversation upsert takes the row lock, so two parallel first
-- messages from one phone make one conversation and the counters never race. A repeated
-- (restaurant, provider_message_id) is a no-op that reports duplicate. A future time is clamped to
-- now; the conversation's timestamps only move forward. An inbound on a RESOLVED conversation
-- reopens it with handover cleared (F2).
CREATE FUNCTION record_inbox_inbound(
  p_restaurant_id UUID,
  p_phone_e164 TEXT,
  p_contact_name TEXT,
  p_provider_message_id TEXT,
  p_sent_at TIMESTAMPTZ,
  p_message_type TEXT,
  p_body_ciphertext TEXT,
  p_body_key_id TEXT
) RETURNS TABLE (conversation_id UUID, message_id UUID, duplicate BOOLEAN, handoff_active BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_at TIMESTAMPTZ := LEAST(p_sent_at, now());
  v_conv UUID;
  v_msg UUID;
  v_handoff BOOLEAN;
BEGIN
  INSERT INTO inbox_conversations AS c (restaurant_id, phone_e164, contact_name, last_message_at)
  VALUES (p_restaurant_id, p_phone_e164, p_contact_name, v_at)
  ON CONFLICT (restaurant_id, phone_e164)
  DO UPDATE SET contact_name = COALESCE(EXCLUDED.contact_name, c.contact_name)
  RETURNING c.id INTO v_conv;

  INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, message_type,
                              body_ciphertext, body_key_id, sent_at, provider_message_id)
  VALUES (p_restaurant_id, v_conv, 'in', p_message_type, p_body_ciphertext, p_body_key_id, v_at, p_provider_message_id)
  ON CONFLICT (restaurant_id, provider_message_id) DO NOTHING
  RETURNING id INTO v_msg;

  IF v_msg IS NULL THEN
    SELECT c.handoff_at IS NOT NULL INTO v_handoff FROM inbox_conversations c WHERE c.id = v_conv;
    RETURN QUERY
      SELECT v_conv, m.id, TRUE, v_handoff FROM inbox_messages m
       WHERE m.restaurant_id = p_restaurant_id AND m.provider_message_id = p_provider_message_id;
    RETURN;
  END IF;

  UPDATE inbox_conversations c
     SET unread_count = c.unread_count + 1,
         last_message_id = CASE WHEN c.last_message_id IS NULL OR v_at >= c.last_message_at
                                THEN v_msg ELSE c.last_message_id END,
         last_message_at = GREATEST(c.last_message_at, v_at),
         last_inbound_at = GREATEST(c.last_inbound_at, v_at),
         resolved_at = NULL,
         resolved_by_user_id = NULL,
         handoff_at = CASE WHEN c.resolved_at IS NULL THEN c.handoff_at END,
         handoff_reason = CASE WHEN c.resolved_at IS NULL THEN c.handoff_reason END
   WHERE c.id = v_conv
  RETURNING c.handoff_at IS NOT NULL INTO v_handoff;

  RETURN QUERY SELECT v_conv, v_msg, FALSE, v_handoff;
END;
$$;

-- ── 4. Automated outbound (R9) ───────────────────────────────────────────────
-- A bot/system send that succeeded (kind 'out', automated). Creates the conversation when the phone
-- has none yet (a campaign to a diner who never wrote). Never touches unread or handover. A repeated
-- provider id is a no-op; returns NULL then.
CREATE FUNCTION record_inbox_automated(
  p_restaurant_id UUID,
  p_phone_e164 TEXT,
  p_provider_message_id TEXT,
  p_sent_at TIMESTAMPTZ,
  p_message_type TEXT,
  p_body_ciphertext TEXT,
  p_body_key_id TEXT,
  p_template_name TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv UUID;
  v_msg UUID;
BEGIN
  INSERT INTO inbox_conversations AS c (restaurant_id, phone_e164, last_message_at)
  VALUES (p_restaurant_id, p_phone_e164, p_sent_at)
  ON CONFLICT (restaurant_id, phone_e164) DO UPDATE SET contact_name = c.contact_name
  RETURNING c.id INTO v_conv;

  INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, automated, message_type,
                              body_ciphertext, body_key_id, sent_at, provider_message_id, status, template_name)
  VALUES (p_restaurant_id, v_conv, 'out', TRUE, p_message_type,
          p_body_ciphertext, p_body_key_id, p_sent_at, p_provider_message_id, 'sent', p_template_name)
  ON CONFLICT (restaurant_id, provider_message_id) DO NOTHING
  RETURNING id INTO v_msg;

  IF v_msg IS NOT NULL THEN
    PERFORM inbox_touch_last_message(v_conv, v_msg, p_sent_at);
  END IF;
  RETURN v_msg;
END;
$$;

-- ── 5. Staff send (for W2) ───────────────────────────────────────────────────
-- A staff member's send (kind 'out', not automated), recorded after the provider call. Sets
-- handover (F1: any staff reply). NULL when the conversation is not this restaurant's (R1).
CREATE FUNCTION record_inbox_staff_send(
  p_restaurant_id UUID,
  p_conversation_id UUID,
  p_author_user_id UUID,
  p_sent_at TIMESTAMPTZ,
  p_provider_message_id TEXT,
  p_message_type TEXT,
  p_body_ciphertext TEXT,
  p_body_key_id TEXT,
  p_template_name TEXT,
  p_status TEXT,
  p_status_error TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_msg UUID;
BEGIN
  PERFORM 1 FROM inbox_conversations c
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, automated, message_type, body_ciphertext,
                              body_key_id, sent_at, provider_message_id, status, status_error,
                              author_user_id, template_name)
  VALUES (p_restaurant_id, p_conversation_id, 'out', FALSE, p_message_type, p_body_ciphertext,
          p_body_key_id, p_sent_at, p_provider_message_id, p_status, p_status_error,
          p_author_user_id, p_template_name)
  RETURNING id INTO v_msg;

  PERFORM inbox_touch_last_message(p_conversation_id, v_msg, p_sent_at);
  UPDATE inbox_conversations c
     SET handoff_at = now(), handoff_reason = 'staff_reply'
   WHERE c.id = p_conversation_id AND c.handoff_at IS NULL;
  RETURN v_msg;
END;
$$;

-- ── 6. Handover by phone (agent tool, keyword) ───────────────────────────────
-- Sets "awaiting staff" on the (restaurant, phone) conversation, creating it if the inbound row was
-- not stored. Keeps the first reason. Returns the conversation id.
CREATE FUNCTION set_inbox_handover(p_restaurant_id UUID, p_phone_e164 TEXT, p_reason TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv UUID;
BEGIN
  INSERT INTO inbox_conversations AS c (restaurant_id, phone_e164, handoff_at, handoff_reason)
  VALUES (p_restaurant_id, p_phone_e164, now(), p_reason)
  ON CONFLICT (restaurant_id, phone_e164)
  DO UPDATE SET handoff_at = COALESCE(c.handoff_at, EXCLUDED.handoff_at),
                handoff_reason = COALESCE(c.handoff_reason, EXCLUDED.handoff_reason)
  RETURNING c.id INTO v_conv;
  RETURN v_conv;
END;
$$;

-- ── 7. Resolve / reopen (F2; W2's routes call these) ─────────────────────────
-- Resolve ends handover and drops the agent's own silence row, so the diner's next message gets
-- normal bot handling, AI agent included. FALSE when the conversation is not this restaurant's.
CREATE FUNCTION resolve_inbox_conversation(p_restaurant_id UUID, p_conversation_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_phone TEXT;
BEGIN
  UPDATE inbox_conversations c
     SET resolved_at = now(), resolved_by_user_id = p_user_id, handoff_at = NULL, handoff_reason = NULL
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id
  RETURNING c.phone_e164 INTO v_phone;
  IF v_phone IS NULL THEN
    RETURN FALSE;
  END IF;
  DELETE FROM agent_silences s WHERE s.restaurant_id = p_restaurant_id AND s.phone = v_phone;
  RETURN TRUE;
END;
$$;

CREATE FUNCTION reopen_inbox_conversation(p_restaurant_id UUID, p_conversation_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH u AS (
    UPDATE inbox_conversations c SET resolved_at = NULL, resolved_by_user_id = NULL
     WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM u);
$$;

-- ── 8. Mark read (AC-9; W2) ──────────────────────────────────────────────────
-- Unread becomes the count of inbound messages that arrived after the one the reader saw. NULL when
-- that message is not in this restaurant's conversation.
CREATE FUNCTION mark_inbox_read(p_restaurant_id UUID, p_conversation_id UUID, p_up_to_message_id UUID)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_up_to BIGINT;
  v_unread INT;
BEGIN
  PERFORM 1 FROM inbox_conversations c
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id FOR UPDATE;
  SELECT m.arrival_seq INTO v_up_to FROM inbox_messages m
   WHERE m.id = p_up_to_message_id AND m.conversation_id = p_conversation_id
     AND m.restaurant_id = p_restaurant_id;
  IF v_up_to IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT count(*)::INT INTO v_unread FROM inbox_messages m
   WHERE m.conversation_id = p_conversation_id AND m.restaurant_id = p_restaurant_id
     AND m.kind = 'in' AND m.arrival_seq > v_up_to;
  UPDATE inbox_conversations c SET unread_count = v_unread
   WHERE c.id = p_conversation_id AND c.restaurant_id = p_restaurant_id;
  RETURN v_unread;
END;
$$;

-- ── 9. Retention (R12) ───────────────────────────────────────────────────────
-- Periods come from src/domain/inbox/retention-policy.ts; the function holds no literals.
-- Idempotent: purged rows no longer match.
CREATE FUNCTION run_inbox_prune(p_body_days INT, p_conversation_months INT)
RETURNS TABLE (bodies_purged INT, conversations_deleted INT, wa_messages_purged INT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
#variable_conflict use_column
DECLARE
  v_body_cutoff TIMESTAMPTZ;
  v_conv_cutoff TIMESTAMPTZ;
  v_bodies INT;
  v_convs INT;
  v_wa INT;
BEGIN
  IF p_body_days IS NULL OR p_body_days < 1 OR p_conversation_months IS NULL OR p_conversation_months < 1 THEN
    RAISE EXCEPTION 'run_inbox_prune: retention periods must be positive' USING ERRCODE = '22023';
  END IF;
  v_body_cutoff := now() - make_interval(days => p_body_days);
  v_conv_cutoff := now() - make_interval(months => p_conversation_months);

  DELETE FROM inbox_conversations c WHERE c.last_message_at < v_conv_cutoff;
  GET DIAGNOSTICS v_convs = ROW_COUNT;

  UPDATE inbox_messages m
     SET body_ciphertext = NULL, body_key_id = NULL, body_purged_at = now()
   WHERE m.body_purged_at IS NULL AND m.sent_at < v_body_cutoff;
  GET DIAGNOSTICS v_bodies = ROW_COUNT;

  UPDATE whatsapp_messages w
     SET content_preview = NULL, raw_send_response = NULL, raw_status_payload = NULL
   WHERE w.queued_at < v_body_cutoff
     AND (w.content_preview IS NOT NULL OR w.raw_send_response IS NOT NULL OR w.raw_status_payload IS NOT NULL);
  GET DIAGNOSTICS v_wa = ROW_COUNT;

  RETURN QUERY SELECT v_bodies, v_convs, v_wa;
END;
$$;

-- ── 10. Function grants: service_role only ───────────────────────────────────
REVOKE ALL ON FUNCTION inbox_touch_last_message(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION record_inbox_inbound(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION record_inbox_automated(UUID, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION record_inbox_staff_send(UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION set_inbox_handover(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION resolve_inbox_conversation(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION reopen_inbox_conversation(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION mark_inbox_read(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION run_inbox_prune(INT, INT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION record_inbox_inbound(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION record_inbox_automated(UUID, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION record_inbox_staff_send(UUID, UUID, UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION set_inbox_handover(UUID, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION resolve_inbox_conversation(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION reopen_inbox_conversation(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION mark_inbox_read(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION run_inbox_prune(INT, INT) TO service_role;
