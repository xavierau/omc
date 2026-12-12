SET SESSION default_transaction_read_only = on;
select json_build_object(
 'at', now(),
 'ro', current_setting('default_transaction_read_only'),
 'ledger_max', (select max(version) from supabase_migrations.schema_migrations),
 'ledger_ge_114', (select json_agg(version order by version) from supabase_migrations.schema_migrations where version >= '114'),
 'columns', (select json_agg(json_build_object('name', column_name, 'type', data_type, 'nullable', is_nullable) order by column_name)
             from information_schema.columns
             where table_schema = 'public' and table_name = 'inbound_classifications'
               and column_name in ('outcome', 'opt_out_label', 'opt_out_confidence')),
 'checks', (select json_agg(json_build_object('name', conname, 'def', pg_get_constraintdef(oid)) order by conname)
            from pg_constraint where conrelid = 'public.inbound_classifications'::regclass and contype = 'c'),
 'rows_total', (select count(*) from inbound_classifications),
 'outcome_counts', (select json_object_agg(outcome, n) from (select outcome, count(*) n from inbound_classifications group by 1) t),
 'opt_out_label_counts', (select json_object_agg(coalesce(l, 'null'), n) from (select (to_jsonb(ic) ->> 'opt_out_label') l, count(*) n from inbound_classifications ic group by 1) t)
) as p;
