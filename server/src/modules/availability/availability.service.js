import { AppError, fromDbError, unwrap } from '../../lib/errors.js';

const COLUMNS = 'id, provider_id, start_time, end_time, created_at';
const MAX_LISTED = 200; // the database allows at most 100 upcoming slots

// Codes raised by the functions in migration 20261203000900.
const RPC_ERRORS = {
  caretaker_role_required: [403, 'Switch your role to caretaker or both before adding availability'],
  provider_profile_required: [409, 'Create your provider profile before adding availability'],
  invalid_range: [400, 'The end must be after the start'],
  start_in_past: [400, 'The start must be in the future'],
  slot_too_short: [400, 'A slot must be at least 30 minutes long'],
  slot_too_long: [400, 'A slot can be at most 30 days long'],
  too_far_ahead: [400, 'Availability can be set at most one year ahead'],
  too_many_slots: [409, 'You can have at most 100 upcoming slots'],
  slot_overlaps: [409, 'This slot overlaps another one of yours'],
  slot_in_past: [409, 'This slot has already ended'],
  slot_has_bookings: [
    409,
    'Active bookings fall inside this slot. Reject or cancel them first, or keep the slot covering them.',
  ],
  availability_not_found: [404, 'Slot not found'],
};

function fromRpcError(error) {
  const known = RPC_ERRORS[error.message];
  return known ? new AppError(known[0], error.message, known[1]) : fromDbError(error);
}

// Slots a provider can take bookings in.
//   admin — service role: writes (create/update/delete functions)
//   db    — the caller's RLS client: reading their own slots
//   anon  — public free windows of any provider
export function createAvailabilityService({ admin, anon }) {
  async function create(user, { start_time, end_time }) {
    const { data, error } = await admin.rpc('create_availability', {
      p_provider: user.id,
      p_start: start_time,
      p_end: end_time,
    });
    if (error) throw fromRpcError(error);
    return data;
  }

  // The provider's own raw slots that touch the window.
  async function listMine(db, user, { from, to }) {
    const rows = unwrap(
      await db
        .from('availability')
        .select(COLUMNS)
        .eq('provider_id', user.id)
        .gt('end_time', from)
        .lt('start_time', to)
        .order('start_time')
        .limit(MAX_LISTED),
    );
    return { items: rows };
  }

  async function update(user, id, { start_time, end_time }) {
    const { data, error } = await admin.rpc('update_availability', {
      p_provider: user.id,
      p_id: id,
      p_start: start_time ?? null,
      p_end: end_time ?? null,
    });
    if (error) throw fromRpcError(error);
    return data;
  }

  async function remove(user, id) {
    const { error } = await admin.rpc('delete_availability', { p_provider: user.id, p_id: id });
    if (error) throw fromRpcError(error);
  }

  // Public. Free time only: slots minus confirmed/running bookings.
  async function freeWindows(providerId, { from, to }) {
    const { data, error } = await anon.rpc('provider_free_windows', {
      p_provider: providerId,
      p_from: from,
      p_to: to,
    });
    if (error) throw fromDbError(error);
    return { provider_id: providerId, from, to, items: data ?? [] };
  }

  return { create, listMine, update, remove, freeWindows };
}
