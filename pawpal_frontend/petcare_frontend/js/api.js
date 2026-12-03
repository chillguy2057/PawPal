/**
 * PawPal — data layer.
 *
 * Every page talks to data only through the functions in this file. They call
 * the PawPal API (server/ in this repository) instead of writing to Supabase
 * tables directly: since the backend migrations, bookings, availability,
 * reviews and messages can only be written through the API, which checks the
 * business rules (prices, slots, double bookings, who may do what).
 *
 * The functions keep the names, arguments and return shapes the pages already
 * use, so the pages did not have to change. Supabase is still used for
 * sign-in (its session token is sent to the API) and for reading the public
 * list of animal categories.
 *
 * API_URL comes from env.js (see env.example.js); default http://localhost:3000.
 */

import { supabase, getSession } from './supabase.js';
import * as env from '../env.js';

const API_URL = (env.API_URL || 'http://localhost:3000').replace(/\/$/, '');

// Language of error messages returned by the API: 'en' or 'et'.
// The UI is in English for now; switch to 'et' together with the UI texts.
const LANGUAGE = 'en';

// Search needs a position. The browser's location is asked for once; if the
// user declines (or it takes too long), search runs around Tallinn centre.
const DEFAULT_POSITION = { lat: 59.437, lng: 24.7536 };
const POSITION_TIMEOUT_MS = 4000;

/* ------------------------------------------------------------------ http -- */

/** Error thrown for failed API calls. `code` is stable, `message` is for people. */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(method, path, { body, query, auth = true } = {}) {
  const url = new URL(API_URL + path);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  }

  const headers = { 'Accept-Language': LANGUAGE };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const session = await getSession();
    if (!session?.access_token) throw new ApiError(401, 'unauthorized', 'Please log in again.');
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  let response;
  try {
    response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, 'network_error', `Cannot reach the PawPal API at ${API_URL}. Is the server running?`);
  }

  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = data?.error ?? {};
    const detail = error.details?.map((d) => (d.path ? `${d.path}: ${d.message}` : d.message)).join('; ');
    throw new ApiError(
      response.status,
      error.code ?? 'http_error',
      [error.message ?? `Request failed (${response.status})`, detail].filter(Boolean).join(' — '),
      error.details,
    );
  }
  return data;
}

const get = (path, options) => request('GET', path, options);
const post = (path, body, options) => request('POST', path, { ...options, body: body ?? {} });
const patch = (path, body) => request('PATCH', path, { body });
const put = (path, body) => request('PUT', path, { body });
const del = (path) => request('DELETE', path);

/** datetime-local value ("2026-12-05T09:00") or ISO → ISO with offset. */
function toIso(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApiError(400, 'invalid_time', 'Invalid date or time.');
  return date.toISOString();
}

let positionPromise = null;

/** The user's position from the browser, or Tallinn centre. Never rejects. */
export function currentPosition() {
  if (!positionPromise) {
    positionPromise = new Promise((resolve) => {
      const geo = globalThis.navigator?.geolocation;
      if (!geo) return resolve({ ...DEFAULT_POSITION, fallback: true });
      const timer = setTimeout(() => resolve({ ...DEFAULT_POSITION, fallback: true }), POSITION_TIMEOUT_MS);
      geo.getCurrentPosition(
        (p) => { clearTimeout(timer); resolve({ lat: p.coords.latitude, lng: p.coords.longitude }); },
        () => { clearTimeout(timer); resolve({ ...DEFAULT_POSITION, fallback: true }); },
        { maximumAge: 10 * 60 * 1000, timeout: POSITION_TIMEOUT_MS },
      );
    });
  }
  return positionPromise;
}

/* ------------------------------------------------------- animal categories -- */
// The API names categories ('dog', 'cat', ...); the pages use their ids.

let categoriesPromise = null;

export async function listAnimalCategories() {
  if (!categoriesPromise) {
    categoriesPromise = (async () => {
      if (!supabase) throw new Error('Supabase is not configured.');
      const { data, error } = await supabase.from('animal_categories').select('id, name').order('name');
      if (error) throw error;
      return data ?? [];
    })();
    categoriesPromise.catch(() => { categoriesPromise = null; });
  }
  return categoriesPromise;
}

async function categoryNameOf(id) {
  if (id === undefined || id === null || id === '') return undefined;
  const found = (await listAnimalCategories()).find((c) => String(c.id) === String(id));
  if (!found) throw new ApiError(400, 'unknown_animal_category', 'Unknown animal category.');
  return found.name;
}

