-- MEM-005 r1 walk seed. FAKE data only. Local stack only (isolated `supabase start`, project
-- whatsapp-crm-mem005, DB 127.0.0.1:57722), on top of ../2026-12-12-mem-005/seed-walk.sql (same tenant).
-- Member R (魏詠詩 Wing-sze Ngai): the opt-in prompt row (source inbound_first_<wamid>, written pending by
--   prompt-marketing-optin.ts) rejected with NO, as reject-marketing-optin.ts leaves it: opted_out,
--   revoked_at set, granted_at NULL, plus its consent_revoked event.
-- Member S (Ōtsuka-Smith, Renée): a my_card_<member> pending row, then STOP before answering.
-- Positive control: member A (陳大文) of the base seed, JOIN-captured opted_in row then STOP.
\set ON_ERROR_STOP 1
\set RID 05050505-0505-4505-8505-050505050505
\set MR  'dddddddd-0505-4505-8505-00000000000d'
\set MS  'ffffffff-0505-4505-8505-00000000000f'

DELETE FROM events WHERE member_id IN (:'MR', :'MS');
DELETE FROM consent_records WHERE restaurant_id = :'RID' AND phone_e164 IN ('+85291110004', '+85291110005');
DELETE FROM members WHERE id IN (:'MR', :'MS');

INSERT INTO members (id, restaurant_id, phone, name, points_balance, joined_at) VALUES
  (:'MR', :'RID', '+85291110004', '魏詠詩 Wing-sze Ngai', 0, '2026-12-02 11:00:00+08'),
  (:'MS', :'RID', '+85291110005', 'Ōtsuka-Smith, Renée', 0, '2026-12-03 15:00:00+08');

INSERT INTO events (restaurant_id, member_id, type, data_json, created_at) VALUES
  (:'RID', :'MR', 'join', '{"source":"staff"}', '2026-12-02 11:00:00+08'),
  (:'RID', :'MR', 'consent_revoked', '{"source":"inbound_first_optin_rejected"}', '2026-12-02 11:04:00.3+08'),
  (:'RID', :'MS', 'join', '{"source":"staff"}', '2026-12-03 15:00:00+08'),
  (:'RID', :'MS', 'unsubscribe', '{}', '2026-12-03 15:20:00.3+08');

INSERT INTO consent_records (restaurant_id, member_id, phone_e164, category, status, consent_grade, source, captured_at, granted_at, revoked_at) VALUES
  (:'RID', :'MR', '+85291110004', 'marketing', 'opted_out', 'strong', 'inbound_first_wamid.HBgLODUyOTExMTAwMDQVAgASGBQ', '2026-12-02 11:01:00+08', NULL, '2026-12-02 11:04:00+08'),
  (:'RID', :'MS', '+85291110005', 'marketing', 'opted_out', 'strong', 'my_card_ffffffff-0505-4505-8505-00000000000f', '2026-12-03 15:05:00+08', NULL, '2026-12-03 15:20:00+08');
