create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  first_name text not null,
  last_name text not null,
  role text not null check (role in ('owner', 'caretaker', 'both')),
  created_at timestamptz not null default now()
);

create index profiles_last_name_idx on profiles(last_name);
