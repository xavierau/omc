-- INBOX-001 W2b (O4, AC-10b): contact-us hands over when the AI is off, and a handover the diner
-- starts (contact-us or a handover keyword) gets exactly one acknowledgement.
--
--   * handoff_reason gains 'contact_us'.
--   * start_inbox_handover is the diner-started transition. It sets "awaiting staff" only when the
--     conversation is not handed over already, in one statement, and returns TRUE only for the call
--     that made that change. Two quick taps, or a tap plus a keyword, therefore get one TRUE between
--     them (the second waits on the row lock, then sees handoff_at set), so the webhook sends one
--     acknowledgement. set_inbox_handover (109) stays for handoff_to_staff, which sends its own message.
--
-- Additive only; 109/110 are untouched.

ALTER TABLE inbox_conversations DROP CONSTRAINT inbox_conversations_handoff_reason_check;
ALTER TABLE inbox_conversations ADD CONSTRAINT inbox_conversations_handoff_reason_check
  CHECK (handoff_reason IN ('agent', 'keyword', 'staff_reply', 'contact_us'));

CREATE FUNCTION start_inbox_handover(p_restaurant_id UUID, p_phone_e164 TEXT, p_reason TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conv UUID;
BEGIN
  IF p_reason NOT IN ('keyword', 'contact_us') THEN
    RAISE EXCEPTION 'start_inbox_handover: reason must be keyword or contact_us' USING ERRCODE = '22023';
  END IF;
  INSERT INTO inbox_conversations AS c (restaurant_id, phone_e164, handoff_at, handoff_reason)
  VALUES (p_restaurant_id, p_phone_e164, now(), p_reason)
  ON CONFLICT (restaurant_id, phone_e164)
  DO UPDATE SET handoff_at = EXCLUDED.handoff_at, handoff_reason = EXCLUDED.handoff_reason
  WHERE c.handoff_at IS NULL
  RETURNING c.id INTO v_conv;
  RETURN v_conv IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION start_inbox_handover(UUID, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION start_inbox_handover(UUID, TEXT, TEXT) TO service_role;
