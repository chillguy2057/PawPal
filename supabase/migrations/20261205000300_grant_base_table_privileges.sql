-- Fixes a gap from the original RLS setup (20261202000300_enable_rls_policies.sql):
-- it created RLS policies but never granted the underlying table-level
-- privileges. Because "grant API access to new tables automatically" was
-- turned off for this project, Postgres requires BOTH a table-level GRANT
-- and a passing RLS policy — a policy alone is not enough. Without the
-- GRANT, every query from anon/authenticated failed with
-- "permission denied for table X", before RLS was even evaluated.
--
-- provider_profiles already has working column-level grants from
-- 20261203000200_rls_hardening.sql and is not touched here. Tables that
-- hardening already revoked client writes from (bookings, booking_pets,
-- availability — now function-only for writes) only get SELECT here.

-- profiles: public read, self write.
grant select on profiles to anon, authenticated;
grant insert, update on profiles to authenticated;

-- animal_categories: public read-only reference data.
grant select on animal_categories to anon, authenticated;

-- pets: owner-managed, not public.
grant select, insert, update, delete on pets to authenticated;

-- service_animal_categories: public read, provider-managed.
grant select on service_animal_categories to anon, authenticated;
grant insert, update, delete on service_animal_categories to authenticated;

-- services: public read (RLS further restricts to is_active ones), provider-managed.
grant select on services to anon, authenticated;
grant insert, update, delete on services to authenticated;

-- availability: public read; writes are function-only (see availability_functions.sql).
grant select on availability to anon, authenticated;

-- bookings / booking_pets: participants only (RLS); writes are function-only.
grant select on bookings to authenticated;
grant select on booking_pets to authenticated;

-- reviews: public read; insert is already column-granted by rls_hardening.
grant select on reviews to anon, authenticated;

-- messages: participants only (RLS); insert/update(read_at) already
-- column-granted by rls_hardening.
grant select on messages to authenticated;
