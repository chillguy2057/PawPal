import { notFound, unwrap } from '../../lib/errors.js';
import { computeReliability } from './reliability.score.js';

// Uses the service role: provider_stats reads every booking of a provider
// and reliability_score is not writable by clients.
export function createReliabilityService({ admin, log = console }) {
  async function compute(providerId) {
    const stats = unwrap(await admin.rpc('provider_stats', { p_provider: providerId }));
    return computeReliability(stats);
  }

  async function get(providerId) {
    const profile = unwrap(
      await admin.from('provider_profiles').select('user_id').eq('user_id', providerId).maybeSingle(),
    );
    if (!profile) throw notFound('Provider not found');
    return { provider_id: providerId, ...(await compute(providerId)) };
  }

  // Recomputes and stores the cached score shown in search.
  async function refresh(providerId) {
    const { score } = await compute(providerId);
    unwrap(
      await admin
        .from('provider_profiles')
        .update({ reliability_score: score })
        .eq('user_id', providerId),
    );
    return score;
  }

  // For use after a booking changes: a failure here must not fail the
  // user's request, the score will be fixed by the next refresh.
  async function refreshSafe(providerId) {
    try {
      await refresh(providerId);
    } catch (err) {
      log.error(`reliability refresh failed for ${providerId}:`, err.message);
    }
  }

  return { get, refresh, refreshSafe };
}