async function categoryLinks(names = []) {
  const all = await listAnimalCategories();
  return names
    .map((name) => all.find((c) => c.name === name))
    .filter(Boolean)
    .map((c) => ({ category_id: c.id }));
}

/* ------------------------------------------------------------------ pets -- */

function toPet(pet) {
  return { ...pet, animal_categories: pet.category ? { name: pet.category } : null };
}

async function petBody(pet) {
  const body = {};
  if (pet.name !== undefined) body.name = pet.name;
  if (pet.animal_type !== undefined) body.animal_type = pet.animal_type || undefined;
  if (pet.notes !== undefined) body.notes = pet.notes || null;
  const category = await categoryNameOf(pet.category_id);
  if (category) body.category = category;
  return body;
}

/** The signed-in user's pets (ownerId is kept for compatibility; the token decides). */
export async function listPets(_ownerId) {
  const { items } = await get('/pets');
  return items.map(toPet);
}

export async function createPet(_ownerId, pet) {
  return toPet(await post('/pets', await petBody(pet)));
}

export async function updatePet(id, pet) {
  return toPet(await patch(`/pets/${id}`, await petBody(pet)));
}

export async function deletePet(id) {
  await del(`/pets/${id}`);
}

/* -------------------------------------------------------------- bookings -- */

function toBooking(b) {
  return {
    ...b,
    service_id: b.service?.id ?? null,
    services: b.service
      ? { service_type: b.service.service_type, price: b.agreed_price, duration_minutes: b.service.duration_minutes }
      : null,
    booking_pets: (b.pets ?? []).map((p) => ({ pet_id: p.id, pets: { name: p.name, animal_type: p.animal_type } })),
  };
}

/** Bookings where the user is owner or provider (newest first, up to 300). */
export async function listBookings(_userId) {
  const all = [];
  for (let offset = 0; offset < 300; offset += 100) {
    const page = await get('/bookings', { query: { limit: 100, offset } });
    all.push(...page.items);
    if (all.length >= page.total || page.items.length === 0) break;
  }
  return all.map(toBooking);
}

/**
 * Requests a booking. Price, end time and provider come from the service on
 * the server; owner_id, provider_id, end_time and agreed_price are ignored.
 */
export async function createBooking({ service_id, start_time, pet_ids, message }) {
  return post('/bookings', {
    service_id,
    start_time: toIso(start_time),
    pet_ids,
    ...(message ? { message } : {}),
  });
}

const ACTION_FOR_STATUS = {
  confirmed: 'confirm',
  rejected: 'reject',
  in_progress: 'start',
  completed: 'complete',
  cancelled: 'cancel',
};

/** Moves a booking to `status` through the matching action (confirm, reject, ...). */
export async function updateBookingStatus(id, status, reason) {
  const action = ACTION_FOR_STATUS[status];
  if (!action) throw new ApiError(400, 'invalid_action', `Cannot change a booking to "${status}".`);
  return toBooking(await post(`/bookings/${id}/${action}`, reason ? { reason } : {}));
}

/* ------------------------------------------------------------ providers -- */

async function toProvider(p, { availability } = {}) {
  const services = await Promise.all(
    (p.services ?? []).map(async (s) => ({
      ...s,
      service_animal_categories: await categoryLinks(s.animal_categories),
    })),
  );
  return {
    user_id: p.provider_id,
    bio: p.bio ?? null,
    // Rounded to about 500 m by the server; exact positions are private.
    latitude: p.approx_lat,
    longitude: p.approx_lng,
    location_label: p.location_label ?? null,
    service_radius_km: p.service_radius_km ?? null,
    reliability_score: p.reliability_score ?? null,
    rating_avg: p.rating_avg ?? null,
    review_count: p.review_count ?? 0,
    distance_km: p.distance_km ?? null,
    profiles: { first_name: p.first_name, last_name: p.last_initial ? `${p.last_initial}.` : '' },
    services,
    ...(availability ? { availability } : {}),
  };
}

/**
 * Providers near the user (browser location, else Tallinn centre), up to
 * 100 km, who also serve that spot (their own service radius).
 * Optional filters: animal_category_id, min_price, max_price, lat, lng, radius_km.
 */
export async function listProviders({ animal_category_id, min_price, max_price, lat, lng, radius_km } = {}) {
  const category = await categoryNameOf(animal_category_id);
  const here = lat != null && lng != null ? { lat, lng } : await currentPosition();
  const items = [];
  for (let offset = 0; offset < 200; offset += 50) {
    const page = await get('/providers', {
      auth: false,
      query: {
        lat: here.lat,
        lng: here.lng,
        radius_km: radius_km ?? 100,
        category,
        min_price,
        max_price,
        limit: 50,
        offset,
      },
    });
    items.push(...page.items);
    if (items.length >= page.total || page.items.length === 0) break;
  }
  return Promise.all(items.map((p) => toProvider(p)));
}

