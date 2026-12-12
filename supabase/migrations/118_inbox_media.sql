-- INBOX-003 W1a: inbound photos and voice notes for inbox-pilot restaurants
-- (spec specs/2026-12-12-inbox-003-inbound-media, plan D1/D5/D7, threat R1, R3, R5, R6, R11).
--
--   * inbox_messages gains the media columns. media_kind/media_status are set together on a pilot
--     photo or voice note ('pending' at receipt, then 'stored' or 'failed' by the media job, 'purged'
--     by the 90-day prune). media_mime is the SNIFFED type and only from the allow-list; media_bytes is
--     the plaintext size within the caps (5 MB image, 16 MB audio); media_key_id names the inbox key
--     that sealed the stored object. media_routed_at is the once-only routing marker (R11), taken by
--     the job, or by the webhook when it routes a message whose job it could not hand off (W1a-fix1 F1).
--     No column holds a path or a URL: the object name is derived (<restaurant_id>/<message_id>).
--     W1a-fix1 F1: while the media is 'pending' the row keeps the provider media id SEALED with the
--     inbox key (media_ref_ciphertext/media_ref_key_id, never plaintext) so the stale-pending sweep can
--     hand a lost job off again; it is cleared when the media leaves 'pending' (shape constraint).
--     media_queued_at marks that the webhook handed the job to the queue (a redelivery reads it).
--   * The private bucket `inbox-media` (public = false). No storage policy is created, so anon and
--     authenticated have no access; the service role reaches it through the Storage API only.
--   * record_inbox_inbound takes p_media_kind (DEFAULT NULL, so every existing caller is unchanged)
--     and sets media_status 'pending' with it.
--   * run_inbox_prune also clears the media fields of messages past the body cutoff
--     (media_status 'purged') and returns media_purged. The app deletes the storage objects first
--     (D7) and sweeps orphans; SQL never deletes from storage.objects (that would leave the files).
--   * inbox_media_due / inbox_media_stored_ids: the prune's two reads, service role only (a uuid[]
--     parameter instead of a long PostgREST .in() URL). inbox_media_stale: the stale-pending sweep's
--     read (W1a-fix1 F1), with the restaurant's sending number.
--   * list_inbox_conversations returns the last message's media columns (the list preview, AC-3).
--   * A media_status change emits a 'status' live signal, so an open thread refetches.
--
-- ROLLBACK (app rolled back first):
--   DROP TRIGGER inbox_messages_media_signal ON inbox_messages; DROP FUNCTION inbox_messages_media_signal();
--   DROP FUNCTION inbox_media_due(INT, INT), inbox_media_stored_ids(UUID, UUID[]), inbox_media_stale(INT, INT);
--   DROP FUNCTION run_inbox_prune(INT, INT); re-run section 2 of 113_inbox_restaurant_switch.sql with its 109 grants;
--   DROP FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID); re-run its 115 definition + grants;
--   DROP FUNCTION record_inbox_inbound(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT); re-run its 109
--     definition + grants;
--   empty the bucket through the Storage API, then DELETE FROM storage.buckets WHERE id = 'inbox-media';
--   ALTER TABLE inbox_messages DROP CONSTRAINT inbox_messages_media_shape, DROP COLUMN media_queued_at,
--     DROP COLUMN media_ref_key_id, DROP COLUMN media_ref_ciphertext, DROP COLUMN media_routed_at,
--     DROP COLUMN media_key_id, DROP COLUMN media_status, DROP COLUMN media_bytes, DROP COLUMN media_mime,
--     DROP COLUMN media_kind;

-- ── 1. Columns ───────────────────────────────────────────────────────────────
-- One statement per column: the schema-contract parser (repositories/__tests__/
-- schema-contract/parse-schema.ts) reads `ALTER TABLE <t> ADD COLUMN <c>`.
ALTER TABLE inbox_messages ADD COLUMN media_kind TEXT CHECK (media_kind IN ('image', 'audio'));
ALTER TABLE inbox_messages ADD COLUMN media_mime TEXT CHECK (media_mime IN (
  'image/jpeg', 'image/png', 'image/webp',
  'audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr'));
