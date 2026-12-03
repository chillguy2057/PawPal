import { createClient } from '@supabase/supabase-js';

const NO_SESSION = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

// Builds the ways the backend talks to Supabase:
// - verifyToken: checks a user's access token
// - forUser: a client acting as that user, so RLS still applies
// - anon: public, logged-out access (e.g. search)
// - admin: service role, bypasses RLS; only for system operations
export function createSupabase(config) {
  const anon = createClient(config.supabaseUrl, config.supabaseAnonKey, { auth: NO_SESSION });

  const admin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: NO_SESSION,
  });

  return {
    anon,
    admin,

    async verifyToken(token) {
      const { data, error } = await anon.auth.getUser(token);
      if (error || !data?.user) return null;
      return data.user;
    },

    forUser(token) {
      return createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: NO_SESSION,
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
    },
  };
}
