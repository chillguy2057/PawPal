import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { bookingIdParams, createReviewBody, listReviewsQuery, providerIdParams } from './review.schema.js';

// Mounted at /bookings, BEFORE the bookings router: that one treats
// POST /:id/:action as a state change and would reject "review".
export function bookingReviewRoutes({ reviews, auth }) {
  const router = Router();

  router.post('/:id/review', auth, validate({ params: bookingIdParams, body: createReviewBody }), async (req, res) => {
    res.status(201).json(await reviews.create(req.user, req.valid.params.id, req.valid.body));
  });

  return router;
}

// Mounted at /providers. Public: GET /providers/:id/reviews?limit&offset
export function providerReviewRoutes({ reviews }) {
  const router = Router();

  router.get('/:id/reviews', validate({ params: providerIdParams, query: listReviewsQuery }), async (req, res) => {
    res.json(await reviews.listForProvider(req.valid.params.id, req.valid.query));
  });

  return router;
}
