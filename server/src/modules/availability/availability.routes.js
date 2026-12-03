import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import {
  createSlotBody,
  providerIdParams,
  slotIdParams,
  updateSlotBody,
  windowQuery,
} from './availability.schema.js';

// Mounted at /availability. The provider is always the caller.
export function availabilityRoutes({ availability, auth }) {
  const router = Router();
  router.use(auth);

  router.post('/', validate({ body: createSlotBody }), async (req, res) => {
    res.status(201).json(await availability.create(req.user, req.valid.body));
  });

  router.get('/', validate({ query: windowQuery }), async (req, res) => {
    res.json(await availability.listMine(req.db, req.user, req.valid.query));
  });

  router.patch('/:id', validate({ params: slotIdParams, body: updateSlotBody }), async (req, res) => {
    res.json(await availability.update(req.user, req.valid.params.id, req.valid.body));
  });

  router.delete('/:id', validate({ params: slotIdParams }), async (req, res) => {
    await availability.remove(req.user, req.valid.params.id);
    res.status(204).end();
  });

  return router;
}

// Mounted at /providers. Public: GET /providers/:id/availability
export function providerAvailabilityRoutes({ availability }) {
  const router = Router();

  router.get('/:id/availability', validate({ params: providerIdParams, query: windowQuery }), async (req, res) => {
    res.json(await availability.freeWindows(req.valid.params.id, req.valid.query));
  });

  return router;
}
