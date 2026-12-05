import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { createListingBody, listingIdParams, updateListingBody } from './listing.schema.js';

// Mounted at /services. The provider is always the caller, never the body.
export function listingRoutes({ listings, auth }) {
  const router = Router();
  router.use(auth);

  router.post('/', validate({ body: createListingBody }), async (req, res) => {
    res.status(201).json(await listings.create(req.user, req.valid.body));
  });

  router.get('/', async (req, res) => {
    res.json(await listings.listMine(req.db, req.user));
  });

  router.get('/:id', validate({ params: listingIdParams }), async (req, res) => {
    res.json(await listings.get(req.db, req.valid.params.id));
  });

  router.patch('/:id', validate({ params: listingIdParams, body: updateListingBody }), async (req, res) => {
    res.json(await listings.update(req.user, req.valid.params.id, req.valid.body));
  });

  router.delete('/:id', validate({ params: listingIdParams }), async (req, res) => {
    await listings.remove(req.db, req.user, req.valid.params.id);
    res.status(204).end();
  });

  return router;
}
