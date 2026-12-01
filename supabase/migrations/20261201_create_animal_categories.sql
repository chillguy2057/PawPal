create table animal_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

insert into animal_categories (name) values
  ('dog'),
  ('cat'),
  ('bird'),
  ('small_mammal'),
  ('reptile'),
  ('other');
