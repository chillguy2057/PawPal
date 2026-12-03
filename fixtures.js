const HOUR = 3600e3;
const DAY = 24 * HOUR;
export const inHours = (h) => new Date(Date.now() + h * HOUR).toISOString();
export const inDays = (d) => new Date(Date.now() + d * DAY).toISOString();

let seq = 0;

// Inserting into auth.users fires the signup trigger, which creates the profile.
export async function addUser(db, { role = 'owner', first = 'Test', last = 'User' } = {}) {
  const email = `user${++seq}@example.ee`;
  const meta = JSON.stringify({ first_name: first, last_name: last, role });
  const { rows } = await db.query(
    `insert into auth.users (email, raw_user_meta_data) values ($1, $2::jsonb) returning id`,
    [email, meta],
  );
  return rows[0].id;
}

export async function categoryId(db, name) {
  const { rows } = await db.query(`select id from animal_categories where name = $1`, [name]);
  return rows[0].id;
}

export async function addPet(db, ownerId, { name = 'Rex', category = 'dog' } = {}) {
  const cat = await categoryId(db, category);
  const { rows } = await db.query(
    `insert into pets (owner_id, name, animal_type, category_id) values ($1, $2, $3, $4) returning id`,
    [ownerId, name, category, cat],
  );
  return rows[0].id;
}

// A provider with a profile, one service, and a long availability slot.
export async function addProvider(db, opts = {}) {
  const {
    first = 'Prov', last = 'Ider', lat = 59.437, lng = 24.753, radius = null,
    reliability = null, price = 15, serviceType = 'dog_walking', duration = 60,
    maxAnimals = 2, categories = ['dog'], availability = true, label = 'Tallinn',
  } = opts;
  const id = await addUser(db, { role: 'caretaker', first, last });
  await db.query(
    `insert into provider_profiles (user_id, latitude, longitude, location_label, service_radius_km, reliability_score)
     values ($1, $2, $3, $4, $5, $6)`,
    [id, lat, lng, label, radius, reliability],
  );
  const svc = await db.query(
    `insert into services (provider_id, service_type, price, duration_minutes, max_animals)
     values ($1, $2, $3, $4, $5) returning id`,
    [id, serviceType, price, duration, maxAnimals],
  );
  const serviceId = svc.rows[0].id;
  for (const c of categories) {
    await db.query(`insert into service_animal_categories values ($1, $2)`, [serviceId, await categoryId(db, c)]);
  }
  if (availability) {
    await db.query(`insert into availability (provider_id, start_time, end_time) values ($1, $2, $3)`, [
      id, inHours(1), inDays(10),
    ]);
  }
  return { id, serviceId };
}

export const book = (db, owner, serviceId, start, pets, message = null) =>
  db.query(`select * from create_booking($1, $2, $3, $4::uuid[], $5)`, [owner, serviceId, start, pets, message]);

// Runs a statement and returns the error message (or null).
export async function errorOf(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e.message;
  }
}
