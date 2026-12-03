export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Authentication required') =>
  new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'Not allowed') => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new AppError(404, 'not_found', message);
export const conflict = (message, details) => new AppError(409, 'conflict', message, details);

// Translates a Supabase/PostgREST error into an AppError.
// Postgres codes: https://www.postgresql.org/docs/current/errcodes-appendix.html
export function fromDbError(error) {
  switch (error.code) {
    case 'PGRST116': // .single() returned no rows
      return notFound();
    case '23505':
      return conflict('Record already exists');
    case '23P01': // exclusion constraint, e.g. overlapping time ranges
      return conflict('Overlaps an existing record');
    case '23503':
      return badRequest('Referenced record does not exist');
    case '23514':
    case '23502':
    case '22P02':
      return badRequest('Invalid data');
    case '42501':
      return forbidden();
    default:
      return new AppError(500, 'db_error', 'Database error');
  }
}

// Unwraps a Supabase response: returns data or throws a mapped AppError.
export function unwrap({ data, error }) {
  if (error) throw fromDbError(error);
  return data;
}
