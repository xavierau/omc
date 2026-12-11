SET SESSION default_transaction_read_only = on;
select json_build_object(
 'at', now(),
 'ro', current_setting('default_transaction_read_only'),
 'ledger_max', (select max(version) from supabase_migrations.schema_migrations),
 'ledger_gt_114', (select json_agg(version) from supabase_migrations.schema_migrations where version > '114'),
 'members_unsubscribed_total', (select count(*) from members where status = 'unsubscribed'),
 'members_unsubscribed_by_restaurant', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from members where status = 'unsubscribed' group by 1) t),
 'marketing_opted_out_total', (select count(*) from consent_records where category = 'marketing' and status = 'opted_out'),
 'marketing_opted_out_by_restaurant', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from consent_records where category = 'marketing' and status = 'opted_out' group by 1) t),
 'consent_opted_out_by_category', (select json_object_agg(category, n) from (select category, count(*) n from consent_records where status = 'opted_out' group by 1) t)
) as p;
