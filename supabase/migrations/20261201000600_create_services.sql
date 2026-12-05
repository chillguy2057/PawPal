create table services (
  id uuid primary key default gen_random_uuid(),
  provider_id uuid not null references profiles(id) on delete cascade,
  service_type text not null,
  description text,
  price numeric not null,
  duration_minutes integer not null,
  max_animals integer not null default 1,
  created_at timestamptz not null default now()
);

create index services_provider_id_idx on services(provider_id);
