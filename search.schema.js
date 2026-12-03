import { z } from 'zod';
import { ANIMAL_CATEGORIES, SERVICE_TYPES } from '../../lib/domain.js';

export const SORTS = ['relevance', 'distance', 'rating', 'reliability', 'price'];

const money = z.coerce.number().min(0).max(100000);

export const searchQuery = z
  .object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    radius_km: z.coerce.number().positive().max(100).default(10),
    category: z.enum(ANIMAL_CATEGORIES).optional(),
    service_type: z.enum(SERVICE_TYPES).optional(),
    min_price: money.optional(),
    max_price: money.optional(),
    min_rating: z.coerce.number().min(1).max(5).optional(),
    available_from: z.iso.datetime({ offset: true }).optional(),
    available_to: z.iso.datetime({ offset: true }).optional(),
    sort: z.enum(SORTS).default('relevance'),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine((q) => (q.available_from === undefined) === (q.available_to === undefined), {
    message: 'available_from and available_to must be given together',
    path: ['available_to'],
  })
  .refine((q) => !q.available_from || new Date(q.available_from) < new Date(q.available_to), {
    message: 'available_to must be after available_from',
    path: ['available_to'],
  })
  .refine((q) => q.min_price === undefined || q.max_price === undefined || q.min_price <= q.max_price, {
    message: 'min_price cannot exceed max_price',
    path: ['max_price'],
  });
