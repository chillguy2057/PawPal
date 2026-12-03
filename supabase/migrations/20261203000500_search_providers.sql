-- Provider search: radius + filters + ranking, one round trip.
--
-- * Distance is plain haversine (no PostGIS needed at this scale) with a
--   bounding-box prefilter on the (latitude, longitude) index. The box does
--   not handle the antimeridian or the poles; fine for this app's scope.
-- * Privacy: positions are snapped to a 0.005 degree grid (~500 m) and the
--   distance is measured to the snapped point, so repeated searches cannot be
--   used to triangulate an exact home address.
-- * A provider is found only if the searcher is inside both the requested
--   radius and the provider's own service_radius_km.
-- * relevance = 0.35 distance + 0.35 reliability + 0.20 rating + 0.10
--   availability, each 0-100. Unknown reliability counts as a neutral 50 and
--   ratings are Bayesian-smoothed (prior mean 4.0, weight 5 reviews), so a
--   single 5-star review does not beat a long track record.
--   Keep the prior in sync with server/src/modules/reliability/reliability.score.js.
--
-- SECURITY DEFINER because it needs the exact coordinates that clients are
-- not allowed to read; it only ever returns the snapped ones.
create function public.search_providers(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision default 10,
  p_category text default null,
  p_service_type text default null,
  p_min_price numeric default null,
  p_max_price numeric default null,
  p_min_rating numeric default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_sort text default 'relevance',
  p_limit integer default 20,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  with params as (
    select
      least(greatest(p_radius_km, 0.1), 100)::double precision as radius,
      least(greatest(p_limit, 1), 50) as lim,
      greatest(p_offset, 0) as off
  ),
  cand as (
    select
      pp.user_id,
      pp.bio,
      pp.location_label,
      pp.service_radius_km,
      pp.reliability_score,
      round(pp.latitude * 200) / 200 as approx_lat,
      round(pp.longitude * 200) / 200 as approx_lng,
      pa.radius
    from provider_profiles pp, params pa
    where pp.latitude between p_lat - pa.radius / 111.32 - 0.01 and p_lat + pa.radius / 111.32 + 0.01
      and pp.longitude between
            p_lng - pa.radius / (111.32 * greatest(cos(radians(p_lat)), 0.01)) - 0.01
        and p_lng + pa.radius / (111.32 * greatest(cos(radians(p_lat)), 0.01)) + 0.01
  ),
  dist as (
    select c.*,
      6371 * 2 * asin(least(1, sqrt(
        power(sin(radians(c.approx_lat - p_lat) / 2), 2)
        + cos(radians(p_lat)) * cos(radians(c.approx_lat))
          * power(sin(radians(c.approx_lng - p_lng) / 2), 2)
      ))) as km
    from cand c
  ),
  near as (
    select * from dist d
    where d.km <= d.radius
      and (d.service_radius_km is null or d.km <= d.service_radius_km)
  ),
  svc as (
    select
      s.provider_id,
      min(s.price) as min_price,
      jsonb_agg(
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
      ) as services
    from services s
    where s.is_active
      and (p_service_type is null or s.service_type = p_service_type)
      and (p_min_price is null or s.price >= p_min_price)
      and (p_max_price is null or s.price <= p_max_price)
      and (
        p_category is null
        or exists (
          select 1
          from service_animal_categories sac
          join animal_categories ac on ac.id = sac.category_id
          where sac.service_id = s.id and ac.name = p_category
        )
      )
    group by s.provider_id
  ),
  rev as (
    select provider_id, count(*) as n, sum(rating) as total
    from reviews
    group by provider_id
  ),
  joined as (
    select
      n.*,
      sv.min_price,
      sv.services,
      pr.first_name,
      left(pr.last_name, 1) as last_initial,
      coalesce(rv.n, 0) as review_count,
      case when rv.n > 0 then rv.total::numeric / rv.n end as rating_avg,
      (coalesce(rv.total, 0) + 4.0 * 5) / (coalesce(rv.n, 0) + 5) as rating_smoothed,
      case
        when p_from is not null then
          exists (
            select 1 from availability a
            where a.provider_id = n.user_id and a.start_time <= p_from and a.end_time >= p_to
          )
          and not exists (
            select 1 from bookings b
            where b.provider_id = n.user_id
              and b.status in ('confirmed', 'in_progress')
              and tstzrange(b.start_time, b.end_time) && tstzrange(p_from, p_to)
          )
        else
          exists (
            select 1 from availability a
            where a.provider_id = n.user_id
              and a.end_time > now()
              and a.start_time < now() + interval '14 days'
          )
      end as available
    from near n
    join svc sv on sv.provider_id = n.user_id
    join profiles pr on pr.id = n.user_id
    left join rev rv on rv.provider_id = n.user_id
  ),
  scored as (
    select j.*,
      0.35 * 100 * greatest(0, 1 - j.km / j.radius)
        + 0.35 * coalesce(j.reliability_score, 50)
        + 0.20 * ((j.rating_smoothed - 1) / 4 * 100)
        + 0.10 * (case when j.available then 100 else 0 end) as relevance
    from joined j
    where (p_from is null or j.available)
      and (p_min_rating is null or (j.rating_avg is not null and j.rating_avg >= p_min_rating))
  ),
  ranked as (
    select s.*,
      count(*) over () as total,
      row_number() over (
        order by
          case p_sort
            when 'distance' then s.km
            when 'price' then s.min_price::double precision
            when 'rating' then -s.rating_smoothed::double precision
            when 'reliability' then -coalesce(s.reliability_score, -1)::double precision
            else -s.relevance::double precision
          end,
          s.user_id
      ) as rn
    from scored s
  ),
  page as (
    select r.* from ranked r, params pa where r.rn > pa.off and r.rn <= pa.off + pa.lim
  )
  select jsonb_build_object(
    'total', coalesce((select max(total) from ranked), 0),
    'items', coalesce(
      jsonb_agg(
        jsonb_build_object(
          'provider_id', pg.user_id,
          'first_name', pg.first_name,
          'last_initial', pg.last_initial,
          'bio', pg.bio,
          'location_label', pg.location_label,
          'service_radius_km', pg.service_radius_km,
          'approx_lat', pg.approx_lat,
          'approx_lng', pg.approx_lng,
          'distance_km', round(pg.km::numeric, 1),
          'reliability_score', pg.reliability_score,
          'rating_avg', round(pg.rating_avg, 2),
          'review_count', pg.review_count,
          'available', pg.available,
          'relevance', round(pg.relevance::numeric, 1),
          'services', pg.services
        ) order by pg.rn
      ),
      '[]'::jsonb
    )
  )
  from page pg;
$$;

grant execute on function public.search_providers(
  double precision, double precision, double precision, text, text, numeric, numeric,
  numeric, timestamptz, timestamptz, text, integer, integer
) to anon, authenticated, service_role;
