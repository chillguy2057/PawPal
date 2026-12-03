import { z } from 'zod';

export const bookingIdParams = z.object({ id: z.uuid() });
export const providerIdParams = z.object({ id: z.uuid() });

export const createReviewBody = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z
    .string()
    .trim()
    .max(1000)
    .nullish()
    .transform((value) => (value ? value : null)),
});

export const listReviewsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
  offset: z.coerce.number().int().min(0).default(0),
});
