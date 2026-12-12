-- EATS-005: a completed stamp card always ends with exactly one reward coupon
-- (spec specs/2026-12-07-stamp-reward-retry, threat threats/2026-12-07-stamp-reward-retry R1, R2, R5, R6).
--
-- The reward coupon of a card carries the card's id (coupons.stamp_card_id). A partial unique index
-- allows one coupon per card, so retries, overlapping cron runs and the immediate path racing the
-- reconcile cannot mint a second one (R1). Inserting that coupon marks the card issued in the same
-- statement (trigger below); the trigger refuses a coupon whose member or restaurant differ from the
-- card's, or a card that is not completed or already issued (R2, R6).
--
-- member_stamp_cards:
--   reward_issued_at   set when the card's reward coupon was minted (or by the backfill below)
--   reward_coupon_id   that coupon (NULL for backfilled cards)
--   reward_failed_at   the reconcile found the card's reward gone; it is not retried (R5)
--
-- Backfill (R6): every card already completed is marked issued, so deploying this mints nothing for
-- old cards. Rewards lost before this change stay lost (threat OR-1).
--
-- Grants: since 108, coupons uses column grants for anon/authenticated (no table-level INSERT/UPDATE).
-- A coupons column added later that a user session must write needs its own
-- GRANT INSERT (col), UPDATE (col) ON public.coupons TO anon, authenticated.

ALTER TABLE member_stamp_cards
  ADD COLUMN IF NOT EXISTS reward_issued_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reward_coupon_id UUID,
  ADD COLUMN IF NOT EXISTS reward_failed_at TIMESTAMPTZ;

ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS stamp_card_id UUID REFERENCES member_stamp_cards(id) ON DELETE SET NULL;

-- R1: at most one reward coupon per card.
CREATE UNIQUE INDEX IF NOT EXISTS uq_coupons_stamp_card
  ON coupons(stamp_card_id) WHERE stamp_card_id IS NOT NULL;

-- The reconcile's scan: completed, neither issued nor failed, oldest first.
CREATE INDEX IF NOT EXISTS idx_member_stamp_cards_reward_pending
  ON member_stamp_cards(completed_at)
  WHERE status = 'completed' AND reward_issued_at IS NULL AND reward_failed_at IS NULL;

-- R6
UPDATE member_stamp_cards
   SET reward_issued_at = COALESCE(completed_at, updated_at, now())
 WHERE status = 'completed' AND reward_issued_at IS NULL;

-- Marks the card issued when its reward coupon is inserted; refuses a coupon that does not belong
-- to an unissued completed card of the same member and restaurant.
CREATE OR REPLACE FUNCTION public.stamp_card_reward_issued()
RETURNS trigger AS $$
DECLARE
  v_rows INTEGER;
BEGIN
  UPDATE member_stamp_cards
     SET reward_issued_at = now(), reward_coupon_id = NEW.id, updated_at = now()
   WHERE id = NEW.stamp_card_id AND restaurant_id = NEW.restaurant_id AND member_id = NEW.member_id
     AND status = 'completed' AND reward_issued_at IS NULL AND reward_failed_at IS NULL;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 THEN RETURN NEW; END IF;
  -- Already issued (a backfilled card has no linked coupon) or failed: the same answer as the index.
  IF EXISTS (SELECT 1 FROM member_stamp_cards WHERE id = NEW.stamp_card_id
                AND (reward_issued_at IS NOT NULL OR reward_failed_at IS NOT NULL)) THEN
    RAISE EXCEPTION 'stamp_card_reward: card % already issued', NEW.stamp_card_id
      USING ERRCODE = 'unique_violation';
  END IF;
  RAISE EXCEPTION 'stamp_card_reward: card % is not a completed card of this member and restaurant', NEW.stamp_card_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

DROP TRIGGER IF EXISTS trg_stamp_card_reward_issued ON coupons;
CREATE TRIGGER trg_stamp_card_reward_issued
  AFTER INSERT ON coupons
  FOR EACH ROW WHEN (NEW.stamp_card_id IS NOT NULL)
  EXECUTE FUNCTION public.stamp_card_reward_issued();

REVOKE ALL ON FUNCTION public.stamp_card_reward_issued() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.stamp_card_reward_issued() TO service_role;

-- Column-privilege hardening: only the service role sets coupons.stamp_card_id. A column REVOKE
-- does not narrow a table-wide grant, so anon's and authenticated's table INSERT/UPDATE on coupons
-- become column grants on every other column (what they could write before, minus this one; RLS
-- unchanged). Re-running rebuilds the same grants.
DO $$
DECLARE
  v_cols TEXT;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO v_cols
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'coupons' AND column_name <> 'stamp_card_id';
  REVOKE INSERT, UPDATE ON public.coupons FROM anon, authenticated;
  EXECUTE format('GRANT INSERT (%s), UPDATE (%s) ON public.coupons TO anon, authenticated', v_cols, v_cols);
END $$;
