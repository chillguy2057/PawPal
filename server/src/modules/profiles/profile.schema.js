import { z } from 'zod';

const name = z.string().trim().min(1).max(100);
const emptyToNull = (value) => (value ? value : null);

// PATCH /me — only these fields can ever be changed here; anything else in
// the body (id, email, created_at ...) is dropped by the schema.
export const updateProfileBody = z
  .object({
    first_name: name.optional(),
    last_name: name.optional(),
    role: z.enum(['owner', 'caretaker', 'both']).optional(),
  })
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });

// PUT /me/provider-profile — replaces the whole profile, so optional fields
// that are left out become null. reliability_score is never accepted: it is
// computed by the backend.
export const providerProfileBody = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  location_label: z.string().trim().max(120).nullish().transform(emptyToNull),
  bio: z.string().trim().max(1000).nullish().transform(emptyToNull),
  service_radius_km: z
    .number()
    .positive()
    .max(100)
    .nullish()
    .transform((value) => value ?? null),
});

export const providerIdParams = z.object({ id: z.uuid() });
