import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';

const params = z.object({ id: z.uuid() });

// Public: transparency is the point of the reliability score.
export function reliabilityRoutes({ reliability }) {
  const router = Router();

  router.get('/:id/reliability', validate({ params }), async (req, res) => {
    res.json(await reliability.get(req.valid.params.id));
  });

  return router;
}
