alter table pets
  add column category_id uuid not null references animal_categories(id);