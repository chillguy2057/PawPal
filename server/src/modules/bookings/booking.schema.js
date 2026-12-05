import { z } from 'zod';
import { BOOKING_STATUSES } from '../../lib/domain.js';
import { ACTIONS } from './booking.states.js';

export const createBookingBody = z.object({
  service_id: z.uuid(),
  start_time: z.iso.datetime({ offset: true }),
  pet_ids: z.array(z.uuid()).min(1).max(10),
  message: z.string().trim().max(1000).optional(),
});

export const listBookingsQuery = z.object({
  role: z.enum(['owner', 'provider']).optional(),
  // ?status=pending,confirmed
  status: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').filter(Boolean) : v),
    z.array(z.enum(BOOKING_STATUSES)).min(1).optional(),
  ),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const bookingIdParams = z.object({ id: z.uuid() });

export const actionParams = z.object({
  id: z.uuid(),
  action: z.enum(Object.keys(ACTIONS)),
});

export const actionBody = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});
