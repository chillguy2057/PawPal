import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { createPetBody, petIdParams, updatePetBody } from './pet.schema.js';

export function petRoutes({ pets, auth }) {
  const router = Router();
  router.use(auth);

  // The owner always comes from the token, never from the body.
  router.post('/', validate({ body: createPetBody }), async (req, res) => {
    res.status(201).json(await pets.create(req.db, req.user, req.valid.body));
  });

  router.get('/', async (req, res) => {
    res.json(await pets.list(req.db, req.user));
  });

  router.get('/:id', validate({ params: petIdParams }), async (req, res) => {
    res.json(await pets.get(req.db, req.valid.params.id));
  });

  router.patch('/:id', validate({ params: petIdParams, body: updatePetBody }), async (req, res) => {
    res.json(await pets.update(req.db, req.user, req.valid.params.id, req.valid.body));
  });

  router.delete('/:id', validate({ params: petIdParams }), async (req, res) => {
    await pets.remove(req.db, req.user, req.valid.params.id);
    res.status(204).end();
  });

  return router;
}
