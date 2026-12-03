-- Availability: slots in which a provider can take bookings.
--
-- Rules that cannot be expressed as plain constraints live here, so they hold
-- for every caller. Clients lose direct write access to the table: they go
-- through the backend, which calls these functions with the acting provider
-- as a parameter (so they are granted to service_role only). Errors are raised
-- as plain codes that the backend maps to HTTP responses.
--
-- Reading stays public (existing policy): owners must see open slots.

revoke insert, update, delete on availability from anon, authenticated;

create function public.availability_json(a availability)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'id', a.id,
    'provider_id', a.provider_id,
    'start_time', a.start_time,
    'end_time', a.end_time,
    'created_at', a.created_at
  );
$$;

-- Active bookings (pending, confirmed, in progress) that lie inside slot
-- p_slot and would no longer be covered by any slot. Used after a change.
create function public.slot_orphans_booking(p_provider uuid, p_old_start timestamptz, p_old_end timestamptz)
returns boolean
language sql
stable
security definer set search_path = public
as $$
  select exists (
    select 1
    from bookings b
    where b.provider_id = p_provider
      and b.status in ('pending', 'confirmed', 'in_progress')
      and b.end_time > now()
      and b.start_time >= p_old_start
      and b.end_time <= p_old_end
      and not exists (
        select 1 from availability a
        where a.provider_id = p_provider
          and a.start_time <= b.start_time
          and a.end_time >= b.end_time
      )
  );
$$;

create function public.create_availability(
  p_provider uuid,
  p_start timestamptz,
  p_end timestamptz
)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  v_row availability%rowtype;
begin
  if not public.is_caretaker(p_provider) then
    raise exception 'caretaker_role_required';
  end if;
  if not exists (select 1 from provider_profiles where user_id = p_provider) then
    raise exception 'provider_profile_required';
  end if;

  if p_start is null or p_end is null or p_end <= p_start then
    raise exception 'invalid_range';
  end if;
  if p_start <= now() then
    raise exception 'start_in_past';
  end if;
  if p_end - p_start < interval '30 minutes' then
    raise exception 'slot_too_short';
  end if;
  if p_end - p_start > interval '30 days' then
    raise exception 'slot_too_long';
  end if;
  if p_end > now() + interval '1 year' then
    raise exception 'too_far_ahead';
  end if;

  -- Serialize this provider's changes so the cap cannot be raced past.
  perform 1 from provider_profiles where user_id = p_provider for update;
  if (select count(*) from availability where provider_id = p_provider and end_time > now()) >= 100 then
    raise exception 'too_many_slots';
  end if;

  begin
    insert into availability (provider_id, start_time, end_time)
    values (p_provider, p_start, p_end)
    returning * into v_row;
  exception when exclusion_violation then
    raise exception 'slot_overlaps';
  end;

  return public.availability_json(v_row);
end;
$$;

-- Partial update: a null argument keeps the current value.
create function public.update_availability(
  p_provider uuid,
  p_id uuid,
  p_start timestamptz default null,
  p_end timestamptz default null
)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  v_old availability%rowtype;
  v_row availability%rowtype;
  v_start timestamptz;
  v_end timestamptz;
begin
  select * into v_old from availability where id = p_id and provider_id = p_provider for update;
  if not found then
    raise exception 'availability_not_found';
  end if;
  if v_old.end_time <= now() then
    raise exception 'slot_in_past';
  end if;

  v_start := coalesce(p_start, v_old.start_time);
  v_end := coalesce(p_end, v_old.end_time);

  if v_end <= v_start then
    raise exception 'invalid_range';
  end if;
  -- A slot that already started keeps its start; it cannot be moved around.
  if v_start <> v_old.start_time and v_start <= now() then
    raise exception 'start_in_past';
  end if;
  if v_end - v_start < interval '30 minutes' then
    raise exception 'slot_too_short';
  end if;
  if v_end - v_start > interval '30 days' then
    raise exception 'slot_too_long';
  end if;
  if v_end > now() + interval '1 year' then
    raise exception 'too_far_ahead';
  end if;

  begin
    update availability set start_time = v_start, end_time = v_end
    where id = p_id
    returning * into v_row;
  exception when exclusion_violation then
    raise exception 'slot_overlaps';
  end;

  -- Raising rolls the update back.
  if public.slot_orphans_booking(p_provider, v_old.start_time, v_old.end_time) then
    raise exception 'slot_has_bookings';
  end if;

  return public.availability_json(v_row);
end;
$$;

create function public.delete_availability(p_provider uuid, p_id uuid)
returns void
language plpgsql
security definer set search_path = public
as $$
declare
  v_old availability%rowtype;
begin
  delete from availability where id = p_id and provider_id = p_provider returning * into v_old;
  if not found then
    raise exception 'availability_not_found';
  end if;
  if public.slot_orphans_booking(p_provider, v_old.start_time, v_old.end_time) then
    raise exception 'slot_has_bookings';
  end if;
end;
$$;

-- Public: when can this provider actually be booked? The slots, minus time
-- already taken by confirmed or running bookings, clipped to the window and
-- to the future. Touching slots are merged. Pending requests do not block
-- time (the provider may still decline them). Exposes only free windows, never
-- who booked what.
create function public.provider_free_windows(
  p_provider uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  with win as (
    select greatest(p_from, now()) as f, p_to as t
  ),
  free as (
    select unnest(
      (
        select range_agg(tstzrange(greatest(a.start_time, w.f), least(a.end_time, w.t)))
        from availability a, win w
        where a.provider_id = p_provider and a.end_time > w.f and a.start_time < w.t
      )
      -
      coalesce((
        select range_agg(tstzrange(b.start_time, b.end_time))
        from bookings b
        where b.provider_id = p_provider and b.status in ('confirmed', 'in_progress')
      ), '{}'::tstzmultirange)
    ) as r
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('start_time', lower(r), 'end_time', upper(r)) order by lower(r)),
    '[]'::jsonb
  )
  from free;
$$;

revoke all on function public.availability_json(availability) from public, anon, authenticated;
revoke all on function public.slot_orphans_booking(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.create_availability(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.update_availability(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.delete_availability(uuid, uuid) from public, anon, authenticated;
revoke all on function public.provider_free_windows(uuid, timestamptz, timestamptz) from public;

grant execute on function public.availability_json(availability) to service_role;
grant execute on function public.slot_orphans_booking(uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.create_availability(uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.update_availability(uuid, uuid, timestamptz, timestamptz) to service_role;
grant execute on function public.delete_availability(uuid, uuid) to service_role;
grant execute on function public.provider_free_windows(uuid, timestamptz, timestamptz) to anon, authenticated, service_role;
