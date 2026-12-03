/**
 * PawPal — protected-page guard.
 * On load, checks the Supabase session; sends unauthenticated visitors to the
 * login page, preserving the intended destination so login can return them.
 */

import { getSession } from './supabase.js';

export const LOGIN_PATH = '/pages/login.html';
export const DESTINATION_KEY = 'pawpal:redirectAfterLogin';

/** Build the login URL for a destination, storing it for the post-login return. */
export function redirectToLogin(intended = location.pathname + location.search, store = sessionStorage) {
  store.setItem(DESTINATION_KEY, intended);
  const url = `${LOGIN_PATH}?next=${encodeURIComponent(intended)}`;
  location.replace(url);
  return url;
}

/** Pop the stored destination after a successful login, defaulting to home. */
export function consumeDestination(store = sessionStorage, fallback = '/') {
  const next = store.getItem(DESTINATION_KEY);
  store.removeItem(DESTINATION_KEY);
  return next || fallback;
}

/**
 * Guard a page. Returns the user when signed in; otherwise redirects and
 * resolves null. Safe to await before rendering page content.
 */
export async function requireAuth({ store = sessionStorage, redirect = redirectToLogin } = {}) {
  const session = await getSession();
  if (session?.user) return session.user;
  redirect(location.pathname + location.search, store);
  return null;
}

/** Inverse guard for login/register: bounce signed-in users away. */
export async function requireGuest({ redirectTo = '/' } = {}) {
  const session = await getSession();
  if (session?.user) {
    location.replace(redirectTo);
    return null;
  }
  return true;
}
