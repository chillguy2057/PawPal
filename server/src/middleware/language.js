import { pickLanguage } from '../lib/i18n.js';

// Sets req.lang from Accept-Language ('et' by default, or 'en').
export function language() {
  return (req, _res, next) => {
    req.lang = pickLanguage(req.get('accept-language'));
    next();
  };
}
