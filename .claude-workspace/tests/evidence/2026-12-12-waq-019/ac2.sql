\set ON_ERROR_STOP 1
\echo '== WAQ-019 AC-2: migration 117 on wt16 slot Postgres (001..116 + 117), one rolled-back transaction'
SELECT proname AS new_fn FROM pg_proc WHERE proname = 'marketing_opted_out_phones';
BEGIN;
INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('11111111-0000-4000-8000-000000000019', 'WAQ-019 AC-2', 'waq019-ac2', '+85230000019');
INSERT INTO pos_integrations (id, restaurant_id, provider, name, webhook_secret, status)
  VALUES ('22222222-0000-4000-8000-000000000019', '11111111-0000-4000-8000-000000000019', 'eats365', 'E365', 'x', 'active');
INSERT INTO members (id, restaurant_id, phone, name, points_balance, status) VALUES
  ('33333333-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000019', '+85291110001', 'Unsubscribed Diner', 40, 'unsubscribed'),
  ('33333333-0000-4000-8000-000000000002', '11111111-0000-4000-8000-000000000019', '+85291110002', 'Active Diner', 10, 'active');
INSERT INTO coupons (id, restaurant_id, member_id, type, code, status, is_active, discount_type, discount_value)
  VALUES ('44444444-0000-4000-8000-000000000001', '11111111-0000-4000-8000-000000000019', '33333333-0000-4000-8000-000000000001',
          'promo', 'WAQ019A', 'active', true, 'percentage', 10);

\echo '-- (a) eats365_redeem_coupon for the UNSUBSCRIBED member with an active coupon (as service_role):'
SET ROLE service_role;
SELECT public.eats365_redeem_coupon('22222222-0000-4000-8000-000000000019', '11111111-0000-4000-8000-000000000019',
  '33333333-0000-4000-8000-000000000001', '44444444-0000-4000-8000-000000000001', 'ac2-tok') - 'reference_id' AS redeem_outcome;
RESET ROLE;
SELECT status, current_uses FROM coupons WHERE id = '44444444-0000-4000-8000-000000000001';

\echo '-- (b) STOP history for +85291110001: an opted_in row revoked to opted_out (what revokeConsent does)'
INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, source, captured_at)
  VALUES ('11111111-0000-4000-8000-000000000019', '33333333-0000-4000-8000-000000000001', '+85291110001', 'marketing', 'opted_in', 'whatsapp_optin_keyword', now() - interval '30 days');
UPDATE consent_records SET status = 'opted_out', revoked_at = now() WHERE phone_e164 = '+85291110001' AND restaurant_id = '11111111-0000-4000-8000-000000000019';
INSERT INTO import_batch (id, restaurant_id, source, date_range_start, date_range_end, consent_text_shown, consent_channel, row_count)
  VALUES ('55555555-0000-4000-8000-000000000019', '11111111-0000-4000-8000-000000000019', 'paper list 2024', '2024-01-01', '2024-12-31',
          'I agree to receive offers by WhatsApp from this restaurant', 'generic', 0);

\echo '-- marketing_opted_out_phones (opted-out phone, active-member phone with no consent, unknown phone):'
SET ROLE service_role;
SELECT public.marketing_opted_out_phones('11111111-0000-4000-8000-000000000019', ARRAY['+85291110001', '+85291110002', '+85299999999']) AS opted_out;
RESET ROLE;

\echo '-- (c) a contact-import consent insert (import_batch_id set, free-text source) over the latest opted_out row:'
SAVEPOINT import_try;
\set ON_ERROR_STOP 0
INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, consent_grade, source, captured_at, import_batch_id)
  VALUES ('11111111-0000-4000-8000-000000000019', '33333333-0000-4000-8000-000000000001', '+85291110001', 'marketing', 'opted_in', 'weak',
          'paper list 2024', '2024-12-31', '55555555-0000-4000-8000-000000000019');
\set ON_ERROR_STOP 1
ROLLBACK TO SAVEPOINT import_try;
SELECT count(*) AS import_rows_written FROM consent_records WHERE import_batch_id = '55555555-0000-4000-8000-000000000019';

\echo '-- (d) the member own START re-opt-in (source whatsapp_start_keyword) over the same opted_out row:'
INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, source, captured_at)
  VALUES ('11111111-0000-4000-8000-000000000019', '33333333-0000-4000-8000-000000000001', '+85291110001', 'marketing', 'opted_in', 'whatsapp_start_keyword', now())
  RETURNING status, source;
\echo '-- after START the latest row is opted_in, so the phone is no longer reported as opted out:'
SET ROLE service_role;
SELECT public.marketing_opted_out_phones('11111111-0000-4000-8000-000000000019', ARRAY['+85291110001']) AS opted_out_after_start;
RESET ROLE;

\echo '-- (e) marketing audiences still exclude unsubscribed: both members carry one tag; 067 count + 079 selection:'
INSERT INTO tags (id, restaurant_id, name) VALUES ('66666666-0000-4000-8000-000000000019', '11111111-0000-4000-8000-000000000019', 'waq019');
INSERT INTO member_tags (member_id, tag_id, restaurant_id) VALUES
  ('33333333-0000-4000-8000-000000000001', '66666666-0000-4000-8000-000000000019', '11111111-0000-4000-8000-000000000019'),
  ('33333333-0000-4000-8000-000000000002', '66666666-0000-4000-8000-000000000019', '11111111-0000-4000-8000-000000000019');
SET ROLE service_role;
SELECT public.count_active_members_by_tags('11111111-0000-4000-8000-000000000019', ARRAY['66666666-0000-4000-8000-000000000019']::uuid[]) AS tag_audience_count;
SELECT name, status FROM public.active_members_by_tags('11111111-0000-4000-8000-000000000019', ARRAY['66666666-0000-4000-8000-000000000019']::uuid[], 100, 0);
RESET ROLE;
ROLLBACK;
\echo '== rolled back; leftover rows for the AC-2 restaurant:'
SELECT count(*) FROM restaurants WHERE id = '11111111-0000-4000-8000-000000000019';
