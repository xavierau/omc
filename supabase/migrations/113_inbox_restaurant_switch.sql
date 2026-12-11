-- INBOX-001 W2d: the per-restaurant inbox switch (spec specs/2026-12-09-inbox-001-operator-inbox, O7).
--
--   * A restaurant's inbox is ON when it has a row here, and OFF otherwise. No row is written for
--     existing or new restaurants, so every restaurant starts OFF. There is no admin UI; the owner
--     switches the pilot on by SQL (W3).
--   * OFF = the bot behaves as develop before INBOX-001: no inbox rows, no handover, no staff inbox,
--     and the retention sweep leaves the restaurant's whatsapp_messages untouched. The app reads the
--     switch with its own query (never through a shared restaurant select); a failed read counts as OFF.
--   * RLS on, no policies; anon/authenticated hold nothing; service_role may only read (the app never
--     writes it).
--   * run_inbox_prune: the whatsapp_messages purge now covers switched-on restaurants only. Inbox
--     bodies and conversations are still purged for every restaurant (a restaurant switched off later
--     keeps its retention).
--
-- Switch one restaurant on / off (run as postgres, e.g. the SQL editor):
--   INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('<restaurant uuid>', 'INBOX-001 pilot')
--     ON CONFLICT (restaurant_id) DO NOTHING;
--   DELETE FROM inbox_enabled_restaurants WHERE restaurant_id = '<restaurant uuid>';
--
-- ROLLBACK: re-run section 9 of 109_inbox.sql (CREATE OR REPLACE run_inbox_prune without the switch
-- filter), then DROP TABLE inbox_enabled_restaurants. After that every restaurant gets the inbox
-- behaviour (the app treats a missing table as a failed read, so OFF, until the app is rolled back too).

-- ── 1. The switch ────────────────────────────────────────────────────────────
CREATE TABLE inbox_enabled_restaurants (
  restaurant_id UUID PRIMARY KEY REFERENCES restaurants(id) ON DELETE CASCADE,
  enabled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note TEXT CHECK (char_length(note) <= 200)
);

ALTER TABLE inbox_enabled_restaurants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON inbox_enabled_restaurants FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON inbox_enabled_restaurants TO service_role;

-- ── 2. Retention: whatsapp_messages purge for switched-on restaurants only ───
-- Same signature, body and grants as 109 section 9, plus the switch filter on the whatsapp_messages update.
CREATE OR REPLACE FUNCTION run_inbox_prune(p_body_days INT, p_conversation_months INT)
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
     AND (w.content_preview IS NOT NULL OR w.raw_send_response IS NOT NULL OR w.raw_status_payload IS NOT NULL)
     AND EXISTS (SELECT 1 FROM inbox_enabled_restaurants e WHERE e.restaurant_id = w.restaurant_id);
  GET DIAGNOSTICS v_wa = ROW_COUNT;

  RETURN QUERY SELECT v_bodies, v_convs, v_wa;
END;
$$;
