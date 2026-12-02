-- BOOK-022 local walk seed. FAKE data only. Local stack only (isolated `supabase start`, project
-- whatsapp-crm-b22, DB 127.0.0.1:55922), never a migration. :owner_id = the GoTrue user (role admin) from seed-walk.sh.
-- Dining time 120 min, 每個時段最多 20, 每餐最多 60; 午市 12:00-14:30 + 晚市 18:00-21:00 every day;
-- Fri 2026-12-04: lunch and dinner bookings (overlaps at 19:00), an off-grid staff booking at 16:10, a cancelled one,
-- tables T1 and T3 set. Mon 2026-12-07: a special date, closed, with one staff booking. Wed 2026-12-02 (today): two bookings.
\set ON_ERROR_STOP 1
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

\set RID '22222222-2222-4222-8222-222222222222'
DELETE FROM events WHERE restaurant_id = :'RID';
DELETE FROM booking_requests WHERE restaurant_id = :'RID';
DELETE FROM user_tenants WHERE restaurant_id = :'RID';
DELETE FROM restaurants WHERE id = :'RID';

INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, booking_config) VALUES (
  :'RID', 'Walk Table Kitchen', 'walk-table-kitchen', '+85200000022', 'pn-walk-b22-fake',
  jsonb_build_object(
    'mode', 'simple', 'maxPartySize', 20,
    'bookingHours', jsonb_build_object(
      'scheduleEnabled', true, 'intervalMinutes', 30, 'noticeHours', 0, 'aheadDays', 30,
      'special', '[{"date":"2026-12-07","label":"Staff party","periods":[]}]'::jsonb,
      'tableMinutes', 120, 'terms', jsonb_build_object('zh_hk', '', 'en', ''), 'info', jsonb_build_object('address', '', 'phone', '', 'mapUrl', ''),
      'limits', jsonb_build_object('perSlot', 20, 'perMeal', 60),
      'weekly', (SELECT jsonb_object_agg(d, '[{"label":"午市","first":"12:00","last":"14:30"},{"label":"晚市","first":"18:00","last":"21:00"}]'::jsonb)
                   FROM unnest(ARRAY['mon','tue','wed','thu','fri','sat','sun']) d))));

INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (:'owner_id', :'RID', 'admin');

INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, decided_at, decided_by, source, notify_diner, table_label)
VALUES
  (:'RID', '+85291000001', '陳生', 4, '2026-12-04', '12:00', 'confirmed', now(), :'owner_id', 'chat', true, 'T1'),
  (:'RID', '+85291000002', 'Ms Wong', 2, '2026-12-04', '12:30', 'pending', null, null, 'chat', true, null),
  (:'RID', '+85291000003', '李太', 6, '2026-12-04', '13:00', 'confirmed', now(), :'owner_id', 'chat', true, null),
  (:'RID', null, 'Walk-in Lau', 3, '2026-12-04', '16:10', 'confirmed', now(), :'owner_id', 'staff', false, null),
  (:'RID', '+85291000005', '陳生', 4, '2026-12-04', '19:00', 'confirmed', now(), :'owner_id', 'chat', true, 'T3'),
  (:'RID', '+85291000006', 'Mr Ho', 2, '2026-12-04', '19:00', 'confirmed', now(), :'owner_id', 'chat', true, null),
  (:'RID', '+85291000007', '黃小姐', 5, '2026-12-04', '19:30', 'confirmed', now(), :'owner_id', 'chat', true, null),
  (:'RID', '+85291000008', 'Kim', 3, '2026-12-04', '20:30', 'pending', null, null, 'chat', true, null),
  (:'RID', '+85291000009', 'Cancelled Chan', 2, '2026-12-04', '19:00', 'confirmed', now(), :'owner_id', 'chat', true, null),
  (:'RID', null, 'Closed-day Staff', 8, '2026-12-07', '13:00', 'confirmed', now(), :'owner_id', 'staff', false, null),
  (:'RID', '+85291000011', 'Today Tam', 2, '2026-12-02', '19:00', 'confirmed', now(), :'owner_id', 'chat', true, null),
  (:'RID', '+85291000012', 'Today Yip', 4, '2026-12-02', '20:00', 'confirmed', now(), :'owner_id', 'chat', true, null);

-- Review finding 5: a diner's deposit hold on Fri 4 Dec (awaiting_deposit, not listed; the summaries add its 6 guests).
INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, notify_diner)
VALUES (:'RID', '+85291000013', 'Hold Ng', 6, '2026-12-04', '18:30', 'awaiting_deposit', 'chat', true);

UPDATE booking_requests SET status = 'cancelled', cancelled_by = 'staff', cancelled_at = now() WHERE restaurant_id = :'RID' AND name = 'Cancelled Chan';

-- 300 bookings on Sat 2026-12-05 for the render budget (fake names, no phones messaged: staff source, notify off).
INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, decided_at, decided_by, source, notify_diner)
SELECT :'RID', null, 'Load ' || g, 1 + (g % 6), '2026-12-05',
       (ARRAY['12:00','12:30','13:00','13:30','14:00','14:30','18:00','18:30','19:00','19:30','20:00','20:30','21:00'])[1 + (g % 13)]::time,
       'confirmed', now(), :'owner_id', 'staff', false
FROM generate_series(1, 300) g;