ALTER TABLE inbox_messages ADD COLUMN media_bytes INT CHECK (media_bytes > 0);
ALTER TABLE inbox_messages ADD COLUMN media_status TEXT CHECK (media_status IN ('pending', 'stored', 'failed', 'purged'));
ALTER TABLE inbox_messages ADD COLUMN media_key_id TEXT CHECK (char_length(media_key_id) BETWEEN 1 AND 64);
ALTER TABLE inbox_messages ADD COLUMN media_routed_at TIMESTAMPTZ;
ALTER TABLE inbox_messages ADD COLUMN media_ref_ciphertext TEXT CHECK (char_length(media_ref_ciphertext) <= 1024);
ALTER TABLE inbox_messages ADD COLUMN media_ref_key_id TEXT CHECK (char_length(media_ref_key_id) BETWEEN 1 AND 64);
ALTER TABLE inbox_messages ADD COLUMN media_queued_at TIMESTAMPTZ;

ALTER TABLE inbox_messages ADD CONSTRAINT inbox_messages_media_shape CHECK (
  ((media_kind IS NULL) = (media_status IS NULL))
  AND (media_kind IS NULL OR kind = 'in')
  AND (media_mime IS NULL OR split_part(media_mime, '/', 1) = media_kind)
  AND (media_bytes IS NULL OR media_bytes <= CASE media_kind WHEN 'image' THEN 5242880 ELSE 16777216 END)
  AND ((media_status = 'stored') = (media_mime IS NOT NULL AND media_bytes IS NOT NULL AND media_key_id IS NOT NULL))
  AND ((media_ref_ciphertext IS NULL) = (media_ref_key_id IS NULL))
  AND (media_ref_ciphertext IS NULL OR media_status = 'pending')
);

CREATE INDEX idx_inbox_messages_media_due ON inbox_messages (sent_at) WHERE media_status = 'stored';
CREATE INDEX idx_inbox_messages_media_pending ON inbox_messages (created_at) WHERE media_status = 'pending';

-- ── 2. Private bucket (no storage policies: service role only) ───────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  VALUES ('inbox-media', 'inbox-media', false, 16777300, ARRAY['application/octet-stream'])
  ON CONFLICT (id) DO UPDATE SET public = false;

-- ── 3. Inbound writer: + p_media_kind ────────────────────────────────────────
DROP FUNCTION record_inbox_inbound(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT);
CREATE FUNCTION record_inbox_inbound(
  p_restaurant_id UUID,
  p_phone_e164 TEXT,
  p_contact_name TEXT,
  p_provider_message_id TEXT,
  p_sent_at TIMESTAMPTZ,
  p_message_type TEXT,
  p_body_ciphertext TEXT,
  p_body_key_id TEXT,
  p_media_kind TEXT DEFAULT NULL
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
                              body_ciphertext, body_key_id, sent_at, provider_message_id,
                              media_kind, media_status)
  VALUES (p_restaurant_id, v_conv, 'in', p_message_type, p_body_ciphertext, p_body_key_id, v_at, p_provider_message_id,
          p_media_kind, CASE WHEN p_media_kind IS NULL THEN NULL ELSE 'pending' END)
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

-- ── 4. Retention: + media fields (same body as 113 section 2 otherwise) ──────
DROP FUNCTION run_inbox_prune(INT, INT);
CREATE FUNCTION run_inbox_prune(p_body_days INT, p_conversation_months INT)
RETURNS TABLE (bodies_purged INT, conversations_deleted INT, wa_messages_purged INT, media_purged INT)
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
  v_media INT;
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

  UPDATE inbox_messages m
     SET media_status = 'purged', media_mime = NULL, media_bytes = NULL, media_key_id = NULL,
         media_ref_ciphertext = NULL, media_ref_key_id = NULL
   WHERE m.media_status IS NOT NULL AND m.media_status <> 'purged' AND m.sent_at < v_body_cutoff;
  GET DIAGNOSTICS v_media = ROW_COUNT;

  UPDATE whatsapp_messages w
     SET content_preview = NULL, raw_send_response = NULL, raw_status_payload = NULL
   WHERE w.queued_at < v_body_cutoff
     AND (w.content_preview IS NOT NULL OR w.raw_send_response IS NOT NULL OR w.raw_status_payload IS NOT NULL)
     AND EXISTS (SELECT 1 FROM inbox_enabled_restaurants e WHERE e.restaurant_id = w.restaurant_id);
  GET DIAGNOSTICS v_wa = ROW_COUNT;

  RETURN QUERY SELECT v_bodies, v_convs, v_wa, v_media;
