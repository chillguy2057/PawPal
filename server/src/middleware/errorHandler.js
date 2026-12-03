import { ZodError } from 'zod';
import { AppError } from '../lib/errors.js';
import { DEFAULT_LANGUAGE, translate } from '../lib/i18n.js';

// Every error body is { error: { code, message, details? } }. `code` is
// stable; `message` is in the request language (Estonian by default).
function send(req, res, status, error) {
  const lang = req.lang ?? DEFAULT_LANGUAGE;
  res.set('Content-Language', lang);
  res.vary('Accept-Language');
  res.status(status).json({ error: { ...error, message: translate(error.message, lang) } });
}

export function notFoundHandler(req, res) {
  send(req, res, 404, { code: 'not_found', message: 'Route not found' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const lang = req.lang ?? DEFAULT_LANGUAGE;

  if (err instanceof ZodError) {
    return send(req, res, 400, {
      code: 'validation_error',
      message: 'Invalid request',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: translate(i.message, lang) })),
    });
  }

  if (err instanceof AppError) {
    return send(req, res, err.status, {
      code: err.code,
      message: err.message,
      ...(err.details && { details: err.details }),
    });
  }

  // Malformed JSON body from express.json()
  if (err.type === 'entity.parse.failed') {
    return send(req, res, 400, { code: 'invalid_json', message: 'Invalid JSON' });
  }

  console.error(err);
  send(req, res, 500, { code: 'internal_error', message: 'Internal server error' });
}
