import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import {
  actionBody,
  actionParams,
  bookingIdParams,
  createBookingBody,
  listBookingsQuery,
} from './booking.schema.js';

export function bookingRoutes({ bookings, auth }) {
  const router = Router();
  router.use(auth);

  // The owner is always the caller; provider, price and end time come from
  // the service inside create_booking.
  router.post('/', validate({ body: createBookingBody }), async (req, res) => {
    const booking = await bookings.create(req.user.id, req.valid.body);
    res.status(201).json(booking);
  });

  router.get('/', validate({ query: listBookingsQuery }), async (req, res) => {
    res.json(await bookings.list(req.db, req.user.id, req.valid.query));
  });

  router.get('/:id', validate({ params: bookingIdParams }), async (req, res) => {
    res.json(await bookings.get(req.db, req.valid.params.id));
  });

  // POST /bookings/:id/confirm | reject | start | complete | cancel
  router.post('/:id/:action', validate({ params: actionParams, body: actionBody }), async (req, res) => {
    const { id, action } = req.valid.params;
    res.json(await bookings.transition(req.db, req.user.id, id, action, req.valid.body.reason ?? null));
  });

  return router;
}
