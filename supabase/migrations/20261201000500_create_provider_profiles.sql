create table provider_profiles (
  user_id uuid primary key references profiles(id) on delete cascade,
  bio text,
  latitude double precision not null,
  longitude double precision not null,
  location_label text,
  service_radius_km numeric,
  reliability_score numeric not null default 0,
  created_at timestamptz not null default now()
);