import { z } from 'zod';
import { ANIMAL_CATEGORIES } from '../../lib/domain.js';

const name = z.string().trim().min(1).max(100);
// Species or breed in the owner's own words ("hamster", "Labrador").
const animalType = z.string().trim().min(1).max(100);
// Care instructions for the caretaker. Empty string clears them.
const notes = z.string().trim().max(2000).nullable();
const emptyToNull = (value) => (value ? value : null);

export const createPetBody = z.object({
  name,
  category: z.enum(ANIMAL_CATEGORIES),
  animal_type: animalType.optional(),
  notes: notes.optional().transform((value) => emptyToNull(value)),
});

export const updatePetBody = z
  .object({
    name: name.optional(),
    category: z.enum(ANIMAL_CATEGORIES).optional(),
    animal_type: animalType.optional(),
    notes: notes.optional().transform((value) => (value === undefined ? undefined : emptyToNull(value))),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });

export const petIdParams = z.object({ id: z.uuid() });
