\set ON_ERROR_STOP 1
BEGIN;
\i supabase/migrations/113_inbox_restaurant_switch.sql
-- scratch rows inside the txn only (+999 phones)
INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES
  ('11300000-0000-4000-8000-000000000001', 'mig113 off', 'mig113-off', '+85230000113'),
  ('11300000-0000-4000-8000-000000000002', 'mig113 on', 'mig113-on', '+85230000114');
SELECT 'default-off', count(*) FROM inbox_enabled_restaurants WHERE restaurant_id IN ('11300000-0000-4000-8000-000000000001', '11300000-0000-4000-8000-000000000002');
INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('11300000-0000-4000-8000-000000000002', 'INBOX-001 pilot') ON CONFLICT (restaurant_id) DO NOTHING;
INSERT INTO inbox_enabled_restaurants (restaurant_id, note) VALUES ('11300000-0000-4000-8000-000000000002', 'again') ON CONFLICT (restaurant_id) DO NOTHING;
SELECT 'switch-on-idempotent', count(*), min(note) FROM inbox_enabled_restaurants WHERE restaurant_id = '11300000-0000-4000-8000-000000000002';
INSERT INTO whatsapp_messages (id, restaurant_id, phone_e164, direction, category, message_type, content_preview, raw_send_response, status, queued_at) VALUES
  ('11300000-0000-4000-8000-0000000000a1', '11300000-0000-4000-8000-000000000001', '+99900001131', 'outbound', 'utility', 'text', 'off old', '{"a":1}', 'delivered', now() - interval '120 days'),
  ('11300000-0000-4000-8000-0000000000a2', '11300000-0000-4000-8000-000000000002', '+99900001132', 'outbound', 'utility', 'text', 'on old', '{"a":1}', 'delivered', now() - interval '120 days'),
  ('11300000-0000-4000-8000-0000000000a3', '11300000-0000-4000-8000-000000000002', '+99900001132', 'outbound', 'utility', 'text', 'on new', NULL, 'delivered', now() - interval '10 days');
SELECT 'prune', wa_messages_purged >= 1 FROM run_inbox_prune(90, 12);
SELECT 'wa', id, coalesce(content_preview, 'null'), coalesce(raw_send_response::text, 'null') FROM whatsapp_messages WHERE id::text LIKE '11300000-0000-4000-8000-0000000000a%' ORDER BY id;
SELECT 'grants', grantee, privilege_type FROM information_schema.role_table_grants WHERE table_name = 'inbox_enabled_restaurants' AND grantee IN ('anon','authenticated','service_role','PUBLIC') ORDER BY 2,3;
SELECT 'fn-grants', grantee FROM information_schema.routine_privileges WHERE routine_name = 'run_inbox_prune' AND grantee IN ('anon','authenticated','service_role','PUBLIC') ORDER BY 2;
SELECT 'rls', relrowsecurity FROM pg_class WHERE relname = 'inbox_enabled_restaurants';
DELETE FROM inbox_enabled_restaurants WHERE restaurant_id = '11300000-0000-4000-8000-000000000002';
SELECT 'switch-off', count(*) FROM inbox_enabled_restaurants WHERE restaurant_id = '11300000-0000-4000-8000-000000000002';
DELETE FROM restaurants WHERE id = '11300000-0000-4000-8000-000000000001';
ROLLBACK;
SELECT 'after-rollback', to_regclass('public.inbox_enabled_restaurants') IS NULL;
