-- WAQ-017: record the classifier's opt-out answer next to the intent answer,
-- for threshold tuning. Additive only: two nullable columns and a wider
-- outcome CHECK ('opt_out' = unsubscribed on the model's word,
-- 'opt_out_asked' = the confirm buttons were sent). No text column (R17).

ALTER TABLE inbound_classifications
  ADD COLUMN IF NOT EXISTS opt_out_label TEXT
    CHECK (opt_out_label IS NULL OR opt_out_label IN ('opt_out', 'no'));

ALTER TABLE inbound_classifications
  ADD COLUMN IF NOT EXISTS opt_out_confidence DOUBLE PRECISION
    CHECK (opt_out_confidence IS NULL OR (opt_out_confidence >= 0 AND opt_out_confidence <= 1));

ALTER TABLE inbound_classifications
  DROP CONSTRAINT IF EXISTS inbound_classifications_outcome_check;

ALTER TABLE inbound_classifications
  ADD CONSTRAINT inbound_classifications_outcome_check
  CHECK (outcome IN ('booking_reply', 'fallback', 'error', 'opt_out', 'opt_out_asked'));
