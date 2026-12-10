\set ON_ERROR_STOP 1
BEGIN;
-- scratch rows inside the txn only (+999 phones)
INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('11400000-0000-4000-8000-000000000001', 'mig114', 'mig114', '+85230000114');
INSERT INTO inbox_conversations (id, restaurant_id, phone_e164, unread_count, last_message_at, resolved_at) VALUES
  ('11400000-0000-4000-8000-0000000000c1', '11400000-0000-4000-8000-000000000001', '+99900001141', 2, now(), NULL),
  ('11400000-0000-4000-8000-0000000000c2', '11400000-0000-4000-8000-000000000001', '+99900001142', 3, now(), NULL);
SELECT 'before-114-all-open', inbox_unread_total('11400000-0000-4000-8000-000000000001');
UPDATE inbox_conversations SET resolved_at = now() WHERE id = '11400000-0000-4000-8000-0000000000c1';
SELECT 'before-114-one-resolved', inbox_unread_total('11400000-0000-4000-8000-000000000001');
\i supabase/migrations/114_inbox_unread_total_open_only.sql
SELECT 'after-114-one-resolved', inbox_unread_total('11400000-0000-4000-8000-000000000001');
UPDATE inbox_conversations SET resolved_at = NULL WHERE id = '11400000-0000-4000-8000-0000000000c1';
SELECT 'after-114-reopened', inbox_unread_total('11400000-0000-4000-8000-000000000001');
SELECT 'after-114-other-restaurant', inbox_unread_total('11400000-0000-4000-8000-0000000000ff');
\i supabase/migrations/114_inbox_unread_total_open_only.sql
SELECT 'idempotent-rerun', inbox_unread_total('11400000-0000-4000-8000-000000000001');
SELECT 'fn-grants', grantee, privilege_type FROM information_schema.routine_privileges WHERE routine_name = 'inbox_unread_total' AND grantee IN ('anon','authenticated','service_role','PUBLIC') ORDER BY 2;
SELECT 'secdef-stable', prosecdef, provolatile FROM pg_proc WHERE proname = 'inbox_unread_total';
ROLLBACK;
SELECT 'after-rollback-old-body', position('resolved_at' in prosrc) = 0 FROM pg_proc WHERE proname = 'inbox_unread_total';
