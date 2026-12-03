-- BOOK-016 local walk seed. FAKE data only. Local stack only (isolated `supabase start`, project
-- whatsapp-crm-b16, DB 127.0.0.1:55822), never a migration. :owner_id = the GoTrue user (role admin).
-- "Walk Link Kitchen" in Simple mode with no payment account; "Walk Other Kitchen" already holds the
-- fake Stripe account acct_1WalkTaken (for the "already connected to another restaurant" state).
\set ON_ERROR_STOP 1
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

\set RID '16161616-1616-4616-8616-161616161616'
\set OTHER '16161616-1616-4616-8616-16161616b0b0'
DELETE FROM admin_audit_logs WHERE action = 'payment_account.linked' AND details->>'restaurant_id' IN (:'RID', :'OTHER');
DELETE FROM payment_link_states WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM merchant_payment_accounts WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM user_tenants WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM restaurants WHERE id IN (:'RID', :'OTHER');

INSERT INTO restaurants (id, name, slug, whatsapp_number, booking_config) VALUES
  (:'RID', 'Walk Link Kitchen', 'walk-link-kitchen', '+85200000016', jsonb_build_object('mode', 'simple', 'maxPartySize', 20)),
  (:'OTHER', 'Walk Other Kitchen', 'walk-other-kitchen', '+85200000116', jsonb_build_object('mode', 'simple', 'maxPartySize', 20));

INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (:'owner_id', :'RID', 'admin');

INSERT INTO merchant_payment_accounts (restaurant_id, provider_code, provider_account_id, status, charges_enabled, details_submitted, currency)
VALUES (:'OTHER', 'stripe', 'acct_1WalkTaken', 'active', true, true, 'HKD');
