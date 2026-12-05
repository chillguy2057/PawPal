import { describe, it, expect, vi, beforeEach } from 'vitest';

const CATEGORIES = [
  { id: 1, name: 'cat' },
  { id: 2, name: 'dog' },
];

vi.mock('../js/supabase.js', () => ({
  getSession: vi.fn(async () => ({ access_token: 'token-123', user: { id: 'me' } })),
  supabase: {
    from: () => ({ select: () => ({ order: async () => ({ data: CATEGORIES, error: null }) }) }),
  },
}));
vi.mock('../env.js', () => ({ API_URL: 'http://api.test/' }));

const api = await import('../js/api.js');
const { getSession } = await import('../js/supabase.js');

/** Queue of responses; records every request. */
let calls;
let responses;
function respond(status, body) {
  responses.push({ status, body });
}
beforeEach(() => {
  calls = [];
  responses = [];
  globalThis.fetch = vi.fn(async (url, init) => {
    calls.push({ url: new URL(url), method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const next = responses.shift() ?? { status: 200, body: {} };
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body,
    };
  });
});

describe('http layer', () => {
  it('sends the Supabase token and the language to the API URL from env.js', async () => {
    respond(200, { items: [] });
    await api.listPets('ignored');
    expect(calls[0].url.href).toBe('http://api.test/pets');
    expect(calls[0].headers.Authorization).toBe('Bearer token-123');
    expect(calls[0].headers['Accept-Language']).toBe('en');
  });

  it('turns API errors into ApiError with code and readable message', async () => {
    respond(409, { error: { code: 'provider_busy', message: 'The provider already has a booking at that time' } });
    const error = await api.createBooking({ service_id: 's1', start_time: '2030-01-05T10:00', pet_ids: ['p1'] }).catch((e) => e);
    expect(error).toBeInstanceOf(api.ApiError);
    expect(error.status).toBe(409);
    expect(error.code).toBe('provider_busy');
    expect(error.message).toBe('The provider already has a booking at that time');
  });

  it('includes validation details in the message', async () => {
    respond(400, { error: { code: 'validation_error', message: 'Invalid request', details: [{ path: 'price', message: 'Too big' }] } });
    const error = await api.createService('me', { service_type: 'dog_walking', price: 1e9, duration_minutes: 30 }, [2]).catch((e) => e);
    expect(error.message).toBe('Invalid request — price: Too big');
  });

  it('explains when the server is not running', async () => {
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const error = await api.listPets().catch((e) => e);
    expect(error.code).toBe('network_error');
    expect(error.message).toMatch(/Cannot reach the PawPal API at http:\/\/api\.test/);
  });

  it('asks to log in again without a session', async () => {
    getSession.mockResolvedValueOnce(null);
    const error = await api.listPets().catch((e) => e);
    expect(error.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe('pets', () => {
  it('lists pets in the shape the pages use', async () => {
    respond(200, { items: [{ id: 'p1', name: 'Rex', animal_type: 'Labrador', category_id: 2, category: 'dog', notes: null }] });
    const [pet] = await api.listPets('me');
    expect(pet).toMatchObject({ id: 'p1', name: 'Rex', category_id: 2, animal_categories: { name: 'dog' } });
  });

  it('sends the category by name and clears empty notes', async () => {
    respond(201, { id: 'p1', category: 'cat' });
    await api.createPet('me', { name: 'Tom', animal_type: '', category_id: '1', notes: '' });
    expect(calls[0].method).toBe('POST');
    expect(calls[0].body).toEqual({ name: 'Tom', category: 'cat', notes: null });

    respond(200, { id: 'p1', category: 'dog' });
    await api.updatePet('p1', { category_id: 2 });
    expect(calls[1]).toMatchObject({ method: 'PATCH', body: { category: 'dog' } });
    expect(calls[1].url.pathname).toBe('/pets/p1');
  });
});

describe('bookings', () => {
  it('creates through POST /bookings; price and end time are decided by the server', async () => {
    respond(201, { id: 'b1' });
    await api.createBooking({
      service_id: 's1', owner_id: 'x', provider_id: 'y', start_time: '2030-01-05T10:00:00Z',
      end_time: '2030-01-05T11:00:00Z', pet_ids: ['p1'], agreed_price: 1,
    });
    expect(calls[0].url.pathname).toBe('/bookings');
    expect(calls[0].body).toEqual({ service_id: 's1', start_time: '2030-01-05T10:00:00.000Z', pet_ids: ['p1'] });
  });

  it('maps a target status to the booking action', async () => {
    const table = { confirmed: 'confirm', rejected: 'reject', in_progress: 'start', completed: 'complete', cancelled: 'cancel' };
    for (const [status, action] of Object.entries(table)) {
      respond(200, { id: 'b1', status });
      await api.updateBookingStatus('b1', status);
      expect(calls.at(-1)).toMatchObject({ method: 'POST' });
      expect(calls.at(-1).url.pathname).toBe(`/bookings/b1/${action}`);
    }
    await expect(api.updateBookingStatus('b1', 'pending')).rejects.toThrow(/Cannot change/);
  });

  it('lists bookings in the old shape, across pages', async () => {
    const booking = (id) => ({
      id, status: 'pending', owner_id: 'me', provider_id: 'p', start_time: 't', end_time: 't', agreed_price: 15,
      service: { id: 's1', service_type: 'dog_walking', duration_minutes: 60 },
      pets: [{ id: 'p1', name: 'Rex', animal_type: 'Labrador' }],
    });
    respond(200, { total: 101, items: Array.from({ length: 100 }, (_, i) => booking(`b${i}`)) });
    respond(200, { total: 101, items: [booking('b100')] });
    const list = await api.listBookings('me');
    expect(list).toHaveLength(101);
    expect(calls.map((c) => c.url.searchParams.get('offset'))).toEqual(['0', '100']);
    expect(list[0]).toMatchObject({
      service_id: 's1',
      services: { service_type: 'dog_walking', price: 15, duration_minutes: 60 },
      booking_pets: [{ pet_id: 'p1', pets: { name: 'Rex', animal_type: 'Labrador' } }],
    });
  });
});

describe('providers', () => {
  const item = {
    provider_id: 'u1', first_name: 'Anna', last_initial: 'K', bio: 'Hi', location_label: 'Kalamaja',
    service_radius_km: 5, approx_lat: 59.445, approx_lng: 24.73, reliability_score: 80,
    services: [{ id: 's1', service_type: 'dog_walking', price: 15, duration_minutes: 60, max_animals: 2, animal_categories: ['dog'] }],
  };

  it('searches publicly around Tallinn by default and maps to the old shape', async () => {
    respond(200, { total: 1, items: [item] });
    const [p] = await api.listProviders({ animal_category_id: '2', min_price: 10 });
    const q = calls[0].url.searchParams;
    expect(calls[0].url.pathname).toBe('/providers');
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(Object.fromEntries(q)).toMatchObject({ lat: '59.437', lng: '24.7536', radius_km: '100', category: 'dog', min_price: '10' });
    expect(q.has('max_price')).toBe(false);
    expect(p).toMatchObject({
      user_id: 'u1', latitude: 59.445, longitude: 24.73, service_radius_km: 5, reliability_score: 80,
      profiles: { first_name: 'Anna', last_name: 'K.' },
    });
    expect(p.services[0].service_animal_categories).toEqual([{ category_id: 2 }]);
  });

  it('searches around the browser location when it is shared', async () => {
    vi.resetModules();
    globalThis.navigator.geolocation = { getCurrentPosition: (ok) => ok({ coords: { latitude: 58.38, longitude: 26.72 } }) };
    const fresh = await import('../js/api.js');
    respond(200, { total: 0, items: [] });
    await fresh.listProviders();
    expect(calls[0].url.searchParams.get('lat')).toBe('58.38');
    expect(calls[0].url.searchParams.get('lng')).toBe('26.72');
    delete globalThis.navigator.geolocation;
  });

  it('combines the public card with free time windows', async () => {
    respond(200, item);
    respond(200, { items: [{ start_time: 'a', end_time: 'b' }] });
    const p = await api.getProvider('u1');
    expect(calls.map((c) => c.url.pathname)).toEqual(['/providers/u1', '/providers/u1/availability']);
    expect(p.availability).toEqual([{ id: 'window-0', start_time: 'a', end_time: 'b' }]);
  });

  it('switches an owner account to "both" before creating a provider profile', async () => {
    respond(403, { error: { code: 'caretaker_role_required', message: 'x' } });
    respond(200, { id: 'me', role: 'both' });
    respond(201, { user_id: 'me' });
    await api.upsertProviderProfile('me', { latitude: '59.4', longitude: '24.7', bio: '', service_radius_km: '5', location_label: 'L' });
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(['PUT /me/provider-profile', 'PATCH /me', 'PUT /me/provider-profile']);
    expect(calls[1].body).toEqual({ role: 'both' });
    expect(calls[2].body).toEqual({ latitude: 59.4, longitude: 24.7, location_label: 'L', bio: null, service_radius_km: 5 });
  });
});

describe('services, availability, reviews, messages', () => {
  it('never sends service_type on update and sends categories by name', async () => {
    respond(200, { id: 's1', animal_categories: ['cat', 'dog'] });
    const s = await api.updateService('s1', { service_type: 'pet_sitting', price: '20', description: '' }, ['1', '2']);
    expect(calls[0].body).toEqual({ price: 20, description: null, animal_categories: ['cat', 'dog'] });
    expect(s.service_animal_categories).toEqual([{ category_id: 1 }, { category_id: 2 }]);
  });

  it('adds availability with ISO times', async () => {
    respond(201, { id: 'a1' });
    await api.addAvailability('me', { start_time: '2030-01-05T08:00:00Z', end_time: '2030-01-05T12:00:00Z' });
    expect(calls[0].body).toEqual({ start_time: '2030-01-05T08:00:00.000Z', end_time: '2030-01-05T12:00:00.000Z' });
  });

  it('lists reviews with the reviewer name, and an empty list for unknown providers', async () => {
    respond(200, { items: [{ id: 'r1', rating: 5, comment: 'Great', reviewer: 'Mari T.' }] });
    const [r] = await api.listReviews('u1');
    expect(r.profiles).toEqual({ first_name: 'Mari T.', last_name: '' });
    respond(404, { error: { code: 'not_found', message: 'Provider not found' } });
    expect(await api.listReviews('nobody')).toEqual([]);
  });

  it('shows messages oldest first and marks them read', async () => {
    respond(200, { items: [{ id: 'm2' }, { id: 'm1' }] });
    const list = await api.listMessages('b1');
    expect(list.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(['GET /bookings/b1/messages', 'POST /bookings/b1/messages/read']);
  });

  it('sends messages and reviews without client-chosen ids', async () => {
    await api.sendMessage({ bookingId: 'b1', senderId: 'x', recipientId: 'y', content: 'Hi' });
    await api.createReview({ bookingId: 'b1', reviewerId: 'x', rating: '4', comment: '' });
    expect(calls[0].body).toEqual({ content: 'Hi' });
    expect(calls[1].url.pathname).toBe('/bookings/b1/review');
    expect(calls[1].body).toEqual({ rating: 4, comment: null });
  });
});
