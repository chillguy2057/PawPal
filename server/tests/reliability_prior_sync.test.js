// provider_stats()/search_providers() (SQL) and computeReliability() (JS)
// both assume the same Bayesian rating prior. There is no automatic way to
// share one constant across SQL and JS, so this test reads the prior
// hard-coded in the search_providers migration and fails loudly if it no
// longer matches RATING_PRIOR in reliability.score.js.
//
// If this test fails: someone changed one side without the other. Update
// whichever side is now wrong so both agree again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RATING_PRIOR } from '../src/modules/reliability/reliability.score.js';

const MIGRATION_PATH = fileURLToPath(
  new URL('../../supabase/migrations/20261203000500_search_providers.sql', import.meta.url),
);

test('the SQL rating prior matches RATING_PRIOR in reliability.score.js', () => {
  const sql = readFileSync(MIGRATION_PATH, 'utf8');

  // Matches: (coalesce(rv.total, 0) + 4.0 * 5) / (coalesce(rv.n, 0) + 5)
  const match = sql.match(
    /coalesce\(rv\.total,\s*0\)\s*\+\s*([\d.]+)\s*\*\s*(\d+)\)\s*\/\s*\(coalesce\(rv\.n,\s*0\)\s*\+\s*(\d+)\)/,
  );

  assert.ok(match, 'Could not find the rating_smoothed expression in search_providers.sql — did its shape change?');

  const [, sqlMean, sqlWeightA, sqlWeightB] = match;

  assert.equal(
    Number(sqlMean),
    RATING_PRIOR.mean,
    `SQL prior mean (${sqlMean}) no longer matches RATING_PRIOR.mean (${RATING_PRIOR.mean})`,
  );
  assert.equal(
    Number(sqlWeightA),
    RATING_PRIOR.weight,
    `SQL prior weight (${sqlWeightA}) no longer matches RATING_PRIOR.weight (${RATING_PRIOR.weight})`,
  );
  assert.equal(
    Number(sqlWeightB),
    RATING_PRIOR.weight,
    `SQL denominator weight (${sqlWeightB}) no longer matches RATING_PRIOR.weight (${RATING_PRIOR.weight})`,
  );
});
