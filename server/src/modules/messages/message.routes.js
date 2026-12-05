import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { bookingIdParams, listMessagesQuery, sendMessageBody } from './message.schema.js';

// Mounted at /bookings, BEFORE the bookings router: its POST /:id/:action
// would otherwise treat "messages" as an unknown action.
export function bookingMessageRoutes({ messages, auth }) {
  const router = Router();

  router.get('/:id/messages', auth, validate({ params: bookingIdParams, query: listMessagesQuery }), async (req, res) => {
    res.json(await messages.list(req.db, req.valid.params.id, req.valid.query));
  });

  router.post('/:id/messages', auth, validate({ params: bookingIdParams, body: sendMessageBody }), async (req, res) => {
    res.status(201).json(await messages.send(req.user, req.valid.params.id, req.valid.body));
  });

  router.post('/:id/messages/read', auth, validate({ params: bookingIdParams }), async (req, res) => {
    res.json(await messages.markRead(req.db, req.user, req.valid.params.id));
  });

  return router;
}

// Mounted at /messages. GET /messages/unread
export function inboxRoutes({ messages, auth }) {
  const router = Router();
  router.use(auth);

  router.get('/unread', async (req, res) => {
    res.json(await messages.unread(req.db, req.user));
  });

  return router;
}
