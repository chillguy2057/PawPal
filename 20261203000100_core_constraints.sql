-- Backend hardening, part 1: columns, constraints, indexes.
--
-- New CHECK constraints are added NOT VALID: they are enforced for every new
-- or updated row but do not scan (or fail on) rows that already exist. After
-- cleaning any old test data run `alter table <t> validate constraint <name>`.

create extension if not exists btree_gist;

create function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- services -----------------------------------------------------------------
alter table services
  add column is_active boolean not null default true,
  add column updated_at timestamptz not null default now(),
  add constraint services_price_nonneg check (price >= 0) not valid,
  add constraint services_duration_positive check (duration_minutes > 0) not valid,
  add constraint services_max_animals_positive check (max_animals >= 1) not valid,
  add constraint services_type_known check (
    service_type in ('dog_walking', 'feeding_visit', 'pet_sitting', 'home_visit')
  ) not valid;

create trigger services_set_updated_at
  before update on services
  for each row execute function public.set_updated_at();

-- provider_profiles --------------------------------------------------------
-- reliability_score NULL now means "new provider / not enough history"
-- instead of a misleading 0.
alter table provider_profiles
  alter column reliability_score drop not null,
  alter column reliability_score drop default,
  add column updated_at timestamptz not null default now(),
  add constraint provider_profiles_lat_range check (latitude between -90 and 90) not valid,
  add constraint provider_profiles_lng_range check (longitude between -180 and 180) not valid,
  add constraint provider_profiles_radius_positive
    check (service_radius_km is null or service_radius_km > 0) not valid,
  add constraint provider_profiles_score_range
    check (reliability_score is null or reliability_score between 0 and 100) not valid;

update provider_profiles set reliability_score = null where reliability_score = 0;

create trigger provider_profiles_set_updated_at
  before update on provider_profiles
  for each row execute function public.set_updated_at();

-- availability: a provider's slots must not overlap each other -------------
alter table availability
  add constraint availability_no_overlap
  exclude using gist (provider_id with =, tstzrange(start_time, end_time) with &&);

-- bookings -----------------------------------------------------------------
-- Timestamps and cancellation info feed the reliability score; without
-- them "who cancelled, and how late" cannot be known.
alter table bookings
  add column cancelled_by uuid references profiles(id) on delete set null,
  add column cancel_reason text,
  add column cancelled_at timestamptz,
  add column responded_at timestamptz,
  add column confirmed_at timestamptz,
  add column started_at timestamptz,
  add column completed_at timestamptz,
  add column updated_at timestamptz not null default now(),
  add constraint bookings_parties_differ check (owner_id <> provider_id) not valid,
  add constraint bookings_price_nonneg check (agreed_price >= 0) not valid,
  add constraint bookings_cancelled_has_timestamp
    check ((status = 'cancelled') = (cancelled_at is not null)) not valid,
  add constraint bookings_cancel_reason_length
    check (cancel_reason is null or length(cancel_reason) <= 500) not valid;

create trigger bookings_set_updated_at
  before update on bookings
  for each row execute function public.set_updated_at();

-- Last line of defence against double booking: one provider cannot have two
-- overlapping confirmed / in-progress bookings, whatever the application does.
-- Pending requests may overlap; the clash surfaces when one is confirmed.
alter table bookings
  add constraint bookings_no_double_booking
  exclude using gist (provider_id with =, tstzrange(start_time, end_time) with &&)
  where (status in ('confirmed', 'in_progress'));

-- Same owner cannot send the same request twice.
create unique index bookings_no_duplicate_request
  on bookings (owner_id, service_id, start_time)
  where status in ('pending', 'confirmed', 'in_progress');

-- reviews ------------------------------------------------------------------
-- provider_id makes reviews publicly attributable to a provider even though
-- bookings themselves are private. It is filled by trigger from the booking,
-- so clients cannot choose it.
alter table reviews
  add column provider_id uuid references profiles(id) on delete cascade,
  add constraint reviews_comment_length
    check (comment is null or length(comment) <= 2000) not valid;

update reviews r
set provider_id = b.provider_id
from bookings b
where b.id = r.booking_id and r.provider_id is null;

alter table reviews alter column provider_id set not null;

create function public.reviews_fill_provider()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  v_provider uuid;
begin
  select provider_id into v_provider from bookings where id = new.booking_id;
  if v_provider is null then
    raise exception 'booking_not_found';
  end if;
  new.provider_id := v_provider;
  return new;
end;
$$;

create trigger reviews_fill_provider
  before insert on reviews
  for each row execute function public.reviews_fill_provider();

-- messages -----------------------------------------------------------------
alter table messages
  add column read_at timestamptz,
  add constraint messages_not_to_self check (sender_id <> recipient_id) not valid,
  add constraint messages_content_length
    check (length(btrim(content)) between 1 and 2000) not valid;

-- indexes ------------------------------------------------------------------
create index bookings_service_id_idx on bookings(service_id);
create index bookings_provider_status_idx on bookings(provider_id, status);
create index bookings_owner_status_idx on bookings(owner_id, status);
create index bookings_pending_start_idx on bookings(start_time) where status = 'pending';
create index availability_provider_start_idx on availability(provider_id, start_time);
create index reviews_provider_id_idx on reviews(provider_id);
create index messages_sender_id_idx on messages(sender_id);
create index messages_recipient_idx on messages(recipient_id, created_at desc);
create index booking_pets_pet_id_idx on booking_pets(pet_id);
create index pets_category_id_idx on pets(category_id);
create index service_animal_categories_category_idx on service_animal_categories(category_id);
create index provider_profiles_location_idx on provider_profiles(latitude, longitude);

-- signup trigger -----------------------------------------------------------
-- An unknown "role" in the sign-up metadata used to violate the CHECK and
-- fail the whole registration with an opaque error; fall back to 'owner'.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, first_name, last_name, role)
  values (
    new.id,
    left(btrim(coalesce(meta ->> 'first_name', '')), 100),
    left(btrim(coalesce(meta ->> 'last_name', '')), 100),
    case
      when meta ->> 'role' in ('owner', 'caretaker', 'both') then meta ->> 'role'
      else 'owner'
    end
  );
  return new;
end;
$$;
