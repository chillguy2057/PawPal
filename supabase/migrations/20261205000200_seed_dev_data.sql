-- Sample data for local development, so the whole team can test against
-- realistic data without creating it by hand each time.
--
-- This is NOT a schema migration (it adds rows, not structure) but lives in
-- supabase/migrations/ so it runs the same way as everything else, via the
-- SQL Editor. It is idempotent: every insert uses a fixed id with
-- ON CONFLICT DO NOTHING, so re-running it is harmless.
--
-- auth.users is inserted into directly (bypassing the real signup flow) so
-- the handle_new_user trigger creates the matching profiles row from the
-- metadata below, exactly as it would for a real signup.
--
-- WARNING: never run this against a production project — it creates
-- fake accounts and data.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- users --
-- 2 pure owners, 1 "both" (owner + caretaker), 1 pure caretaker.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token
)
select
  coalesce((select instance_id from auth.users limit 1), '00000000-0000-0000-0000-000000000000'),
  u.id, 'authenticated', 'authenticated', u.email,
  crypt('Password123!', gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb, u.meta, now(), now(), '', ''
from (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'owner.mari@example.test',
    '{"first_name":"Mari","last_name":"Tamm","role":"owner"}'::jsonb),
  ('22222222-2222-2222-2222-222222222222'::uuid, 'owner.jaan@example.test',
    '{"first_name":"Jaan","last_name":"Kask","role":"owner"}'::jsonb),
  ('33333333-3333-3333-3333-333333333333'::uuid, 'provider.anna@example.test',
    '{"first_name":"Anna","last_name":"Kukk","role":"both"}'::jsonb),
  ('44444444-4444-4444-4444-444444444444'::uuid, 'provider.peeter@example.test',
    '{"first_name":"Peeter","last_name":"Lepp","role":"caretaker"}'::jsonb)
) as u(id, email, meta)
on conflict (id) do nothing;

-- profiles rows for the 4 users above were created automatically by the
-- handle_new_user trigger.

-- Supabase Auth's email/password login looks the user up via auth.identities,
-- not auth.users alone — without a matching identity row, signing in with
-- these accounts fails. identities.id is reused as the user's own id, purely
-- so this insert stays idempotent (ON CONFLICT DO NOTHING on a fixed id).
insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
select u.id, u.id, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', u.id::text, now(), now(), now()
from (values
  ('11111111-1111-1111-1111-111111111111'::uuid, 'owner.mari@example.test'),
  ('22222222-2222-2222-2222-222222222222'::uuid, 'owner.jaan@example.test'),
  ('33333333-3333-3333-3333-333333333333'::uuid, 'provider.anna@example.test'),
  ('44444444-4444-4444-4444-444444444444'::uuid, 'provider.peeter@example.test')
) as u(id, email)
on conflict (id) do nothing;

-- ----------------------------------------------------------------- pets --
insert into pets (id, owner_id, name, animal_type, category_id, notes) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
    'Nublu', 'Dog', (select id from animal_categories where name = 'dog'), 'Friendly labrador, loves walks.'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111',
    'Fisu', 'Hamster', (select id from animal_categories where name = 'small_mammal'), null),
  ('aaaaaaaa-0000-0000-0000-000000000003', '22222222-2222-2222-2222-222222222222',
    'Miisu', 'Cat', (select id from animal_categories where name = 'cat'), 'Shy around strangers.')
on conflict (id) do nothing;

-- ----------------------------------------------------- provider profiles --
insert into provider_profiles (user_id, bio, latitude, longitude, location_label, service_radius_km) values
  ('33333333-3333-3333-3333-333333333333',
    'Dog lover with 5 years of pet-sitting experience in Tallinn.', 59.437, 24.7536, 'Tallinn', 15),
  ('44444444-4444-4444-4444-444444444444',
    'Available for short visits and feeding around Tartu.', 58.3776, 26.7290, 'Tartu', 10)
on conflict (user_id) do nothing;

-- ------------------------------------------------------------- services --
insert into services (id, provider_id, service_type, description, price, duration_minutes, max_animals) values
  ('bbbbbbbb-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333',
    'dog_walking', '30-minute neighbourhood walk.', 15, 30, 2),
  ('bbbbbbbb-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333',
    'pet_sitting', 'In-home sitting, half a day.', 25, 240, 2),
  ('bbbbbbbb-0000-0000-0000-000000000003', '44444444-4444-4444-4444-444444444444',
    'feeding_visit', 'Quick feeding and water check.', 10, 20, 1)
