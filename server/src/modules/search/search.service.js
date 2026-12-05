import { unwrap } from '../../lib/errors.js';

// All filtering, distance and ranking happens in the search_providers SQL
// function (migration 20261203000500); this only maps the API query to it.
export function createSearchService({ anon }) {
  async function search(q) {
    const args = {
      p_lat: q.lat,
      p_lng: q.lng,
      p_radius_km: q.radius_km,
      p_category: q.category ?? null,
      p_service_type: q.service_type ?? null,
      p_min_price: q.min_price ?? null,
      p_max_price: q.max_price ?? null,
      p_min_rating: q.min_rating ?? null,
      p_from: q.available_from ?? null,
      p_to: q.available_to ?? null,
      p_sort: q.sort,
      p_limit: q.limit,
      p_offset: q.offset,
    };
    const result = unwrap(await anon.rpc('search_providers', args));
    return { total: result.total, limit: q.limit, offset: q.offset, items: result.items };
  }

  return { search };
}
