-- BOOK-020 local walk seed. FAKE data only. Isolated local stack only (`supabase start`, project
-- whatsapp-crm-b20, DB 127.0.0.1:55722), never a migration. :owner_id = the GoTrue user (role admin).
-- "Walk Xmas Kitchen": Simple mode, dinner 18:00-21:30 daily, normal limits 20/slot 40/meal, normal
-- deposit OFF, an ACTIVE fake Stripe account (the walk never submits a deposit, so nothing reaches Stripe).
-- 2026-12-24 is a special date with its own period 18:00-21:00; the walk sets its overrides in Settings.
-- One confirmed party of 6 at 18:00 that day, so 18:00 reads 已滿 once the date limit is 6.
\set ON_ERROR_STOP 1
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

\set RID '20202020-2020-4020-8020-202020202020'
DELETE FROM booking_requests WHERE restaurant_id = :'RID';
DELETE FROM booking_tokens WHERE restaurant_id = :'RID';
DELETE FROM merchant_payment_accounts WHERE restaurant_id = :'RID';
DELETE FROM user_tenants WHERE restaurant_id = :'RID';
DELETE FROM restaurants WHERE id = :'RID';

INSERT INTO restaurants (id, name, slug, whatsapp_number, booking_config) VALUES
  (:'RID', 'Walk Xmas Kitchen', 'walk-xmas-kitchen', '+85200000020', jsonb_build_object(
    'mode', 'simple', 'maxPartySize', 20,
    'agentBooking', jsonb_build_object('enabled', true, 'publicId', 'b020walkPublicIdAAAAAAAAAAAAAA', 'websiteHost', 'walk-xmas.example.test'),
    'bookingHours', jsonb_build_object(
      'scheduleEnabled', true,
      'weekly', jsonb_build_object(
        'mon', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30')),
        'tue', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30')),
        'wed', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30')),
        'thu', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30')),
        'fri', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30')),
        'sat', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30')),
        'sun', jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:30'))),
      'intervalMinutes', 30, 'noticeHours', 2, 'aheadDays', 30, 'tableMinutes', null,
      'special', jsonb_build_array(jsonb_build_object('date', '2026-12-24', 'label', '聖誕', 'periods',
        jsonb_build_array(jsonb_build_object('first', '18:00', 'last', '21:00')))),
      'terms', jsonb_build_object('zh_hk', '', 'en', ''),
      'info', jsonb_build_object('address', '銅鑼灣示範街 20 號', 'phone', '2345 0020', 'mapUrl', ''),
      'limits', jsonb_build_object('perSlot', 20, 'perMeal', 40))));

INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (:'owner_id', :'RID', 'admin');

INSERT INTO merchant_payment_accounts (restaurant_id, provider_code, provider_account_id, status, charges_enabled, details_submitted, currency)
VALUES (:'RID', 'stripe', 'acct_1WalkXmas020', 'active', true, true, 'HKD');

INSERT INTO booking_tokens (token, restaurant_id, phone, source, campaign_id, expires_at) VALUES
  ('b020walkXmasAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', :'RID', '+85291230020', 'chat', NULL, now() + interval '7 days');

INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, decided_at)
VALUES (:'RID', '+85291230099', 'Walk Seated Six', 6, '2026-12-24', '18:00', 'confirmed', 'chat', now());
