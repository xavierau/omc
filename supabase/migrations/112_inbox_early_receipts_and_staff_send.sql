-- INBOX-001 W2c (code review 2026-12-10, reviews/2026-12-10-inbox-001-code-review findings 4, 5, 6).
-- 109-111 are not edited; functions they created are replaced here with CREATE OR REPLACE.
--
--   * Finding 4: a delivery receipt can arrive before its outbound inbox row exists (the automated
--     mirror records after the send returns; a staff send is finished after the provider call). Such a
--     receipt is PARKED in inbox_status_parked (one row per message, folded forward-only) and applied by
--     whichever writer later records that provider id. park_inbox_status and every writer that sets a
--     provider id take the same transaction-scoped advisory lock on (restaurant, provider id), so a
--     receipt is either parked before the writer looks, or sees the row and is applied by the caller's
--     normal compare-and-set path ('exists'). The forward-only rule (R5) is unchanged; inbox_status_advances
--     mirrors src/domain/inbox/delivery-status.ts. A parked receipt whose id never appears changes nothing
--     and is deleted after 1 day.
--   * Finding 5: a staff send is written BEFORE the provider call (status 'pending', no provider id) and
--     finished after it by finish_inbox_staff_send, so a message the provider accepted is in the thread
--     even when the finishing write fails.
--   * Finding 6: only a staff message that went out sets handover (staff_reply): record_inbox_staff_send
--     sets it only for p_status 'sent'; finish_inbox_staff_send and finish_inbox_retry set it on 'sent'.
--
-- ROLLBACK: DROP FUNCTION finish_inbox_staff_send, park_inbox_status, inbox_apply_parked_status,
-- inbox_status_lock, inbox_status_advances; DROP TABLE inbox_status_parked; then re-run the 109 bodies of
-- record_inbox_automated and record_inbox_staff_send and the 110 body of finish_inbox_retry.

-- ── 1. Forward-only rule (mirror of delivery-status.ts statusAdvances) ───────
CREATE FUNCTION inbox_status_advances(p_next TEXT, p_current TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_current IS NULL THEN TRUE
    WHEN p_current = 'failed' THEN FALSE
    WHEN p_next = 'failed' THEN TRUE
    ELSE array_position(ARRAY['pending', 'sent', 'delivered', 'read'], p_next)
       > array_position(ARRAY['pending', 'sent', 'delivered', 'read'], p_current)
  END;
$$;

-- ── 2. Parked receipts ───────────────────────────────────────────────────────
CREATE TABLE inbox_status_parked (
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'delivered', 'read', 'failed')),
  status_error TEXT CHECK (char_length(status_error) <= 200),
  parked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (restaurant_id, provider_message_id)
);
CREATE INDEX idx_inbox_status_parked_age ON inbox_status_parked (parked_at);
ALTER TABLE inbox_status_parked ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inbox_status_parked FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON inbox_status_parked TO service_role;

CREATE FUNCTION inbox_status_lock(p_restaurant_id UUID, p_provider_message_id TEXT)
RETURNS VOID
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  SELECT pg_advisory_xact_lock(hashtextextended(p_restaurant_id::text || '|' || p_provider_message_id, 112));
$$;

