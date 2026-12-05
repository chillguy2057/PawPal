import { unauthorized } from '../lib/errors.js';

// Verifies the Bearer token and attaches:
//   req.user — { id, email }
//   req.db   — Supabase client acting as this user (RLS applies)
export function requireAuth(supabase) {
  return async (req, _res, next) => {
    const header = req.get('authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthorized();

    const user = await supabase.verifyToken(token);
    if (!user) throw unauthorized('Invalid or expired token');

    req.user = { id: user.id, email: user.email };
    req.db = supabase.forUser(token);
    next();
  };
}
