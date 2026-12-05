import { z } from 'zod';
import { ANIMAL_CATEGORIES, SERVICE_TYPES } from '../../lib/domain.js';

const emptyToNull = (value) => (value ? value : null);

const description = z.string().trim().max(1000);
const price = z
  .number()
  .min(0)
  .max(10000)
  .refine((value) => Math.round(value * 100) / 100 === value, { message: 'At most 2 decimal places' });
const durationMinutes = z.number().int().min(5).max(20160); // up to 14 days of pet sitting
const maxAnimals = z.number().int().min(1).max(20);
// A service must accept at least one kind of animal, or it can never be booked.
const animalCategories = z
  .array(z.enum(ANIMAL_CATEGORIES))
  .min(1)
  .max(ANIMAL_CATEGORIES.length)
  .transform((list) => [...new Set(list)]);

export const createListingBody = z.object({
  service_type: z.enum(SERVICE_TYPES),
  description: description.nullish().transform(emptyToNull),
  price,
  duration_minutes: durationMinutes,
  max_animals: maxAnimals.default(1),
  animal_categories: animalCategories,
});

// service_type is deliberately missing: existing bookings refer to the
// service, so it cannot change into a different kind of service. A body that
// contains it has the key dropped like any other unknown key.
export const updateListingBody = z
  .object({
    description: description
      .nullable()
      .optional()
      .transform((value) => (value === undefined ? undefined : emptyToNull(value))),
    price: price.optional(),
    duration_minutes: durationMinutes.optional(),
    max_animals: maxAnimals.optional(),
    is_active: z.boolean().optional(),
    animal_categories: animalCategories.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });

export const listingIdParams = z.object({ id: z.uuid() });
