create table bookings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  provider_id uuid not null references profiles(id) on delete cascade,
  service_id uuid not null references services(id) on delete restrict,
  start_time timestamptz not null,
  end_time timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'in_progress', 'completed', 'rejected', 'cancelled', 'expired')),
  agreed_price numeric not null,
  created_at timestamptz not null default now(),
  constraint bookings_valid_range check (end_time > start_time)
);

create index bookings_owner_id_idx on bookings(owner_id);
create index bookings_provider_id_idx on bookings(provider_id);
