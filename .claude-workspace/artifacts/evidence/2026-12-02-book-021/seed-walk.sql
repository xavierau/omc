-- BOOK-021 local walk seed. FAKE data only. Isolated local stack only (`supabase start`, project
-- whatsapp-crm-b21, DB 127.0.0.1:55822), never a migration. :owner_id = the GoTrue user (role admin).
-- "Walk Switch Kitchen" (no deposit word in its name, so the page-text checks are clean): Simple mode, a deposit rule ON (HK$100 per guest from 2) and an ACTIVE fake
-- Stripe account, so the only thing that decides whether deposits show is DEPOSITS_ENABLED.
\set ON_ERROR_STOP 1
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

\set RID '21212121-2121-4121-8121-212121212121'
DELETE FROM booking_tokens WHERE restaurant_id = :'RID';
DELETE FROM merchant_payment_accounts WHERE restaurant_id = :'RID';
DELETE FROM user_tenants WHERE restaurant_id = :'RID';
DELETE FROM restaurants WHERE id = :'RID';

INSERT INTO restaurants (id, name, slug, whatsapp_number, booking_config) VALUES
  (:'RID', 'Walk Switch Kitchen', 'walk-switch-kitchen', '+85200000021', jsonb_build_object(
    'mode', 'simple', 'maxPartySize', 20,
    'deposit', jsonb_build_object('enabled', true, 'mode', 'per_guest', 'amount', 100, 'fromPartySize', 2,
      'refundNote', jsonb_build_object('zh_hk', '取消須提前24小時通知。', 'en', 'Cancel 24 hours ahead for a refund.'))));

INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (:'owner_id', :'RID', 'admin');

INSERT INTO merchant_payment_accounts (restaurant_id, provider_code, provider_account_id, status, charges_enabled, details_submitted, currency)
VALUES (:'RID', 'stripe', 'acct_1WalkDeposit21', 'active', true, true, 'HKD');

-- One /b link per run (unset, the id, all), long-lived; FAKE phone.
INSERT INTO booking_tokens (token, restaurant_id, phone, source, campaign_id, expires_at) VALUES
  ('b021walkUnsetAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', :'RID', '+85291230021', 'chat', NULL, now() + interval '7 days'),
  ('b021walkListedAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', :'RID', '+85291230021', 'chat', NULL, now() + interval '7 days'),
  ('b021walkAllAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', :'RID', '+85291230021', 'chat', NULL, now() + interval '7 days');
