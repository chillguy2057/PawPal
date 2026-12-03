-- Booking functions. Called only by the backend (service role): they take
-- the acting user as a parameter, so they must never be exposed to clients.
--
-- Errors are raised as plain codes (e.g. 'provider_busy') that the backend
-- maps to HTTP responses.

-- Creates a booking request atomically: validates everything, derives
-- provider / end time / price from the service (never from the client),
-- inserts the booking, its pets and the optional first message.
create function public.create_booking(
  p_owner uuid,
  p_service uuid,
  p_start timestamptz,
  p_pet_ids uuid[],
  p_message text default null
)
returns bookings
language plpgsql
security definer set search_path = public
as $$
declare
  svc services%rowtype;
  v_end timestamptz;
  v_pets uuid[];
  v_count integer;
  v_booking bookings%rowtype;
begin
  select * into svc from services where id = p_service;
  if not found or not svc.is_active then
    raise exception 'service_unavailable';
  end if;
  if svc.provider_id = p_owner then
    raise exception 'own_service';
  end if;
  if not exists (select 1 from provider_profiles where user_id = svc.provider_id) then
    raise exception 'service_unavailable';
  end if;

  if p_start is null or p_start <= now() then
    raise exception 'start_in_past';
  end if;
  v_end := p_start + make_interval(mins => svc.duration_minutes);

  select coalesce(array_agg(distinct x), '{}') into v_pets from unnest(p_pet_ids) as x;
  v_count := cardinality(v_pets);
  if v_count = 0 then
    raise exception 'no_pets';
  end if;
  if v_count > svc.max_animals then
    raise exception 'too_many_pets';
  end if;
  if (select count(*) from pets where id = any (v_pets) and owner_id = p_owner) <> v_count then
    raise exception 'pet_not_found';
  end if;
  if exists (
    select 1
    from pets p
    where p.id = any (v_pets)
      and not exists (
        select 1 from service_animal_categories sac
        where sac.service_id = svc.id and sac.category_id = p.category_id
      )
  ) then
    raise exception 'animal_not_accepted';
  end if;

  -- One availability slot must cover the whole service.
  if not exists (
    select 1 from availability a
    where a.provider_id = svc.provider_id
      and a.start_time <= p_start
      and a.end_time >= v_end
  ) then
    raise exception 'outside_availability';
  end if;

  -- Friendly early check. The exclusion constraint is the real guard, and
  -- only applies when a booking is confirmed.
  if exists (
    select 1 from bookings b
    where b.provider_id = svc.provider_id
      and b.status in ('confirmed', 'in_progress')
      and tstzrange(b.start_time, b.end_time) && tstzrange(p_start, v_end)
  ) then
    raise exception 'provider_busy';
  end if;

  begin
    insert into bookings (owner_id, provider_id, service_id, start_time, end_time, agreed_price)
    values (p_owner, svc.provider_id, svc.id, p_start, v_end, svc.price)
    returning * into v_booking;
  exception when unique_violation then
    raise exception 'duplicate_request';
  end;

  insert into booking_pets (booking_id, pet_id)
  select v_booking.id, unnest(v_pets);

  if p_message is not null and btrim(p_message) <> '' then
    insert into messages (booking_id, sender_id, recipient_id, content)
    values (v_booking.id, p_owner, svc.provider_id, btrim(p_message));
  end if;

  return v_booking;
end;
$$;

-- Pending requests whose start time has passed can no longer be answered.
-- Returns the affected providers so their reliability can be recomputed.
create function public.expire_stale_bookings()
returns setof uuid
language sql
security definer set search_path = public
as $$
  with expired as (
    update bookings
    set status = 'expired'
    where status = 'pending' and start_time <= now()
    returning provider_id
  )
  select distinct provider_id from expired;
$$;

revoke all on function public.create_booking(uuid, uuid, timestamptz, uuid[], text)
  from public, anon, authenticated;
grant execute on function public.create_booking(uuid, uuid, timestamptz, uuid[], text)
  to service_role;

revoke all on function public.expire_stale_bookings() from public, anon, authenticated;
grant execute on function public.expire_stale_bookings() to service_role;
