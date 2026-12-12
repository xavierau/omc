-- MEM-005 local walk seed. FAKE data only. Local stack only (isolated `supabase start`, project
-- whatsapp-crm-mem005, DB 127.0.0.1:57722), never a migration. :owner_id = the GoTrue user (role staff).
-- Member A (陳大文): the full life cycle of AC-3. Member B (José Müller-Núñez): 120+ items with
-- same-timestamp ties across sources and 1 µs gaps (AC-4). Member C (Zoë O'Brien-Lefèvre): only a join
-- event (AC-4). Member X belongs to another restaurant (404 probe).
\set ON_ERROR_STOP 1
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

\set RID   '05050505-0505-4505-8505-050505050505'
\set OTHER '05050505-0505-4505-8505-0505050500ff'
\set MA    'aaaaaaaa-0505-4505-8505-00000000000a'
\set MB    'bbbbbbbb-0505-4505-8505-00000000000b'
\set MC    'cccccccc-0505-4505-8505-00000000000c'
\set MX    'eeeeeeee-0505-4505-8505-00000000000e'
\set CW    'c0c0c0c0-0505-4505-8505-0000000000c1'
\set CX    'c0c0c0c0-0505-4505-8505-0000000000c2'

DELETE FROM events WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM whatsapp_messages WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM consent_records WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM booking_requests WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM coupons WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM campaigns WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM members WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM user_tenants WHERE restaurant_id IN (:'RID', :'OTHER');
DELETE FROM restaurants WHERE id IN (:'RID', :'OTHER');

INSERT INTO restaurants (id, name, slug, whatsapp_number, status) VALUES
  (:'RID', 'Walk History Kitchen', 'walk-history-kitchen', '+85200000505', 'active'),
  (:'OTHER', 'Walk Other Kitchen', 'walk-other-kitchen-505', '+85200001505', 'active');
INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (:'owner_id', :'RID', 'staff');

INSERT INTO members (id, restaurant_id, phone, name, points_balance, joined_at) VALUES
  (:'MA', :'RID', '+85291110001', '陳大文', 40, '2026-11-01 10:00:00+08'),
  (:'MB', :'RID', '+85291110002', 'José Müller-Núñez', 900, '2026-10-01 09:00:00+08'),
  (:'MC', :'RID', '+85291110003', 'Zoë O''Brien-Lefèvre', 0, '2026-12-01 12:00:00+08'),
  (:'MX', :'OTHER', '+85291110009', 'Other Diner', 0, '2026-12-01 12:00:00+08');

INSERT INTO campaigns (id, restaurant_id, type, template, status, name) VALUES
  (:'CW', :'RID', 'welcome', 'welcome', 'active', 'Welcome offer'),
  (:'CX', :'RID', 'promo', 'promo', 'completed', '聖誕預告 Christmas preview');

-- ---------- Member A: one full life cycle ----------
INSERT INTO events (restaurant_id, member_id, type, data_json, created_at) VALUES
  (:'RID', :'MA', 'join', '{"source":"whatsapp","coupon_code":"WEL-A1"}', '2026-11-01 10:00:00+08'),
  (:'RID', :'MA', 'stamp', '{"campaign_id":null}', '2026-11-05 13:00:00+08'),
  (:'RID', :'MA', 'campaign', '{"coupon_code":null}', '2026-11-10 12:00:00+08'),
  (:'RID', :'MA', 'redeem', '{"coupon_code":"WEL-A1","coupon_type":"welcome"}', '2026-11-12 19:05:00+08'),
  (:'RID', :'MA', 'unsubscribe', '{}', '2026-11-20 09:00:00+08');
INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, consent_grade, source, captured_at, revoked_at) VALUES
  (:'RID', :'MA', '+85291110001', 'marketing', 'opted_out', 'strong', 'whatsapp_join', '2026-11-01 10:00:00.5+08', '2026-11-20 09:00:00.2+08'),
  (:'RID', NULL,  '+85291110001', 'marketing', 'opted_in',  'strong', 'whatsapp_resubscribe', '2026-11-22 18:00:00+08', NULL);
INSERT INTO coupons (restaurant_id, member_id, campaign_id, type, code, status, title, welcome_offer, created_at, redeemed_at) VALUES
  (:'RID', :'MA', :'CW', 'welcome', 'WEL-A1', 'redeemed', 'Welcome 10% off', true, '2026-11-01 10:00:01+08', '2026-11-12 19:05:00+08');
