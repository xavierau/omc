-- BOOK-022 (owner 2026-12-02, ruling 1b; spec specs/2026-12-02-book-022-calendar-day-view-table):
-- a free-text Table on any booking ("T1", "T1+T2", "Bar 2"). Staff write it;
-- it is never shown to the guest on any channel.
--
-- - NULL = no table. The app trims it and stores '' as NULL (cleared).
-- - At most 20 characters, here as well as in the app.
-- - No table list, no seats, no history (spec: Out of scope / Not handled).
-- - Not in the 095 edit_version trigger's list, so a table change never
--   makes an open edit form stale and never moves edit_version.
--
-- Additive; apply AFTER 099–101 and BEFORE deploying the BOOK-022 code: the
-- dashboard reads (STAFF_COLUMNS) select the column. The old code never
-- reads it, so applying 102 first changes nothing for it.

ALTER TABLE booking_requests ADD COLUMN IF NOT EXISTS table_label text NULL;

ALTER TABLE booking_requests DROP CONSTRAINT IF EXISTS booking_requests_table_label_length;
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_table_label_length CHECK (char_length(table_label) <= 20);

COMMENT ON COLUMN booking_requests.table_label IS
  'BOOK-022: staff-only free-text table (trimmed, <= 20 chars, NULL = none). Never in a guest-facing read.';
