create table availability (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references profiles(id) on delete cascade,
  start_time timestamptz not null,
  end_time timestamptz not null,
  created_at timestamptz not null default now(),
  constraint availability_valid_range check (end_time > start_time)
);

create index availability_provider_id_idx on availability(provider_id);