INSERT INTO whatsapp_messages (restaurant_id, member_id, campaign_id, phone_e164, direction, category, message_type, template_name, content_preview, status, queued_at, sent_at, delivered_at, read_at) VALUES
  (:'RID', :'MA', :'CX', '+85291110001', 'outbound', 'marketing', 'template', 'xmas_preview_2026', 'BODY MUST NOT SHOW', 'read',
   '2026-11-10 12:00:00.1+08', '2026-11-10 12:00:01+08', '2026-11-10 12:00:05+08', '2026-11-10 12:30:00+08');
INSERT INTO booking_requests (restaurant_id, member_id, phone, name, party_size, booking_date, booking_time, status, source, created_at, decided_at, checked_in_at) VALUES
  (:'RID', :'MA', '+85291110001', '陳大文', 4, '2026-11-16', '19:30', 'confirmed', 'staff', '2026-11-14 09:00:00+08', '2026-11-14 09:10:00+08', '2026-11-16 19:32:00+08');

-- ---------- Member B: 120+ items, ties across sources ----------
-- 60 events in 10 identical timestamps (6 per stamp), 40 messages on the SAME 10 stamps, 20 coupons on
-- 5 of them, 6 consent grants 1 µs apart, plus one join: every page boundary lands inside a tie.
INSERT INTO events (restaurant_id, member_id, type, data_json, created_at)
SELECT :'RID', :'MB', 'points', jsonb_build_object('amount', g, 'reason', 'receipt'),
       timestamptz '2026-11-01 12:00:00+08' + ((g % 10) * interval '1 day')
FROM generate_series(1, 50) g;
INSERT INTO events (restaurant_id, member_id, type, data_json, created_at)
SELECT :'RID', :'MB', 'stamp', '{}', timestamptz '2026-11-01 12:00:00+08' + ((g % 10) * interval '1 day')
FROM generate_series(1, 10) g;
INSERT INTO events (restaurant_id, member_id, type, data_json, created_at) VALUES
  (:'RID', :'MB', 'join', '{"source":"web"}', '2026-10-01 09:00:00+08');
INSERT INTO whatsapp_messages (restaurant_id, member_id, campaign_id, phone_e164, direction, category, message_type, template_name, status, queued_at, sent_at, delivered_at, failed_at, error_code)
SELECT :'RID', :'MB', CASE WHEN g % 2 = 0 THEN :'CX'::uuid END, '+85291110002', 'outbound', 'marketing', 'template', NULL,
       CASE WHEN g % 7 = 0 THEN 'failed' ELSE 'delivered' END,
       timestamptz '2026-11-01 12:00:00+08' + ((g % 10) * interval '1 day'),
       timestamptz '2026-11-01 12:00:01+08' + ((g % 10) * interval '1 day'),
       CASE WHEN g % 7 = 0 THEN NULL ELSE timestamptz '2026-11-01 12:00:02+08' + ((g % 10) * interval '1 day') END,
       CASE WHEN g % 7 = 0 THEN timestamptz '2026-11-01 12:00:03+08' + ((g % 10) * interval '1 day') END,
       CASE WHEN g % 7 = 0 THEN '131049' END
FROM generate_series(1, 40) g;
INSERT INTO coupons (restaurant_id, member_id, type, code, status, title, created_at)
SELECT :'RID', :'MB', 'promo', 'MB-' || g, 'active', CASE WHEN g % 3 = 0 THEN NULL ELSE 'Promo ' || g END,
       timestamptz '2026-11-01 12:00:00+08' + ((g % 5) * interval '1 day')
FROM generate_series(1, 20) g;
INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, consent_grade, source, captured_at)
SELECT :'RID', :'MB', '+85291110002', c, 'opted_in', 'weak', 'csv_import',
       timestamptz '2026-11-03 12:00:00+08' + (g * interval '1 microsecond')
FROM (VALUES (1, 'utility'), (2, 'authentication')) v(g, c);
INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, consent_grade, source, captured_at, granted_at, revoked_at)
SELECT :'RID', :'MB', '+85291110002', 'marketing', 'opted_out', 'medium', 'optin_prompt',
       timestamptz '2026-11-03 11:00:00+08', timestamptz '2026-11-03 12:00:00+08', timestamptz '2026-11-03 12:00:00.000003+08';

-- ---------- Member C: only a join event ----------
INSERT INTO events (restaurant_id, member_id, type, data_json, created_at) VALUES
  (:'RID', :'MC', 'join', '{"source":"partner_api"}', '2026-12-01 12:00:00+08');

-- ---------- Member X (other restaurant) ----------
INSERT INTO events (restaurant_id, member_id, type, data_json, created_at) VALUES
  (:'OTHER', :'MX', 'join', '{"source":"whatsapp"}', '2026-12-01 12:00:00+08');
