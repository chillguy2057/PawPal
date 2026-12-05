-- A pet that is part of an open booking must not disappear or change kind.
--
-- booking_pets.pet_id cascades on delete, so deleting such a pet would
-- silently leave a pending or confirmed booking with no animals, and
-- changing its category could invalidate the "service accepts this animal"
-- check that was made when the booking was created. Owners can write to
-- pets directly through the Supabase API, so the rule lives here and not
-- only in the backend.
--
-- Finished bookings (completed, rejected, cancelled, expired) do not block.
create function public.pet_has_open_booking(p_pet uuid)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1
    from booking_pets bp
    join bookings b on b.id = bp.booking_id
    where bp.pet_id = p_pet
      and b.status in ('pending', 'confirmed', 'in_progress')
  );
$$;

create function public.pets_guard_delete()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if public.pet_has_open_booking(old.id) then
    raise exception 'pet_in_open_booking';
  end if;
  return old;
end;
$$;

create function public.pets_guard_category_change()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  if public.pet_has_open_booking(old.id) then
    raise exception 'pet_in_open_booking';
  end if;
  return new;
end;
$$;

create trigger pets_guard_delete
  before delete on pets
  for each row execute function public.pets_guard_delete();

create trigger pets_guard_category_change
  before update of category_id on pets
  for each row
  when (old.category_id is distinct from new.category_id)
  execute function public.pets_guard_category_change();

-- The trigger functions are SECURITY DEFINER so they can call this helper on
-- behalf of a user who has no execute right on it. Clients cannot call it.
revoke all on function public.pet_has_open_booking(uuid) from public, anon, authenticated;
