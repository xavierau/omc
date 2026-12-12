-- BOOK-019 local walk seed. FAKE data only. Local stack only (isolated `supabase start`, project
-- whatsapp-crm-b19, DB 127.0.0.1:55722), never a migration. :owner_id = the GoTrue user (role admin) from seed-walk.sh.
-- Dining time 90 min, 每個時段最多 8, lunch 12:00-14:30 + dinner 18:00-21:00 every day;
-- Sat 2026-12-05: 12:00 × 4 and 12:30 × 4 (confirmed). One /b chat link, PAP on.
\set ON_ERROR_STOP 1
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;

\set RID '19191919-1919-4919-8919-191919191919'
DELETE FROM events WHERE restaurant_id = :'RID';
DELETE FROM booking_requests WHERE restaurant_id = :'RID';
DELETE FROM booking_tokens WHERE restaurant_id = :'RID';
DELETE FROM user_tenants WHERE restaurant_id = :'RID';
DELETE FROM restaurants WHERE id = :'RID';

INSERT INTO restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, booking_config) VALUES (
  :'RID', 'Walk Seated Kitchen', 'walk-seated-kitchen', '+85200000019', 'pn-walk-b19-fake',
  jsonb_build_object(
    'mode', 'simple', 'maxPartySize', 20,
    'agentBooking', jsonb_build_object('enabled', true, 'publicId', 'walk-book019-public-id-0001', 'websiteHost', null),
    'bookingHours', jsonb_build_object(
      'scheduleEnabled', true, 'intervalMinutes', 30, 'noticeHours', 0, 'aheadDays', 30, 'special', '[]'::jsonb,
      'tableMinutes', 90, 'terms', jsonb_build_object('zh_hk', '', 'en', ''), 'info', jsonb_build_object('address', '', 'phone', '', 'mapUrl', ''),
      'limits', jsonb_build_object('perSlot', 8),
      'weekly', (SELECT jsonb_object_agg(d, '[{"label":"Lunch","first":"12:00","last":"14:30"},{"label":"Dinner","first":"18:00","last":"21:00"}]'::jsonb)
                   FROM unnest(ARRAY['mon','tue','wed','thu','fri','sat','sun']) d))));

INSERT INTO user_tenants (user_id, restaurant_id, role) VALUES (:'owner_id', :'RID', 'admin');

INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, decided_at, decided_by, source, notify_diner)
VALUES (:'RID', '+85291000001', 'Seated Twelve', 4, '2026-12-05', '12:00', 'confirmed', now(), :'owner_id', 'chat', true),
       (:'RID', '+85291000002', 'Seated Half Past', 4, '2026-12-05', '12:30', 'confirmed', now(), :'owner_id', 'chat', true);

INSERT INTO booking_tokens (token, restaurant_id, phone, source, expires_at)
VALUES ('walkbook019diner0000000000000000000000000000001', :'RID', '+85291234567', 'chat', now() + interval '2 days');
