alter table profiles enable row level security;
alter table pets enable row level security;
alter table provider_profiles enable row level security;
alter table animal_categories enable row level security;
alter table services enable row level security;
alter table service_animal_categories enable row level security;
alter table availability enable row level security;
alter table bookings enable row level security;
alter table booking_pets enable row level security;
alter table reviews enable row level security;
alter table messages enable row level security;

-- profiles: public read (names must be visible on provider cards/bookings),
-- a user may only create/update their own row.
create policy "profiles are publicly readable"
  on profiles for select
  using (true);

create policy "users manage their own profile"
  on profiles for insert
  with check (auth.uid() = id);

create policy "users update their own profile"
  on profiles for update
  using (auth.uid() = id);

-- pets: only the owner can manage their pets. A provider can see a pet's
-- details once it's attached to one of their bookings.
create policy "owners manage their own pets"
  on pets for all
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "providers can see pets in their bookings"
  on pets for select
  using (
    exists (
      select 1
      from booking_pets bp
      join bookings b on b.id = bp.booking_id
      where bp.pet_id = pets.id
        and b.provider_id = auth.uid()
    )
  );

-- provider_profiles: public read for search, only the provider can write.
create policy "provider profiles are publicly readable"
  on provider_profiles for select
  using (true);

create policy "providers manage their own provider profile"
  on provider_profiles for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- animal_categories: fixed reference data, readable by anyone, writable by
-- no one through the API (managed only via migrations).
create policy "animal categories are publicly readable"
  on animal_categories for select
  using (true);

-- services: public read for search, only the owning provider can write.
create policy "services are publicly readable"
  on services for select
  using (true);

create policy "providers manage their own services"
  on services for all
  using (auth.uid() = provider_id)
  with check (auth.uid() = provider_id);

-- service_animal_categories: public read (part of the public service
-- listing), only the owning provider can attach/detach categories.
create policy "service animal categories are publicly readable"
  on service_animal_categories for select
  using (true);

create policy "providers manage categories on their own services"
  on service_animal_categories for all
  using (
    exists (
      select 1 from services s
      where s.id = service_animal_categories.service_id
        and s.provider_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from services s
      where s.id = service_animal_categories.service_id
        and s.provider_id = auth.uid()
    )
  );

-- availability: public read so owners can see open slots, provider-only write.
create policy "availability is publicly readable"
  on availability for select
  using (true);

create policy "providers manage their own availability"
  on availability for all
  using (auth.uid() = provider_id)
  with check (auth.uid() = provider_id);

-- bookings: visible and editable only by the two parties involved.
create policy "participants can view their bookings"
  on bookings for select
  using (auth.uid() = owner_id or auth.uid() = provider_id);

create policy "owners create bookings"
  on bookings for insert
  with check (auth.uid() = owner_id);

create policy "participants update their bookings"
  on bookings for update
  using (auth.uid() = owner_id or auth.uid() = provider_id);

-- booking_pets: visible to either party of the related booking; only the
-- owner can attach pets when creating the booking.
create policy "participants view booking_pets"
  on booking_pets for select
  using (
    exists (
      select 1 from bookings b
      where b.id = booking_pets.booking_id
        and (b.owner_id = auth.uid() or b.provider_id = auth.uid())
    )
  );

create policy "owners attach pets to their own bookings"
  on booking_pets for insert
  with check (
    exists (
      select 1 from bookings b
      where b.id = booking_pets.booking_id
        and b.owner_id = auth.uid()
    )
  );

-- reviews: public read (trust/transparency is the whole point), but only
-- the booking's owner can write one, and only once per booking (unique
-- constraint on booking_id already enforces "once").
create policy "reviews are publicly readable"
  on reviews for select
  using (true);

create policy "the booking owner can leave a review"
  on reviews for insert
  with check (
    auth.uid() = reviewer_id
    and exists (
      select 1 from bookings b
      where b.id = reviews.booking_id
        and b.owner_id = auth.uid()
        and b.status = 'completed'
    )
  );

-- messages: only the two people in the conversation can read or send.
create policy "participants read their own messages"
  on messages for select
  using (auth.uid() = sender_id or auth.uid() = recipient_id);

create policy "users send messages as themselves"
  on messages for insert
  with check (auth.uid() = sender_id);