-- BOOK-016 (threat R71): the OAuth state of "Link my existing Stripe account".
-- One row per link attempt, keyed by the SHA-256 of the state (the state itself
-- is never stored), bound to the admin and restaurant that started it, valid
-- for 10 minutes and used at most once (used_at is set by the consuming UPDATE).
-- Service role only: RLS on, no policies. The audit row of a completed link
-- (R73) goes to admin_audit_logs (migration 012).

CREATE TABLE payment_link_states (
  state_hash    TEXT PRIMARY KEY CHECK (state_hash ~ '^[0-9a-f]{64}$'),
  user_id       UUID NOT NULL,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  provider_code TEXT NOT NULL CHECK (provider_code ~ '^[a-z][a-z0-9_]{1,30}$'),
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT payment_link_states_expiry CHECK (expires_at > created_at)
);

CREATE INDEX idx_payment_link_states_expires_at ON payment_link_states (expires_at);

ALTER TABLE payment_link_states ENABLE ROW LEVEL SECURITY;
