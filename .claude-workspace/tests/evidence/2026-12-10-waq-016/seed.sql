-- WAQ-016 local walk seed. Fake tenant and fake phones only.
insert into restaurants (id, name, slug, whatsapp_number, kapso_phone_number_id, default_language)
values ('11111111-1111-4111-8111-111111111016', 'WAQ-016 Walk Kitchen', 'waq-016-walk-kitchen', '+85230000016', 'pn-waq016-local', 'zh_hk');
insert into members (id, restaurant_id, phone, name, points_balance, preferred_language)
values ('22222222-2222-4222-8222-222222222016', '11111111-1111-4111-8111-111111111016', '+85200000016', 'Walk Diner 016', 50, 'zh_hk'),
       ('22222222-2222-4222-8222-222222222116', '11111111-1111-4111-8111-111111111016', '+85200000116', 'Control Diner 116', 0, 'zh_hk');
-- subject: opted in to marketing (JOIN keyword grant shape)
insert into consent_records (restaurant_id, member_id, phone_e164, category, status, consent_grade, source, source_reference, granted_at)
values ('11111111-1111-4111-8111-111111111016', '22222222-2222-4222-8222-222222222016', '+85200000016', 'marketing', 'opted_in', 'strong', 'whatsapp_join_keyword', 'wamid.seed.join', now());
-- the opt-in confirmation template (UTILITY, approved)
insert into whatsapp_templates (id, restaurant_id, meta_template_id, name, language, category, status, components)
values ('33333333-3333-4333-8333-333333333016', '11111111-1111-4111-8111-111111111016', 'meta-local-016', 'optin_confirmation_local', 'zh_HK', 'UTILITY', 'approved',
        '[{"type":"BODY","text":"想收到優惠？回覆 YES。"}]'::jsonb);
