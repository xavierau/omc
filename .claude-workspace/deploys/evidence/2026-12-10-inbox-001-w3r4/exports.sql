SET SESSION default_transaction_read_only = on;
select json_build_object('at', now(),
 'restaurants', (select json_agg(json_build_object('id', id, 'name', name, 'status', status) order by name) from restaurants),
 'restaurants_count', (select count(*) from restaurants),
 'agent_silences', (select count(*) from agent_silences),
 'whatsapp_messages', (select count(*) from whatsapp_messages),
 'members', (select count(*) from members),
 'consent_records', (select count(*) from consent_records)) as p;