-- Applies (and deletes) the receipt parked for this message's provider id. Caller holds inbox_status_lock.
CREATE FUNCTION inbox_apply_parked_status(p_restaurant_id UUID, p_message_id UUID, p_provider_message_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status TEXT;
  v_error TEXT;
BEGIN
  DELETE FROM inbox_status_parked p
   WHERE p.restaurant_id = p_restaurant_id AND p.provider_message_id = p_provider_message_id
  RETURNING p.status, p.status_error INTO v_status, v_error;
  IF v_status IS NULL THEN
    RETURN;
  END IF;
  UPDATE inbox_messages m
     SET status = v_status, status_error = CASE WHEN v_status = 'failed' THEN v_error END
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
     AND inbox_status_advances(v_status, m.status);
END;
$$;

-- 'exists' when the outbound row is there (the caller applies the receipt as usual), else 'parked'.
CREATE FUNCTION park_inbox_status(p_restaurant_id UUID, p_provider_message_id TEXT, p_status TEXT, p_status_error TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM inbox_status_lock(p_restaurant_id, p_provider_message_id);
  PERFORM 1 FROM inbox_messages m
   WHERE m.restaurant_id = p_restaurant_id AND m.provider_message_id = p_provider_message_id AND m.kind = 'out';
  IF FOUND THEN
    RETURN 'exists';
  END IF;
  INSERT INTO inbox_status_parked AS p (restaurant_id, provider_message_id, status, status_error)
  VALUES (p_restaurant_id, p_provider_message_id, p_status, CASE WHEN p_status = 'failed' THEN p_status_error END)
  ON CONFLICT (restaurant_id, provider_message_id)
  DO UPDATE SET status = EXCLUDED.status, status_error = EXCLUDED.status_error
  WHERE inbox_status_advances(EXCLUDED.status, p.status);
  DELETE FROM inbox_status_parked p WHERE p.parked_at < now() - interval '1 day';
  RETURN 'parked';
END;
$$;

-- ── 3. Automated outbound (109 §4) + parked receipts ─────────────────────────
CREATE OR REPLACE FUNCTION record_inbox_automated(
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
  PERFORM inbox_status_lock(p_restaurant_id, p_provider_message_id);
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
    PERFORM inbox_apply_parked_status(p_restaurant_id, v_msg, p_provider_message_id);
  END IF;
  RETURN v_msg;
END;
$$;

-- ── 4. Staff send (109 §5): handover only when it went out; parked receipts ──
CREATE OR REPLACE FUNCTION record_inbox_staff_send(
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
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM inbox_status_lock(p_restaurant_id, p_provider_message_id);
  END IF;

  INSERT INTO inbox_messages (restaurant_id, conversation_id, kind, automated, message_type, body_ciphertext,
                              body_key_id, sent_at, provider_message_id, status, status_error,
                              author_user_id, template_name)
  VALUES (p_restaurant_id, p_conversation_id, 'out', FALSE, p_message_type, p_body_ciphertext,
          p_body_key_id, p_sent_at, p_provider_message_id, p_status, p_status_error,
          p_author_user_id, p_template_name)
  RETURNING id INTO v_msg;

  PERFORM inbox_touch_last_message(p_conversation_id, v_msg, p_sent_at);
  IF p_provider_message_id IS NOT NULL THEN
    PERFORM inbox_apply_parked_status(p_restaurant_id, v_msg, p_provider_message_id);
  END IF;
  IF p_status = 'sent' THEN
    UPDATE inbox_conversations c
       SET handoff_at = now(), handoff_reason = 'staff_reply'
     WHERE c.id = p_conversation_id AND c.handoff_at IS NULL;
  END IF;
  RETURN v_msg;
END;
$$;

-- ── 5. Finish a pending staff send after the provider call (finding 5) ───────
-- p_status 'sent' (with the provider id) or 'failed' (with the error). Only a pending staff message of
-- this restaurant moves; FALSE otherwise. 'sent' sets handover (staff_reply) when none is set.
CREATE FUNCTION finish_inbox_staff_send(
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
  UPDATE inbox_messages m
     SET status = p_status,
         provider_message_id = p_provider_message_id,
         status_error = CASE WHEN p_status = 'failed' THEN p_status_error END
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
     AND m.kind = 'out' AND NOT m.automated AND m.status = 'pending'
  RETURNING m.conversation_id INTO v_conv;
  IF v_conv IS NULL THEN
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

-- ── 6. Retry result (110): a retry that went out sets handover; parked receipts ──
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
  UPDATE inbox_messages m
     SET status = p_status,
         provider_message_id = COALESCE(p_provider_message_id, m.provider_message_id),
         status_error = CASE WHEN p_status = 'failed' THEN COALESCE(p_status_error, m.status_error) END,
         retry_claimed_at = NULL
   WHERE m.id = p_message_id AND m.restaurant_id = p_restaurant_id
     AND m.retry_claimed_at = p_claimed_at AND p_status IN ('sent', 'failed')
  RETURNING m.conversation_id INTO v_conv;
  IF v_conv IS NULL THEN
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

-- ── 7. Grants: service_role only; helpers callable by none ───────────────────
REVOKE ALL ON FUNCTION inbox_status_advances(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_status_lock(UUID, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION inbox_apply_parked_status(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION park_inbox_status(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION finish_inbox_staff_send(UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION park_inbox_status(UUID, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION finish_inbox_staff_send(UUID, UUID, TEXT, TEXT, TEXT) TO service_role;
