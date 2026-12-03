import { z } from 'zod';

export const bookingIdParams = z.object({ id: z.uuid() });

export const sendMessageBody = z.object({
  content: z.string().trim().min(1).max(2000),
});

// Newest first. To load older messages pass the previous page's next_before.
export const listMessagesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  before: z.iso
    .datetime({ offset: true })
    .transform((value) => new Date(value).toISOString())
    .optional(),
});
