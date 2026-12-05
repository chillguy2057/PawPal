create table service_animal_categories (
  service_id uuid not null references services(id) on delete cascade,
  category_id uuid not null references animal_categories(id) on delete cascade,
  primary key (service_id, category_id)
);