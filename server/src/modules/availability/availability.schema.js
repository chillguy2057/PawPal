import { z } from 'zod';

const MAX_WINDOW_DAYS = 90;
const DAY_MS = 24 * 3600e3;

// ISO 8601 with an explicit offset ("2026-12-05T09:00:00+02:00" or "...Z"),
// normalized to UTC so every layer below sees one format.
const instant = z.iso.datetime({ offset: true }).transform((value) => new Date(value).toISOString());

export const createSlotBody = z
  .object({ start_time: instant, end_time: instant })
  .refine((body) => body.end_time > body.start_time, {
    message: 'end_time must be after start_time',
    path: ['end_time'],
  });

// Partial: omitted fields keep their current value. The database function
// re-checks the combined range.
export const updateSlotBody = z
  .object({ start_time: instant.optional(), end_time: instant.optional() })
  .refine((body) => body.start_time !== undefined || body.end_time !== undefined, {
    message: 'Provide start_time and/or end_time',
  })
  .refine((body) => !body.start_time || !body.end_time || body.end_time > body.start_time, {
    message: 'end_time must be after start_time',
    path: ['end_time'],
  });

export const slotIdParams = z.object({ id: z.uuid() });

// Window for listing. Defaults: from now, 30 days ahead. Capped so one
// request cannot ask for years of data.
export const windowQuery = z
  .object({ from: instant.optional(), to: instant.optional() })
  .transform((q, ctx) => {
    const from = q.from ?? new Date().toISOString();
    const to = q.to ?? new Date(new Date(from).getTime() + 30 * DAY_MS).toISOString();
    if (to <= from) {
      ctx.addIssue({ code: 'custom', message: 'to must be after from', path: ['to'] });
      return z.NEVER;
    }
    if (new Date(to) - new Date(from) > MAX_WINDOW_DAYS * DAY_MS) {
      ctx.addIssue({ code: 'custom', message: `Window is at most ${MAX_WINDOW_DAYS} days`, path: ['to'] });
      return z.NEVER;
    }
    return { from, to };
  });

export const providerIdParams = z.object({ id: z.uuid() });
