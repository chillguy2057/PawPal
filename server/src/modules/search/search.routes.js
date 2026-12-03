import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { searchQuery } from './search.schema.js';

// Public: logged-out visitors can browse providers.
// GET /providers?lat=59.437&lng=24.753&radius_km=5&category=dog&sort=distance
export function searchRoutes({ search }) {
  const router = Router();

  router.get('/', validate({ query: searchQuery }), async (req, res) => {
    res.json(await search.search(req.valid.query));
  });

  return router;
}
