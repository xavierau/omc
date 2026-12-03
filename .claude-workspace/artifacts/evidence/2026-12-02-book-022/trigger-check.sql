-- BOOK-022 review finding 1, on the isolated stack (rolled back): a change request inherits its original's table,
-- and confirm_booking_change leaves the table on the confirmed new row.
\set ON_ERROR_STOP 1
BEGIN;
\set RID '22222222-2222-4222-8222-222222222222'
SELECT id AS orig FROM booking_requests WHERE restaurant_id = :'RID' AND name = '陳生' AND booking_time = '19:00' \gset
INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, replaces_booking_id)
VALUES (:'RID', '+85291000005', '陳生', 4, '2026-12-04', '20:00', 'pending', 'chat', :'orig') RETURNING id AS change, table_label AS change_table_at_insert \gset
SELECT :'change_table_at_insert' AS change_table_at_insert;
SELECT count(*) AS confirmed_rows FROM confirm_booking_change(:'change'::uuid, :'RID'::uuid, (SELECT user_id FROM user_tenants WHERE restaurant_id = :'RID' LIMIT 1), now());
SELECT name, booking_time, status, coalesce(table_label, '<null>') AS table_label FROM booking_requests WHERE id IN (:'orig', :'change') ORDER BY booking_time;
-- A change row given its own table keeps it.
INSERT INTO booking_requests (restaurant_id, phone, name, party_size, booking_date, booking_time, status, source, replaces_booking_id, table_label)
VALUES (:'RID', '+85291000006', 'Mr Ho', 2, '2026-12-04', '20:30', 'pending', 'chat', (SELECT id FROM booking_requests WHERE restaurant_id = :'RID' AND name = 'Mr Ho'), 'T9') RETURNING table_label AS own_table_kept;
ROLLBACK;
