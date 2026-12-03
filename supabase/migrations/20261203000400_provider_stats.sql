-- Raw reliability inputs for one provider, as one JSON object. The score
-- itself is computed in the backend (server/src/modules/reliability) so the
-- formula can change without a migration.
--
-- Definitions:
--   provider_cancel_*  provider cancelled AFTER confirming. Cancelling a
--                      pending request is just declining and is not counted.
--                      "late" = less than 24h before the start.
--   responded / expired  requests the provider answered / let lapse.
create function public.provider_stats(p_provider uuid)
returns jsonb
language sql
stable
security definer set search_path = public
as $$
  select jsonb_build_object(
    'completed',
      count(*) filter (where b.status = 'completed'),
    'provider_cancel_late',
      count(*) filter (
        where b.status = 'cancelled' and b.cancelled_by = b.provider_id
          and b.confirmed_at is not null
          and b.start_time - b.cancelled_at < interval '24 hours'),
    'provider_cancel_early',
      count(*) filter (
        where b.status = 'cancelled' and b.cancelled_by = b.provider_id
          and b.confirmed_at is not null
          and b.start_time - b.cancelled_at >= interval '24 hours'),
    'owner_cancelled',
      count(*) filter (where b.status = 'cancelled' and b.cancelled_by = b.owner_id),
    'responded',
      count(*) filter (where b.responded_at is not null),
    'expired',
      count(*) filter (where b.status = 'expired'),
    'avg_response_minutes',
      round((avg(extract(epoch from b.responded_at - b.created_at) / 60)
             filter (where b.responded_at is not null))::numeric, 1),
    'review_count',
      (select count(*) from reviews r where r.provider_id = p_provider),
    'rating_sum',
      (select coalesce(sum(r.rating), 0) from reviews r where r.provider_id = p_provider)
  )
  from bookings b
  where b.provider_id = p_provider;
$$;

revoke all on function public.provider_stats(uuid) from public, anon, authenticated;
grant execute on function public.provider_stats(uuid) to service_role;
