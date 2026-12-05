import { AppError, fromDbError, notFound, unwrap } from '../../lib/errors.js';
import { createCategoryDirectory } from '../../lib/categories.js';

const COLUMNS = 'id, name, animal_type, category_id, notes, created_at';
const MAX_LISTED = 100;

// Raised by the pets_guard_* triggers (migration 20261203000700).
function toAppError(error) {
  if (error.message === 'pet_in_open_booking') {
    return new AppError(409, 'pet_in_open_booking', 'This pet is part of an open booking');
  }
  return fromDbError(error);
}

// db   — the caller's RLS-scoped client; every query is also filtered by
//        owner_id, because RLS additionally lets a caretaker read the pets of
//        their bookings and "my pets" must never include those.
// categories — name <-> id lookup, shared with the other modules.
export function createPetService({ anon, categories = createCategoryDirectory({ anon }) }) {
  async function toDto(row) {
    const { category_id: categoryId, ...rest } = row;
    return { ...rest, category: await categories.nameOf(categoryId) };
  }

  async function create(db, user, input) {
    const { category, animal_type: animalType, ...rest } = input;
    const row = {
      owner_id: user.id,
      ...rest,
      animal_type: animalType ?? category,
      category_id: await categories.idOf(category),
    };
    const { data, error } = await db.from('pets').insert(row).select(COLUMNS).single();
    if (error) throw toAppError(error);
    return toDto(data);
  }

  async function list(db, user) {
    const rows = unwrap(
      await db.from('pets').select(COLUMNS).eq('owner_id', user.id).order('name').limit(MAX_LISTED),
    );
    return { items: await Promise.all(rows.map(toDto)) };
  }

  // Visible to the owner and, through RLS, to a caretaker with a booking for it.
  async function get(db, id) {
    const row = unwrap(await db.from('pets').select(COLUMNS).eq('id', id).maybeSingle());
    if (!row) throw notFound('Pet not found');
    return toDto(row);
  }

  async function update(db, user, id, input) {
    const { category, ...rest } = input;
    const patch = { ...rest };
    if (category !== undefined) patch.category_id = await categories.idOf(category);

    const { data, error } = await db
      .from('pets')
      .update(patch)
      .eq('id', id)
      .eq('owner_id', user.id)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw toAppError(error);
    if (!data) throw notFound('Pet not found');
    return toDto(data);
  }

  async function remove(db, user, id) {
    const { data, error } = await db
      .from('pets')
      .delete()
      .eq('id', id)
      .eq('owner_id', user.id)
      .select('id')
      .maybeSingle();
    if (error) throw toAppError(error);
    if (!data) throw notFound('Pet not found');
  }

  return { create, list, get, update, remove };
}
