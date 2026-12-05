-- Backend hardening, part 2: row level security and privileges.
--
-- Principle: anything with business rules (bookings, booking_pets) is written
-- only by the backend (service role / security definer functions). Clients
-- keep RLS-protected access to what is safe to do directly.

-- A user may act as provider only if their profile role allows it.
create function public.is_caretaker(p_user uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1 from profiles where id = p_user and role in ('caretaker', 'both')
  );
$$;

-- bookings / booking_pets: no direct client writes ---------------------------
-- Previously an owner could insert a booking with status 'completed' and any
-- price, and either party could update any column (status, price, parties).
drop policy "owners create bookings" on bookings;
drop policy "participants update their bookings" on bookings;
revoke insert, update, delete on bookings from anon, authenticated;

drop policy "owners attach pets to their own bookings" on booking_pets;
revoke insert, update, delete on booking_pets from anon, authenticated;

-- provider_profiles ----------------------------------------------------------
-- reliability_score is computed by the backend; a provider must not be able
-- to set it. Exact coordinates are hidden from the public API (anon key is
-- public): search returns only a rounded position. The backend reads and
-- writes the exact position with the service role.
drop policy "providers manage their own provider profile" on provider_profiles;

create policy "caretakers create their own provider profile"
  on provider_profiles for insert
  with check (auth.uid() = user_id and public.is_caretaker(auth.uid()));

create policy "providers update their own provider profile"
  on provider_profiles for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "providers delete their own provider profile"
  on provider_profiles for delete
  using (auth.uid() = user_id);

revoke all on provider_profiles from anon, authenticated;
grant select (user_id, bio, location_label, service_radius_km, reliability_score, created_at, updated_at)
  on provider_profiles to anon, authenticated;
grant insert (user_id, bio, latitude, longitude, location_label, service_radius_km)
  on provider_profiles to authenticated;
grant update (bio, latitude, longitude, location_label, service_radius_km)
  on provider_profiles to authenticated;
grant delete on provider_profiles to authenticated;

-- services -------------------------------------------------------------------
-- Inactive services are hidden from the public, but stay visible to their
-- provider and to owners who already booked them.
drop policy "services are publicly readable" on services;
drop policy "providers manage their own services" on services;

create policy "active services are publicly readable"
  on services for select
  using (
    is_active
    or auth.uid() = provider_id
    or exists (
      select 1 from bookings b
      where b.service_id = services.id and b.owner_id = auth.uid()
    )
  );

create policy "caretakers create their own services"
  on services for insert
  with check (auth.uid() = provider_id and public.is_caretaker(auth.uid()));

create policy "providers update their own services"
  on services for update
  using (auth.uid() = provider_id)
  with check (auth.uid() = provider_id);

create policy "providers delete their own services"
  on services for delete
  using (auth.uid() = provider_id);

-- availability ---------------------------------------------------------------
drop policy "providers manage their own availability" on availability;

create policy "caretakers create their own availability"
  on availability for insert
  with check (auth.uid() = provider_id and public.is_caretaker(auth.uid()));

create policy "providers update their own availability"
  on availability for update
  using (auth.uid() = provider_id)
  with check (auth.uid() = provider_id);

create policy "providers delete their own availability"
  on availability for delete
  using (auth.uid() = provider_id);

-- reviews --------------------------------------------------------------------
-- Insert policy stays (owner of a completed booking). Reviews are immutable,
-- and provider_id is never client-supplied (filled by trigger).
revoke insert, update, delete on reviews from anon, authenticated;
grant insert (booking_id, reviewer_id, rating, comment) on reviews to authenticated;

-- messages -------------------------------------------------------------------
-- Messages belong to a booking and only between its two parties. (Free-form
-- messages to arbitrary users were a spam vector; pre-booking questions go in
-- the optional message of the booking request.) A recipient may only mark a
-- message as read.
drop policy "users send messages as themselves" on messages;

create policy "booking parties send messages to each other"
  on messages for insert
  with check (
    auth.uid() = sender_id
    and booking_id is not null
    and exists (
      select 1 from bookings b
      where b.id = messages.booking_id
        and (
          (b.owner_id = messages.sender_id and b.provider_id = messages.recipient_id)
          or (b.provider_id = messages.sender_id and b.owner_id = messages.recipient_id)
        )
    )
  );

create policy "recipients mark messages as read"
  on messages for update
  using (auth.uid() = recipient_id)
  with check (auth.uid() = recipient_id);

revoke insert, update, delete on messages from anon, authenticated;
grant insert (booking_id, sender_id, recipient_id, content) on messages to authenticated;
grant update (read_at) on messages to authenticated;
