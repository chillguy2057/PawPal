import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { providerIdParams, providerProfileBody, updateProfileBody } from './profile.schema.js';

// Mounted at /me — the logged-in user's own account.
export function meRoutes({ profiles, auth }) {
  const router = Router();
  router.use(auth);

  router.get('/', async (req, res) => {
    res.json(await profiles.getMe(req.db, req.user));
  });

  router.patch('/', validate({ body: updateProfileBody }), async (req, res) => {
    res.json(await profiles.updateMe(req.db, req.user, req.valid.body));
  });

  router.put('/provider-profile', validate({ body: providerProfileBody }), async (req, res) => {
    const { created, provider_profile } = await profiles.saveProviderProfile(req.db, req.user, req.valid.body);
    res.status(created ? 201 : 200).json(provider_profile);
  });

  router.delete('/provider-profile', async (req, res) => {
    await profiles.deleteProviderProfile(req.db, req.user);
    res.status(204).end();
  });

  return router;
}

// Mounted at /providers — public provider card (rounded position only).
export function providerCardRoutes({ profiles }) {
  const router = Router();

  router.get('/:id', validate({ params: providerIdParams }), async (req, res) => {
    res.json(await profiles.getPublicProvider(req.valid.params.id));
  });

  return router;
}
