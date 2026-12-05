import { AppError, conflict, fromDbError, notFound, unwrap } from '../../lib/errors.js';
import { planTransition } from './booking.states.js';

// Error codes raised by the create_booking SQL function.
const CREATE_ERRORS = {
  service_unavailable: [404, 'This service is not available'],
  own_service: [400, 'You cannot book your own service'],
  start_in_past: [400, 'Start time must be in the future'],
  no_pets: [400, 'Choose at least one pet'],
  too_many_pets: [400, 'Too many pets for this service'],
  pet_not_found: [400, 'One or more pets were not found'],
  animal_not_accepted: [400, 'This service does not accept one of the selected animals'],
  outside_availability: [409, 'The provider is not available at that time'],
  provider_busy: [409, 'The provider already has a booking at that time'],
  duplicate_request: [409, 'You already requested this booking'],
};

const DETAIL_COLUMNS = `
  id, status, start_time, end_time, agreed_price, created_at, updated_at,
  responded_at, confirmed_at, started_at, completed_at,
  cancelled_at, cancelled_by, cancel_reason,
  owner:profiles!bookings_owner_id_fkey(id, first_name, last_name),
  provider:profiles!bookings_provider_id_fkey(id, first_name, last_name),
  service:services(id, service_type, description, duration_minutes),
  pets:booking_pets(pet:pets(id, name, animal_type)),
  review:reviews(id, rating, comment, created_at)
`;

// Flattens Supabase's embedded shapes into a stable API shape.
function toDto(row) {
  const { owner, provider, pets, review, ...rest } = row;
  return {
    ...rest,
    owner_id: owner?.id,
    provider_id: provider?.id,
    owner,
    provider,
    pets: (pets ?? []).map((p) => p.pet).filter(Boolean),
    review: Array.isArray(review) ? (review[0] ?? null) : (review ?? null),
  };
}

// db    — the caller's RLS-scoped client (reads: only the two parties see a booking)
// admin — service role, used for writes after the rules below have been checked
export function createBookingService({ admin, onProviderChanged = async () => {}, now = () => new Date() }) {
  async function create(ownerId, input) {
    const { data, error } = await admin.rpc('create_booking', {
      p_owner: ownerId,
      p_service: input.service_id,
      p_start: input.start_time,
      p_pet_ids: input.pet_ids,
      p_message: input.message ?? null,
    });
    if (error) {
      const known = CREATE_ERRORS[error.message];
      if (known) throw new AppError(known[0], error.message, known[1]);
      throw fromDbError(error);
    }
    return data;
  }

  async function list(db, userId, { role, status, limit, offset }) {
    let query = db
      .from('bookings')
      .select(DETAIL_COLUMNS, { count: 'exact' })
      .order('start_time', { ascending: false })
      .range(offset, offset + limit - 1);
    if (role === 'owner') query = query.eq('owner_id', userId);
    if (role === 'provider') query = query.eq('provider_id', userId);
    if (status) query = query.in('status', status);

    const { data, error, count } = await query;
    if (error) throw fromDbError(error);
    return { total: count ?? 0, limit, offset, items: data.map(toDto) };
  }

  async function get(db, id) {
    const row = unwrap(await db.from('bookings').select(DETAIL_COLUMNS).eq('id', id).maybeSingle());
    if (!row) throw notFound('Booking not found');
    return toDto(row);
  }

  async function transition(db, actorId, id, action, reason = null) {
    // Read through RLS: a non-participant gets 404, never learns it exists.
    const booking = unwrap(
      await db
        .from('bookings')
        .select('id, status, owner_id, provider_id, start_time')
        .eq('id', id)
        .maybeSingle(),
    );
    if (!booking) throw notFound('Booking not found');

    const { from, patch } = planTransition({ booking, action, actorId, now: now(), reason });

    // Compare-and-set on status: if someone else changed the booking between
    // our read and this write, no row matches and we report a conflict
    // instead of overwriting their change.
    const { data, error } = await admin
      .from('bookings')
      .update(patch)
      .eq('id', id)
      .eq('status', from)
      .select('id')
      .maybeSingle();
    if (error) {
      if (error.code === '23P01') {
        throw conflict('You already have a confirmed booking at this time');
      }
      throw fromDbError(error);
    }
    if (!data) throw conflict('The booking was changed by someone else. Reload and try again.');

    await onProviderChanged(booking.provider_id);
    return get(db, id);
  }

  // Run periodically: pending requests whose start time passed expire.
  async function expireStale() {
    const providers = unwrap(await admin.rpc('expire_stale_bookings')) ?? [];
    for (const providerId of new Set(providers)) await onProviderChanged(providerId);
    return providers.length;
  }

  return { create, list, get, transition, expireStale };
}
