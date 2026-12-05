import { AppError, fromDbError, notFound, unwrap } from '../../lib/errors.js';

const COLUMNS =
  'id, provider_id, service_type, description, price, duration_minutes, max_animals, is_active, created_at, updated_at';
const MAX_LISTED = 20; // same cap as create_service

// Codes raised by create_service / update_service (migration 20261203000800).
const RPC_ERRORS = {
  caretaker_role_required: [403, 'Switch your role to caretaker or both before adding services'],
  provider_profile_required: [409, 'Create your provider profile before adding services'],
  no_animal_categories: [400, 'Choose at least one animal category'],
  unknown_animal_category: [400, 'Unknown animal category'],
  too_many_services: [409, `You can have at most ${MAX_LISTED} services`],
  service_not_found: [404, 'Service not found'],
};

function fromRpcError(error) {
  const known = RPC_ERRORS[error.message];
  return known ? new AppError(known[0], error.message, known[1]) : fromDbError(error);
}

// A "listing" is one row of the services table: something a provider offers.
//   admin — service role, only for create_service / update_service, which act
//           on behalf of the provider taken from the token
//   db    — the caller's RLS-scoped client, for reads and deletes
export function createListingService({ admin, categories }) {
  // Attaches the accepted animal categories (as names) to service rows.
  async function withCategories(db, rows) {
    if (rows.length === 0) return [];
    const links = unwrap(
      await db
        .from('service_animal_categories')
        .select('service_id, category_id')
        .in('service_id', rows.map((row) => row.id)),
    );
    const namesByService = new Map();
    for (const link of links) {
      const name = await categories.nameOf(link.category_id);
      if (!name) continue;
      if (!namesByService.has(link.service_id)) namesByService.set(link.service_id, []);
      namesByService.get(link.service_id).push(name);
    }
    return rows.map((row) => ({ ...row, animal_categories: (namesByService.get(row.id) ?? []).sort() }));
  }

  async function create(user, input) {
    const { data, error } = await admin.rpc('create_service', {
      p_provider: user.id,
      p_service_type: input.service_type,
      p_description: input.description,
      p_price: input.price,
      p_duration_minutes: input.duration_minutes,
      p_max_animals: input.max_animals,
      p_categories: input.animal_categories,
    });
    if (error) throw fromRpcError(error);
    return data;
  }

  // Includes inactive services: this is the provider's own list.
  async function listMine(db, user) {
    const rows = unwrap(
      await db.from('services').select(COLUMNS).eq('provider_id', user.id).order('created_at').limit(MAX_LISTED),
    );
    return { items: await withCategories(db, rows) };
  }

  // Row level security decides visibility: active services, the provider's
  // own, and ones the caller has booked.
  async function get(db, id) {
    const row = unwrap(await db.from('services').select(COLUMNS).eq('id', id).maybeSingle());
    if (!row) throw notFound('Service not found');
    return (await withCategories(db, [row]))[0];
  }

  async function update(user, id, input) {
    const { animal_categories: animalCategories, ...rest } = input;
    const fields = Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined));
    const { data, error } = await admin.rpc('update_service', {
      p_provider: user.id,
      p_id: id,
      p_fields: fields,
      p_categories: animalCategories ?? null,
    });
    if (error) throw fromRpcError(error);
    return data;
  }

  async function remove(db, user, id) {
    const { data, error } = await db
      .from('services')
      .delete()
      .eq('id', id)
      .eq('provider_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) {
      // bookings.service_id is ON DELETE RESTRICT: history must stay intact.
      if (error.code === '23503') {
        throw new AppError(
          409,
          'service_has_bookings',
          'This service has bookings and cannot be deleted. Deactivate it instead (is_active: false).',
        );
      }
      throw fromDbError(error);
    }
    if (!data) throw notFound('Service not found');
  }

  return { create, listMine, get, update, remove };
}
