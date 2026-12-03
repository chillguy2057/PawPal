-- Reviews: written through the backend, read publicly.
--
-- Writing through one function keeps every rule in one place and lets the
-- backend refresh the provider's reliability score right after a review.
-- Clients therefore lose direct insert access (they keep reading).
--
-- Errors are raised as plain codes that the backend maps to HTTP responses.

revoke insert on reviews from anon, authenticated;

-- One review per completed booking, written by the booking's owner.
-- A booking that does not exist and one that belongs to someone else look the
-- same ('booking_not_found'), so ids cannot be probed.
create function public.create_review(
  p_reviewer uuid,
  p_booking uuid,
  p_rating integer,
  p_comment text default null
)
returns jsonb
language plpgsql
security definer set search_path = public
as $$
declare
  b bookings%rowtype;
  v_comment text := nullif(btrim(p_comment), '');
  v_review reviews%rowtype;
begin
  select * into b from bookings where id = p_booking and owner_id = p_reviewer for share;
  if not found then
    raise exception 'booking_not_found';
  end if;
  if b.status <> 'completed' then
    raise exception 'booking_not_completed';
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    raise exception 'invalid_rating';
  end if;
  if v_comment is not null and length(v_comment) > 2000 then
    raise exception 'comment_too_long';
  end if;

  begin
    insert into reviews (booking_id, reviewer_id, rating, comment)
    values (b.id, p_reviewer, p_rating, v_comment)
    returning * into v_review;
  exception when unique_violation then
    raise exception 'already_reviewed';
  end;

  return jsonb_build_object(
    'id', v_review.id,
    'booking_id', v_review.booking_id,
    'provider_id', v_review.provider_id,
    'rating', v_review.rating,
    'comment', v_review.comment,
    'created_at', v_review.created_at
  );
end;
$$;

-- Public list of a provider's reviews, newest first. The reviewer is shown as
-- first name and last initial ("Anna K."), never by id. Returns null when the
-- provider does not exist.
create function public.provider_reviews(
  p_provider uuid,
  p_limit integer default 10,
  p_offset integer default 0
)
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  select jsonb_build_object(
    'provider_id', pp.user_id,
    'total', (select count(*) from reviews r where r.provider_id = pp.user_id),
    'rating_avg', (select round(avg(r.rating)::numeric, 2) from reviews r where r.provider_id = pp.user_id),
    'distribution', (
      select jsonb_object_agg(g.n::text, coalesce(c.cnt, 0) order by g.n)
      from generate_series(1, 5) as g(n)
      left join (
        select rating, count(*) as cnt from reviews where provider_id = pp.user_id group by rating
      ) c on c.rating = g.n
    ),
    'limit', least(greatest(p_limit, 1), 50),
    'offset', greatest(p_offset, 0),
    'items', coalesce((
      select jsonb_agg(item order by created desc, id)
      from (
        select
          r.created_at as created,
          r.id,
          jsonb_build_object(
            'id', r.id,
            'rating', r.rating,
            'comment', r.comment,
            'created_at', r.created_at,
            'reviewer', btrim(
              pr.first_name || case when btrim(pr.last_name) <> '' then ' ' || upper(left(btrim(pr.last_name), 1)) || '.' else '' end
            ),
            'service_type', s.service_type
          ) as item
        from reviews r
        join profiles pr on pr.id = r.reviewer_id
        join bookings b on b.id = r.booking_id
        join services s on s.id = b.service_id
        where r.provider_id = pp.user_id
        order by r.created_at desc, r.id
        limit least(greatest(p_limit, 1), 50)
        offset greatest(p_offset, 0)
      ) page
    ), '[]'::jsonb)
  )
  from provider_profiles pp
  where pp.user_id = p_provider;
$$;

revoke all on function public.create_review(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.create_review(uuid, uuid, integer, text) to service_role;

revoke all on function public.provider_reviews(uuid, integer, integer) from public;
grant execute on function public.provider_reviews(uuid, integer, integer) to anon, authenticated, service_role;