/** Public provider card plus free time in the next 30 days as `availability`. */
export async function getProvider(userId) {
  const [card, free] = await Promise.all([
    get(`/providers/${userId}`, { auth: false }),
    get(`/providers/${userId}/availability`, { auth: false }).catch(() => ({ items: [] })),
  ]);
  const availability = (free.items ?? []).map((w, i) => ({ id: `window-${i}`, ...w }));
  return toProvider(card, { availability });
}

/**
 * Creates or replaces the signed-in user's provider profile. An account with
 * the plain owner role is switched to "both" (owner and caretaker) first.
 */
export async function upsertProviderProfile(_userId, profile) {
  const body = {
    latitude: Number(profile.latitude),
    longitude: Number(profile.longitude),
    location_label: profile.location_label || null,
    bio: profile.bio || null,
    service_radius_km: profile.service_radius_km ? Number(profile.service_radius_km) : null,
  };
  try {
    return await put('/me/provider-profile', body);
  } catch (error) {
    if (error.code !== 'caretaker_role_required') throw error;
    await patch('/me', { role: 'both' });
    return put('/me/provider-profile', body);
  }
}

/* ---------------------------------------------------------- services/avail -- */

async function toService(s) {
  return { ...s, service_animal_categories: await categoryLinks(s.animal_categories) };
}

async function categoryNames(categoryIds = []) {
  return Promise.all(categoryIds.map((id) => categoryNameOf(id)));
}

/** The signed-in provider's own services. */
export async function listServices(_providerId) {
  const { items } = await get('/services');
  return Promise.all(items.map(toService));
}

export async function createService(_providerId, service, categoryIds = []) {
  return toService(
    await post('/services', {
      service_type: service.service_type,
      description: service.description || undefined,
      price: Number(service.price),
      duration_minutes: Number(service.duration_minutes),
      max_animals: service.max_animals ? Number(service.max_animals) : undefined,
      animal_categories: await categoryNames(categoryIds),
    }),
  );
}

/** `service_type` cannot change after creation (existing bookings refer to it). */
export async function updateService(id, service, categoryIds) {
  const body = {};
  if (service.description !== undefined) body.description = service.description || null;
  if (service.price !== undefined) body.price = Number(service.price);
  if (service.duration_minutes !== undefined) body.duration_minutes = Number(service.duration_minutes);
  if (service.max_animals !== undefined) body.max_animals = Number(service.max_animals);
  if (service.is_active !== undefined) body.is_active = Boolean(service.is_active);
  if (Array.isArray(categoryIds)) body.animal_categories = await categoryNames(categoryIds);
  return toService(await patch(`/services/${id}`, body));
}

/** The signed-in provider's own slots, from now to 90 days ahead. */
export async function listAvailability(_providerId) {
  const from = new Date();
  const to = new Date(from.getTime() + 90 * 24 * 3600e3);
  const { items } = await get('/availability', { query: { from: from.toISOString(), to: to.toISOString() } });
  return items;
}

export async function addAvailability(_providerId, slot) {
  return post('/availability', { start_time: toIso(slot.start_time), end_time: toIso(slot.end_time) });
}

export async function removeAvailability(id) {
  await del(`/availability/${id}`);
}

/* ------------------------------------------------------------ reviews/msg -- */

/** Newest first. Reviewer is shown as "Anna K." (ids are not public). */
export async function listReviews(providerId) {
  try {
    const { items } = await get(`/providers/${providerId}/reviews`, { auth: false, query: { limit: 50 } });
    return items.map((r) => ({ ...r, profiles: { first_name: r.reviewer, last_name: '' } }));
  } catch (error) {
    if (error.status === 404) return [];
    throw error;
  }
}

export async function createReview({ bookingId, rating, comment }) {
  return post(`/bookings/${bookingId}/review`, { rating: Number(rating), comment: comment || null });
}

/** Oldest first (the latest 100). */
export async function listMessages(bookingId) {
  const { items } = await get(`/bookings/${bookingId}/messages`, { query: { limit: 100 } });
  post(`/bookings/${bookingId}/messages/read`).catch(() => {});
  return [...items].reverse();
}

/** The recipient is always the other party of the booking (decided by the server). */
export async function sendMessage({ bookingId, content }) {
  return post(`/bookings/${bookingId}/messages`, { content });
}
