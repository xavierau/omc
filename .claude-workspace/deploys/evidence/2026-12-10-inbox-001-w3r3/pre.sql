SET SESSION default_transaction_read_only = on;
select json_build_object(
 'at', now(),
 'ro', current_setting('default_transaction_read_only'),
 'ledger_max', (select max(version) from supabase_migrations.schema_migrations),
 'ledger_ge_109', (select json_agg(version) from supabase_migrations.schema_migrations where version >= '109'),
 'inbox_tables', json_build_object('c', to_regclass('public.inbox_conversations'), 'm', to_regclass('public.inbox_messages'), 'e', to_regclass('public.inbox_enabled_restaurants')),
 'content_preview_nonnull', (select json_object_agg(coalesce(restaurant_id::text,'-'), n) from (select restaurant_id, count(*) n from whatsapp_messages where content_preview is not null group by 1) t),
 'members_unsubscribed', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from members where status = 'unsubscribed' group by 1) t),
 'members_unsubscribed_total', (select count(*) from members where status = 'unsubscribed'),
 'marketing_opted_out', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from consent_records where category = 'marketing' and status = 'opted_out' group by 1) t),
 'marketing_opted_out_total', (select count(*) from consent_records where category = 'marketing' and status = 'opted_out'),
 'consent_opted_out_by_category', (select json_object_agg(category, n) from (select category, count(*) n from consent_records where status = 'opted_out' group by 1) t)
) as p;
