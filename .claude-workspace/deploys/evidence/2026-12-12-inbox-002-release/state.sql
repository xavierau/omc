SET SESSION default_transaction_read_only = on;
select json_build_object(
 'at', now(),
 'ro', current_setting('default_transaction_read_only'),
 'ledger_ge_113', (select json_agg(version order by version) from supabase_migrations.schema_migrations where version >= '113'),
 'conv_assign_cols', (select json_agg(column_name::text order by column_name) from information_schema.columns where table_schema='public' and table_name='inbox_conversations' and column_name in ('assigned_user_id','assigned_at')),
 'live_signals_table', to_regclass('public.inbox_live_signals')::text,
 'live_signals_rls', (select json_build_object('rls', relrowsecurity, 'replident', relreplident) from pg_class where oid = to_regclass('public.inbox_live_signals')),
 'live_signals_policies', (select json_agg(json_build_object('name', policyname, 'cmd', cmd, 'roles', roles)) from pg_policies where schemaname='public' and tablename='inbox_live_signals'),
 'live_signals_grants', (select json_agg(grantee||':'||privilege_type order by grantee, privilege_type) from information_schema.role_table_grants where table_schema='public' and table_name='inbox_live_signals'),
 'realtime_pub_inbox', (select json_agg(tablename::text order by tablename) from pg_publication_tables where pubname='supabase_realtime' and tablename like 'inbox%'),
 'inbox_triggers', (select json_agg(tgrelid::regclass::text||':'||tgname order by tgname) from pg_trigger where not tgisinternal and tgrelid in (to_regclass('public.inbox_messages'), to_regclass('public.inbox_conversations'))),
 'inbox_fns', (select json_agg(proname::text order by proname) from pg_proc where pronamespace='public'::regnamespace and proname in ('inbox_claim_conversation','inbox_assign_conversation','discard_inbox_staff_send','inbox_emit_live_signal','list_inbox_conversations','finish_inbox_staff_send','finish_inbox_retry')),
 'enabled', (select json_agg(restaurant_id) from inbox_enabled_restaurants),
 'inbox_conv_by_restaurant', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from inbox_conversations group by 1) t),
 'inbox_msg_by_restaurant', (select json_object_agg(restaurant_id::text, n) from (select restaurant_id, count(*) n from inbox_messages group by 1) t),
 'members_unsubscribed_total', (select count(*) from members where status = 'unsubscribed'),
 'marketing_opted_out_total', (select count(*) from consent_records where category = 'marketing' and status = 'opted_out')
) as p;
