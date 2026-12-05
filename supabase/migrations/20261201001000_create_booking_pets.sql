create table booking_pets (
  booking_id uuid not null references bookings(id) on delete cascade,
  pet_id uuid not null references pets(id) on delete cascade,
  primary key (booking_id, pet_id)
);
