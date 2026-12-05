// Turns raw provider_stats (see migration 20261203000400) into a 0-100
// reliability score. Pure function: no I/O, easy to test and to tune.
//
// Components (each 0-100, null when there is no data for it):
//   completion      completed / (completed + late cancels + 0.5 * early cancels)
//                   Only cancellations by the provider AFTER confirming count;
//                   cancelling >= 24h ahead is half as bad as last-minute.
//   responsiveness  70% answer rate (answered vs. let expire)
//                   + 30% speed (<= 1h is 100, >= 24h is 0, linear between)
//   satisfaction    Bayesian-smoothed rating, so 1 five-star review is not
//                   "better" than 50 reviews averaging 4.9
//   experience      completed bookings, capped at 20
// Missing components are skipped and the remaining weights rescaled.
// Below MIN_FINISHED finished bookings the provider is "new": score null,
// so they are neither punished nor praised for a tiny sample.

export const WEIGHTS = { completion: 0.4, responsiveness: 0.25, satisfaction: 0.25, experience: 0.1 };
export const MIN_FINISHED = 3;
// Keep in sync with search_providers (migration 20261203000500).
export const RATING_PRIOR = { mean: 4.0, weight: 5 };

const EXPERIENCE_CAP = 20;
const FAST_MINUTES = 60;
const SLOW_MINUTES = 24 * 60;

const clamp = (x, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, x));
const round1 = (x) => (x === null ? null : Math.round(x * 10) / 10);

function num(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function smoothedRating(ratingSum, reviewCount) {
  return (ratingSum + RATING_PRIOR.mean * RATING_PRIOR.weight) / (reviewCount + RATING_PRIOR.weight);
}

export function computeReliability(raw) {
  const completed = num(raw.completed);
  const late = num(raw.provider_cancel_late);
  const early = num(raw.provider_cancel_early);
  const responded = num(raw.responded);
  const expired = num(raw.expired);
  const reviews = num(raw.review_count);
  const ratingSum = num(raw.rating_sum);
  const avgResponse = raw.avg_response_minutes == null ? null : num(raw.avg_response_minutes);

  const finished = completed + late + early;

  const completion = finished > 0 ? (100 * completed) / (completed + late + 0.5 * early) : null;

  let responsiveness = null;
  if (responded + expired > 0) {
    const rate = (100 * responded) / (responded + expired);
    const speed =
      avgResponse === null
        ? null
        : clamp(100 * (1 - (avgResponse - FAST_MINUTES) / (SLOW_MINUTES - FAST_MINUTES)));
    responsiveness = speed === null ? rate : 0.7 * rate + 0.3 * speed;
  }

  const satisfaction = reviews > 0 ? ((smoothedRating(ratingSum, reviews) - 1) / 4) * 100 : null;
  const experience = (100 * Math.min(completed, EXPERIENCE_CAP)) / EXPERIENCE_CAP;

  const components = {
    completion: round1(completion),
    responsiveness: round1(responsiveness),
    satisfaction: round1(satisfaction),
    experience: round1(experience),
  };

  const summary = {
    completed,
    completion_rate: round1(completion),
    response_rate: responded + expired > 0 ? round1((100 * responded) / (responded + expired)) : null,
    avg_response_minutes: avgResponse,
    rating_avg: reviews > 0 ? Math.round((ratingSum / reviews) * 100) / 100 : null,
    review_count: reviews,
  };

  if (finished < MIN_FINISHED) {
    return { score: null, label: 'new', components, summary };
  }

  let weighted = 0;
  let totalWeight = 0;
  for (const [key, weight] of Object.entries(WEIGHTS)) {
    const value = { completion, responsiveness, satisfaction, experience }[key];
    if (value === null) continue;
    weighted += weight * value;
    totalWeight += weight;
  }
  const score = round1(clamp(weighted / totalWeight));
  return { score, label: labelFor(score), components, summary };
}

export function labelFor(score) {
  if (score === null) return 'new';
  if (score >= 85) return 'high';
  if (score >= 65) return 'good';
  return 'low';
}
