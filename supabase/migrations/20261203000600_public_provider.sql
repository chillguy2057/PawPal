-- Public provider card: everything a visitor may see about one provider.
--
-- Same privacy rule as search_providers: the position is snapped to a
-- 0.005 degree grid (~500 m) with the same expression, so the card and the
-- search results always agree. SECURITY DEFINER because the exact
-- coordinates are not readable by clients; they never leave this function.
--
-- Returns NULL when the user has no provider profile.
create function public.public_provider(p_id uuid)
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  select jsonb_build_object(
    'provider_id', pp.user_id,
    'first_name', pr.first_name,
    'last_initial', left(pr.last_name, 1),
    'bio', pp.bio,
    'location_label', pp.location_label,
    'approx_lat', round(pp.latitude * 200) / 200,
    'approx_lng', round(pp.longitude * 200) / 200,
    'service_radius_km', pp.service_radius_km,
    'reliability_score', pp.reliability_score,
    'member_since', pp.created_at,
    'review_count', (select count(*) from reviews r where r.provider_id = pp.user_id),
    'rating_avg', (select round(avg(r.rating)::numeric, 2) from reviews r where r.provider_id = pp.user_id),
    'services', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', s.id,
          'service_type', s.service_type,
          'description', s.description,
          'price', s.price,
          'duration_minutes', s.duration_minutes,
          'max_animals', s.max_animals,
          'animal_categories', coalesce((
            select jsonb_agg(ac.name order by ac.name)
            from service_animal_categories sac
            join animal_categories ac on ac.id = sac.category_id
            where sac.service_id = s.id
          ), '[]'::jsonb)
        ) order by s.price, s.id
      )
      from services s
      where s.provider_id = pp.user_id and s.is_active
    ), '[]'::jsonb)
  )
  from provider_profiles pp
  join profiles pr on pr.id = pp.user_id
  where pp.user_id = p_id;
$$;

grant execute on function public.public_provider(uuid) to anon, authenticated, service_role;
