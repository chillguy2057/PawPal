import { zodErrorEt } from '../lib/i18n.js';

// Validates request parts against zod schemas and stores the parsed
// (coerced, stripped) values in req.valid. Express 5 makes req.query
// read-only, so parsed values are never written back onto req.
// Built-in zod messages follow the request language (req.lang, see language.js).
export function validate(schemas) {
  return (req, _res, next) => {
    const options = (req.lang ?? 'et') === 'et' ? { error: zodErrorEt } : undefined;
    req.valid = {};
    for (const part of ['params', 'query', 'body']) {
      if (schemas[part]) req.valid[part] = schemas[part].parse(req[part] ?? {}, options);
    }
    next();
  };
}
