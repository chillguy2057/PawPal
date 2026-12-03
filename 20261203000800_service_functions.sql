-- Service listings: atomic writes for a service and its animal categories.
--
-- A service and the animal categories it accepts must be saved together: a
-- service without categories can never be booked (create_booking requires a
-- matching category). Two separate calls could leave one half-saved, so both
-- steps run inside one function, i.e. one transaction.
--
-- Called only by the backend (service role). The acting provider is a
-- parameter, so these must never be exposed to clients. Errors are raised as
-- plain codes that the backend maps to HTTP responses.
--
-- Reads and deletes need no function: they go through the user's own client
-- and row level security.

create function public.service_json(p_id uuid)
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', s.id,
    'provider_id', s.provider_id,
    'service_type', s.service_type,
    'description', s.description,
    'price', s.price,
    'duration_minutes', s.duration_minutes,
    'max_animals', s.max_animals,
    'is_active', s.is_active,
    'created_at', s.created_at,
    'updated_at', s.updated_at,
    'animal_categories', coalesce((
      select jsonb_agg(ac.name order by ac.name)
      from service_animal_categories sac
      join animal_categories ac on ac.id = sac.category_id
      where sac.service_id = s.id
    ), '[]'::jsonb)
  )
  from services s
  where s.id = p_id;
$$;

-- Category names -> ids. Raises when the list is empty or has an unknown name.
create function public.resolve_animal_categories(p_names text[])
returns uuid[]
language plpgsql
stable
security definer set search_path = public
as $$
declare
  v_names text[];
  v_ids uuid[];
begin
  select array_agg(distinct x) into v_names from unnest(p_names) as x;
  if v_names is null or cardinality(v_names) = 0 then
    raise exception 'no_animal_categories';
  end if;

  select array_agg(id) into v_ids from animal_categories where name = any (v_names);
  if coalesce(cardinality(v_ids), 0) <> cardinality(v_names) then
    raise exception 'unknown_animal_category';
  end if;
  return v_ids;
end;
$$;

create function public.create_service(
  p_provider uuid,
  p_service_type text,
  p_description text,
  p_price numeric,
  p_duration_minutes integer,
  p_max_animals integer,
  p_categories text[]
)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  v_categories uuid[];
  v_id uuid;
begin
  if not public.is_caretaker(p_provider) then
    raise exception 'caretaker_role_required';
  end if;
  -- Without a provider profile the service would be invisible and unbookable.
  if not exists (select 1 from provider_profiles where user_id = p_provider) then
    raise exception 'provider_profile_required';
  end if;
  if (select count(*) from services where provider_id = p_provider) >= 20 then
    raise exception 'too_many_services';
  end if;

  v_categories := public.resolve_animal_categories(p_categories);

  insert into services (provider_id, service_type, description, price, duration_minutes, max_animals)
  values (p_provider, p_service_type, p_description, p_price, p_duration_minutes, p_max_animals)
  returning id into v_id;

  insert into service_animal_categories (service_id, category_id)
  select v_id, unnest(v_categories);

  return public.service_json(v_id);
end;
$$;

-- p_fields holds only the columns to change (description, price,
-- duration_minutes, max_animals, is_active); keys that are absent stay as
-- they are, and a JSON null clears the description. service_type is not
-- editable: existing bookings refer to the service, and changing a dog walk
-- into a house sit would rewrite their history. p_categories replaces the
-- accepted categories when given, and leaves them alone when null.
-- Existing bookings keep their snapshot of price and times.
create function public.update_service(
  p_provider uuid,
  p_id uuid,
  p_fields jsonb,
  p_categories text[] default null
)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  v_categories uuid[];
begin
  perform 1 from services where id = p_id and provider_id = p_provider for update;
  if not found then
    raise exception 'service_not_found';
  end if;

  -- Resolve first, so an invalid category list changes nothing.
  if p_categories is not null then
    v_categories := public.resolve_animal_categories(p_categories);
  end if;

  update services set
    description = case when p_fields ? 'description' then p_fields ->> 'description' else description end,
    price = case when p_fields ? 'price' then (p_fields ->> 'price')::numeric else price end,
    duration_minutes = case when p_fields ? 'duration_minutes' then (p_fields ->> 'duration_minutes')::integer else duration_minutes end,
    max_animals = case when p_fields ? 'max_animals' then (p_fields ->> 'max_animals')::integer else max_animals end,
    is_active = case when p_fields ? 'is_active' then (p_fields ->> 'is_active')::boolean else is_active end
  where id = p_id;

  if p_categories is not null then
    delete from service_animal_categories where service_id = p_id;
    insert into service_animal_categories (service_id, category_id)
    select p_id, unnest(v_categories);
  end if;

  return public.service_json(p_id);
end;
$$;

revoke all on function public.service_json(uuid) from public, anon, authenticated;
revoke all on function public.resolve_animal_categories(text[]) from public, anon, authenticated;
revoke all on function public.create_service(uuid, text, text, numeric, integer, integer, text[])
  from public, anon, authenticated;
revoke all on function public.update_service(uuid, uuid, jsonb, text[])
  from public, anon, authenticated;

grant execute on function public.service_json(uuid) to service_role;
grant execute on function public.resolve_animal_categories(text[]) to service_role;
grant execute on function public.create_service(uuid, text, text, numeric, integer, integer, text[]) to service_role;
grant execute on function public.update_service(uuid, uuid, jsonb, text[]) to service_role;
