SET SESSION default_transaction_read_only = on;
select json_build_object(
 'at', now(),
 'ro', current_setting('default_transaction_read_only'),
 'ledger_ge_108', (select json_agg(version order by version) from supabase_migrations.schema_migrations where version >= '108'),
 'inbox_rls', (select json_object_agg(relname, relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'inbox%'),
 'enabled', (select json_agg(restaurant_id) from inbox_enabled_restaurants),
 'inbox_parked', (select count(*) from inbox_status_parked),
 'inbox_conv_by_restaurant', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from inbox_conversations group by 1) t),
 'inbox_msg_by_restaurant', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from inbox_messages group by 1) t),
 'content_preview_nonnull', (select json_object_agg(coalesce(restaurant_id::text,'-'), n) from (select restaurant_id, count(*) n from whatsapp_messages where content_preview is not null group by 1) t),
 'members_unsubscribed_total', (select count(*) from members where status = 'unsubscribed'),
 'marketing_opted_out_total', (select count(*) from consent_records where category = 'marketing' and status = 'opted_out'),
 'consent_opted_out_by_category', (select json_object_agg(category, n) from (select category, count(*) n from consent_records where status = 'opted_out' group by 1) t)
) as p;