END;
$$;

-- ── 5. Prune reads (D7) ──────────────────────────────────────────────────────
-- Stored media past the body cutoff, oldest first, one bounded page.
CREATE FUNCTION inbox_media_due(p_body_days INT, p_limit INT)
RETURNS TABLE (restaurant_id UUID, message_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.restaurant_id, m.id
    FROM inbox_messages m
   WHERE m.media_status = 'stored'
     AND m.sent_at < now() - make_interval(days => GREATEST(p_body_days, 1))
   ORDER BY m.sent_at, m.id
   LIMIT LEAST(GREATEST(p_limit, 1), 1000);
$$;

-- Which of these ids (one restaurant's folder) still have a stored row: the orphan sweep keeps those.
CREATE FUNCTION inbox_media_stored_ids(p_restaurant_id UUID, p_ids UUID[])
RETURNS SETOF UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.id FROM inbox_messages m
   WHERE m.restaurant_id = p_restaurant_id AND m.id = ANY (p_ids) AND m.media_status = 'stored';
$$;

-- W1a-fix1 F1: media still pending p_min_age_seconds after the row was stored, and within the
-- sweep's 48 h horizon (a broken row is not retried forever), oldest first, one bounded page.
CREATE FUNCTION inbox_media_stale(p_min_age_seconds INT, p_limit INT)
RETURNS TABLE (restaurant_id UUID, message_id UUID, media_kind TEXT, ref_ciphertext TEXT, ref_key_id TEXT,
               phone_number_id TEXT, created_at TIMESTAMPTZ)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT m.restaurant_id, m.id, m.media_kind, m.media_ref_ciphertext, m.media_ref_key_id,
         r.kapso_phone_number_id, m.created_at
    FROM inbox_messages m
    LEFT JOIN restaurants r ON r.id = m.restaurant_id
   WHERE m.media_status = 'pending'
     AND m.created_at < now() - make_interval(secs => GREATEST(p_min_age_seconds, 60))
     AND m.created_at > now() - interval '48 hours'
   ORDER BY m.created_at, m.id
   LIMIT LEAST(GREATEST(p_limit, 1), 500);
$$;

-- ── 6. List: + the last message's media columns (same body as 115 otherwise) ─
DROP FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID);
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
  assigned_user_id UUID,
  last_media_kind TEXT,
  last_media_status TEXT,
  last_media_mime TEXT,
  last_media_bytes INT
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
         c.assigned_user_id,
         lm.media_kind, lm.media_status, lm.media_mime, lm.media_bytes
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

-- ── 7. Live signal on a media status change (pending → stored / failed / purged) ──
CREATE FUNCTION inbox_messages_media_signal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.media_status IS DISTINCT FROM OLD.media_status THEN
    PERFORM inbox_emit_live_signal(NEW.restaurant_id, NEW.conversation_id, 'status');
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER inbox_messages_media_signal
  AFTER UPDATE OF media_status ON inbox_messages
  FOR EACH ROW EXECUTE FUNCTION inbox_messages_media_signal();

-- ── 8. Grants: service role only ─────────────────────────────────────────────
REVOKE ALL ON FUNCTION record_inbox_inbound(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION run_inbox_prune(INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_media_due(INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_media_stored_ids(UUID, UUID[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_media_stale(INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION inbox_messages_media_signal() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION record_inbox_inbound(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION run_inbox_prune(INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_media_due(INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_media_stored_ids(UUID, UUID[]) TO service_role;
GRANT EXECUTE ON FUNCTION inbox_media_stale(INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION list_inbox_conversations(UUID, TEXT, TIMESTAMPTZ, UUID, INT, UUID) TO service_role;
