SET ROLE service_role;
SELECT (public.insert_booking_request_if_room('{"restaurant_id":"054d2eac-26ed-4ab0-b19e-907d8c2d22db","member_id":null,"phone":"+85291231804","name":"BOOK-018 Seeded Ho","party_size":2,"booking_date":"2026-12-08","booking_time":"19:00","notes":null,"source":"chat","campaign_id":null,"token":null}'::jsonb, NULL, NULL, NULL, 10, NULL, 'awaiting_deposit', '{"id":"8aa29159-8feb-45ab-8f72-fe7392038559","provider_code":"stripe","account_id":null,"provider_account_id":"acct_1UgkeeBsmWz9nN6A","amount_minor":30000,"currency":"HKD","hold_expires_at":"2026-12-02T00:00:00Z","link_token_hash":"6e087ee036fc2598c2651a2da6856925e5f01bc06b6d7c764c8626cdd7ca6fc1"}'::jsonb, 3))->>'ok';
SELECT count(*) FROM public.lapse_expired_booking_deposits(10, '8aa29159-8feb-45ab-8f72-fe7392038559');
SELECT public.mark_booking_deposit_paid('8aa29159-8feb-45ab-8f72-fe7392038559', 'pi_seeded_b018_ho', now())->>'outcome';
SELECT public.record_booking_deposit_refund_ref('8aa29159-8feb-45ab-8f72-fe7392038559', 1, 're_seeded_b018_ho_1');
SELECT count(*) FROM public.finish_booking_deposit_refund_with_failure('8aa29159-8feb-45ab-8f72-fe7392038559', NULL, 're_seeded_b018_ho_1', 'provider', 'other');
RESET ROLE;
UPDATE booking_deposits SET refund_attempts = 5 WHERE id = '8aa29159-8feb-45ab-8f72-fe7392038559';
SELECT status||'|'||refund_reason||'|'||refund_attempts||'|'||refund_card_unavailable FROM booking_deposits WHERE id = '8aa29159-8feb-45ab-8f72-fe7392038559';
