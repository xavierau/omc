-- MEM-005 AC-4: the expected number of History items for member B, by the stream definitions
-- (member-history-streams.ts), counted straight from the tables.
\set RID '05050505-0505-4505-8505-050505050505'
\set MB  'bbbbbbbb-0505-4505-8505-00000000000b'
\set PH  '+85291110002'
SELECT
  (SELECT count(*) FROM events WHERE restaurant_id = :'RID' AND member_id = :'MB') AS events,
  (SELECT count(*) FROM whatsapp_messages WHERE restaurant_id = :'RID' AND member_id = :'MB') AS messages,
  (SELECT count(*) FROM consent_records WHERE restaurant_id = :'RID' AND (member_id = :'MB' OR phone_e164 = :'PH')
     AND (granted_at IS NOT NULL OR status IN ('opted_in','opted_out'))) AS consent_granted,
  (SELECT count(*) FROM consent_records WHERE restaurant_id = :'RID' AND (member_id = :'MB' OR phone_e164 = :'PH') AND revoked_at IS NOT NULL) AS consent_revoked,
  (SELECT count(*) FROM coupons WHERE restaurant_id = :'RID' AND member_id = :'MB') AS coupons,
  (SELECT count(*) FILTER (WHERE true) + count(decided_at) + count(cancelled_at) + count(no_show_marked_at) + count(checked_in_at)
     FROM booking_requests WHERE restaurant_id = :'RID' AND member_id = :'MB' AND status NOT IN ('unverified','lapsed','awaiting_deposit')) AS booking_items;