on conflict (id) do nothing;

insert into service_animal_categories (service_id, category_id)
select 'bbbbbbbb-0000-0000-0000-000000000001'::uuid, id from animal_categories where name = 'dog'
union all
select 'bbbbbbbb-0000-0000-0000-000000000002'::uuid, id from animal_categories where name in ('dog', 'cat', 'small_mammal')
union all
select 'bbbbbbbb-0000-0000-0000-000000000003'::uuid, id from animal_categories where name in ('cat', 'small_mammal')
on conflict do nothing;

-- ---------------------------------------------------------- availability --
insert into availability (id, provider_id, start_time, end_time) values
  ('cccccccc-0000-0000-0000-000000000001', '33333333-3333-3333-3333-333333333333',
    now() + interval '1 day', now() + interval '1 day 4 hours'),
  ('cccccccc-0000-0000-0000-000000000002', '33333333-3333-3333-3333-333333333333',
    now() + interval '3 days', now() + interval '3 days 4 hours'),
  ('cccccccc-0000-0000-0000-000000000003', '44444444-4444-4444-4444-444444444444',
    now() + interval '2 days', now() + interval '2 days 2 hours')
on conflict (id) do nothing;

-- ------------------------------------------------------------- bookings --
-- One of each interesting status: completed (with a review), confirmed
-- (upcoming), pending (awaiting the provider), cancelled (by the owner).
insert into bookings (
  id, owner_id, provider_id, service_id, start_time, end_time, status, agreed_price,
  responded_at, confirmed_at, started_at, completed_at, cancelled_by, cancel_reason, cancelled_at
) values
  ('dddddddd-0000-0000-0000-000000000001',
    '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333',
    'bbbbbbbb-0000-0000-0000-000000000001',
    now() - interval '7 days', now() - interval '7 days' + interval '30 minutes',
    'completed', 15,
    now() - interval '8 days', now() - interval '8 days', now() - interval '7 days',
    now() - interval '7 days' + interval '30 minutes', null, null, null),
  ('dddddddd-0000-0000-0000-000000000002',
    '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333',
    'bbbbbbbb-0000-0000-0000-000000000002',
    now() + interval '3 days', now() + interval '3 days 4 hours',
    'confirmed', 25,
    now() + interval '1 day', now() + interval '1 day', null, null, null, null, null),
  ('dddddddd-0000-0000-0000-000000000003',
    '22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444',
    'bbbbbbbb-0000-0000-0000-000000000003',
    now() + interval '2 days', now() + interval '2 days 20 minutes',
    'pending', 10,
    null, null, null, null, null, null, null),
  ('dddddddd-0000-0000-0000-000000000004',
    '22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333333',
    'bbbbbbbb-0000-0000-0000-000000000001',
    now() + interval '5 days', now() + interval '5 days' + interval '30 minutes',
    'cancelled', 15,
    now() - interval '1 day', null, null, null,
    '22222222-2222-2222-2222-222222222222', 'Change of plans.', now() - interval '1 day')
on conflict (id) do nothing;

insert into booking_pets (booking_id, pet_id) values
  ('dddddddd-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('dddddddd-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001'),
  ('dddddddd-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002'),
  ('dddddddd-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000003'),
  ('dddddddd-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001')
on conflict do nothing;

-- -------------------------------------------------------------- reviews --
-- provider_id is filled automatically by the reviews_fill_provider trigger.
insert into reviews (id, booking_id, reviewer_id, rating, comment) values
  ('eeeeeeee-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001',
    '11111111-1111-1111-1111-111111111111', 5, 'Nublu had a great time, very reliable!')
on conflict (id) do nothing;

-- ------------------------------------------------------------- messages --
insert into messages (id, booking_id, sender_id, recipient_id, content) values
  ('ffffffff-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000003',
    '22222222-2222-2222-2222-222222222222', '44444444-4444-4444-4444-444444444444',
    'Hi! Miisu is a bit shy, just so you know.'),
  ('ffffffff-0000-0000-0000-000000000002', 'dddddddd-0000-0000-0000-000000000003',
    '44444444-4444-4444-4444-444444444444', '22222222-2222-2222-2222-222222222222',
    'No problem, I will take it slow with her.')
on conflict (id) do nothing;
