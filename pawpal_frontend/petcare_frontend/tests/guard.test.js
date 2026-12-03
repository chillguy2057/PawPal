import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Protected-page redirects.
 * guard.js imports the Supabase client, which is mocked here so the tests
 * exercise the redirect logic without a network or a real session.
 */

const getSession = vi.fn();
vi.mock('../js/supabase.js', () => ({ getSession }));

const { redirectToLogin, consumeDestination, requireAuth, DESTINATION_KEY, LOGIN_PATH } =
  await import('../js/guard.js');

/** Minimal sessionStorage stand-in. */
function makeStore() {
  const map = new Map();
  return {
    setItem: (k, v) => map.set(k, String(v)),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

beforeEach(() => {
  getSession.mockReset();
  delete globalThis.location;
  globalThis.location = {
    pathname: '/pages/my-bookings.html',
    search: '?tab=owner',
    replace: vi.fn(),
  };
});

describe('redirectToLogin', () => {
  it('sends the visitor to the login page', () => {
    const store = makeStore();
    redirectToLogin('/pages/my-pets.html', store);
    expect(location.replace).toHaveBeenCalledWith(
      `${LOGIN_PATH}?next=${encodeURIComponent('/pages/my-pets.html')}`
    );
  });

  it('stores the intended destination', () => {
    const store = makeStore();
    redirectToLogin('/pages/my-pets.html', store);
    expect(store.getItem(DESTINATION_KEY)).toBe('/pages/my-pets.html');
  });

  it('defaults to the current page when no destination is given', () => {
    const store = makeStore();
    redirectToLogin(undefined, store);
    expect(store.getItem(DESTINATION_KEY)).toBe('/pages/my-bookings.html?tab=owner');
  });
});

describe('consumeDestination', () => {
  it('returns the stored destination and clears it', () => {
    const store = makeStore();
    store.setItem(DESTINATION_KEY, '/pages/my-pets.html');
    expect(consumeDestination(store)).toBe('/pages/my-pets.html');
    expect(store.getItem(DESTINATION_KEY)).toBeNull();
  });

  it('falls back to home when nothing was stored', () => {
    expect(consumeDestination(makeStore())).toBe('/');
  });

  it('honours a custom fallback', () => {
    expect(consumeDestination(makeStore(), '/pages/my-bookings.html')).toBe('/pages/my-bookings.html');
  });
});

describe('requireAuth', () => {
  it('redirects an unauthenticated visitor, preserving the destination', async () => {
    getSession.mockResolvedValue(null);
    const store = makeStore();
    const redirect = vi.fn();

    const user = await requireAuth({ store, redirect });

    expect(user).toBeNull();
    expect(redirect).toHaveBeenCalledWith('/pages/my-bookings.html?tab=owner', store);
  });

  it('redirects when the session exists but has no user', async () => {
    getSession.mockResolvedValue({});
    const redirect = vi.fn();
    expect(await requireAuth({ store: makeStore(), redirect })).toBeNull();
    expect(redirect).toHaveBeenCalled();
  });

  it('lets an authenticated user through and redirects nobody', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1', email: 'mari@example.com' } });
    const redirect = vi.fn();

    const user = await requireAuth({ store: makeStore(), redirect });

    expect(user).toEqual({ id: 'user-1', email: 'mari@example.com' });
    expect(redirect).not.toHaveBeenCalled();
  });

  it('does not store a destination for signed-in users', async () => {
    getSession.mockResolvedValue({ user: { id: 'user-1' } });
    const store = makeStore();
    await requireAuth({ store, redirect: vi.fn() });
    expect(store.getItem(DESTINATION_KEY)).toBeNull();
  });
});
