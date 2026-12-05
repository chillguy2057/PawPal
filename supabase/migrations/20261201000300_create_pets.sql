create table pets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  animal_type text not null,
  notes text,
  created_at timestamptz not null default now()
);

create index pets_owner_id_idx on pets(owner_id);