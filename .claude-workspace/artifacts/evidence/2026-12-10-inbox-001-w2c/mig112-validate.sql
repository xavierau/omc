\set ON_ERROR_STOP 1
BEGIN;
\i supabase/migrations/112_inbox_early_receipts_and_staff_send.sql
-- scratch rows inside the txn only
INSERT INTO restaurants (id, name, slug, whatsapp_number) VALUES ('11200000-0000-4000-8000-000000000001', 'mig112 validate', 'mig112-validate', '+85230000112');
SELECT 'advances', inbox_status_advances('delivered','sent'), inbox_status_advances('sent','read'), inbox_status_advances('failed','read'), inbox_status_advances('read','failed'), inbox_status_advances('sent', NULL);
SELECT 'park1', park_inbox_status('11200000-0000-4000-8000-000000000001', 'wamid.v1', 'delivered', NULL);
SELECT 'park2', park_inbox_status('11200000-0000-4000-8000-000000000001', 'wamid.v1', 'failed', '131026 Message undeliverable');
SELECT 'park3-backward-ignored', park_inbox_status('11200000-0000-4000-8000-000000000001', 'wamid.v1', 'read', NULL);
SELECT 'parked', status, status_error FROM inbox_status_parked WHERE provider_message_id = 'wamid.v1';
SELECT 'auto', record_inbox_automated('11200000-0000-4000-8000-000000000001', '+99900001120', 'wamid.v1', now(), 'text', NULL, NULL, NULL) IS NOT NULL;
SELECT 'auto-row', status, status_error FROM inbox_messages WHERE provider_message_id = 'wamid.v1';
SELECT 'parked-left', count(*) FROM inbox_status_parked WHERE provider_message_id = 'wamid.v1';
SELECT 'exists', park_inbox_status('11200000-0000-4000-8000-000000000001', 'wamid.v1', 'read', NULL);
-- staff: pending then finish
SELECT id AS conv FROM inbox_conversations WHERE phone_e164 = '+99900001120' \gset
SELECT record_inbox_staff_send('11200000-0000-4000-8000-000000000001', :'conv', gen_random_uuid(), now(), NULL, 'text', NULL, NULL, NULL, 'pending', NULL) AS pend \gset
SELECT 'pending-no-handover', handoff_at IS NULL FROM inbox_conversations WHERE id = :'conv';
SELECT 'park-staff', park_inbox_status('11200000-0000-4000-8000-000000000001', 'wamid.v2', 'delivered', NULL);
SELECT 'finish', finish_inbox_staff_send('11200000-0000-4000-8000-000000000001', :'pend', 'sent', 'wamid.v2', NULL);
SELECT 'finish-again', finish_inbox_staff_send('11200000-0000-4000-8000-000000000001', :'pend', 'sent', 'wamid.v2', NULL);
SELECT 'staff-row', status FROM inbox_messages WHERE id = :'pend';
SELECT 'handover', handoff_reason FROM inbox_conversations WHERE id = :'conv';
SELECT 'grants', grantee, routine_name FROM information_schema.routine_privileges WHERE routine_name IN ('park_inbox_status','finish_inbox_staff_send','inbox_status_lock','inbox_apply_parked_status') AND grantee IN ('anon','authenticated','service_role','PUBLIC') ORDER BY 3,2;
ROLLBACK;
SELECT 'after-rollback', to_regclass('public.inbox_status_parked') IS NULL;
