SET SESSION default_transaction_read_only = on;
select json_agg(r) from (
  select (select json_object_agg(k, v) from jsonb_each(to_jsonb(c)) as e(k, v)
          where k ~ '(^id$|restaurant_id|status|_at$|count|sent|fail|total)' ) as r
  from campaigns c
  where greatest(c.created_at, coalesce((to_jsonb(c)->>'scheduled_at')::timestamptz, c.created_at),
                 coalesce((to_jsonb(c)->>'completed_at')::timestamptz, c.created_at)) > now() - interval '3 hours'
  order by c.created_at desc limit 5) t;
