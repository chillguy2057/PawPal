import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { newDb, applyMigrations, as } from './harness.js';
import { addUser, addPet, addProvider, book, categoryId, errorOf, inDays } from './fixtures.js';

let db, owner, prov;
before(async () => {
  db = await newDb();
  await applyMigrations(db);
  owner = await addUser(db);
  prov = await addProvider(db, { categories: ['dog', 'cat'], maxAnimals: 3 });
});

const setStatus = (id, status) =>
  db.query(
    `update bookings set status = $2,
       cancelled_at = case when $2 = 'cancelled' then now() end,
       cancelled_by = case when $2 = 'cancelled' then owner_id end
     where id = $1`,
    [id, status],
  );

test('a pet in a pending, confirmed or in-progress booking cannot be deleted', async () => {
  const pet = await addPet(db, owner);
  const b = (await book(db, owner, prov.serviceId, inDays(2), [pet])).rows[0];

  for (const status of ['pending', 'confirmed', 'in_progress']) {
    await setStatus(b.id, status);
    assert.equal(await errorOf(() => db.query(`delete from pets where id = $1`, [pet])), 'pet_in_open_booking', status);
  }
  assert.equal((await db.query(`select id from pets where id = $1`, [pet])).rows.length, 1);
});

test('the same rule holds when the owner deletes through the client API', async () => {
  const pet = await addPet(db, owner);
  const b = (await book(db, owner, prov.serviceId, inDays(3), [pet])).rows[0];
  await as(db, 'authenticated', owner, async () => {
    assert.equal(await errorOf(() => db.query(`delete from pets where id = $1`, [pet])), 'pet_in_open_booking');
  });
  await setStatus(b.id, 'cancelled');
  await as(db, 'authenticated', owner, async () => {
    const r = await db.query(`delete from pets where id = $1 returning id`, [pet]);
    assert.equal(r.rows.length, 1);
  });
});

test('finished bookings do not block deletion', async () => {
  for (const status of ['completed', 'rejected', 'cancelled', 'expired']) {
    const pet = await addPet(db, owner);
    const b = (await book(db, owner, prov.serviceId, inDays(4 + Math.random()), [pet])).rows[0];
    await setStatus(b.id, status);
    const r = await db.query(`delete from pets where id = $1 returning id`, [pet]);
    assert.equal(r.rows.length, 1, status);
  }
});

test('category cannot change while the pet is in an open booking; other edits are fine', async () => {
  const pet = await addPet(db, owner);
  const cat = await categoryId(db, 'cat');
  const b = (await book(db, owner, prov.serviceId, inDays(5), [pet])).rows[0];

  assert.equal(
    await errorOf(() => db.query(`update pets set category_id = $2 where id = $1`, [pet, cat])),
    'pet_in_open_booking',
  );
  await db.query(`update pets set name = 'Renamed', notes = 'Afraid of storms' where id = $1`, [pet]);
  await db.query(`update pets set category_id = category_id where id = $1`, [pet]); // unchanged value: allowed

  await setStatus(b.id, 'completed');
  await db.query(`update pets set category_id = $2 where id = $1`, [pet, cat]);
  assert.equal((await db.query(`select category_id from pets where id = $1`, [pet])).rows[0].category_id, cat);
});

test('a pet that was never booked can be deleted and edited freely', async () => {
  const pet = await addPet(db, owner);
  await db.query(`update pets set category_id = $2 where id = $1`, [pet, await categoryId(db, 'bird')]);
  assert.equal((await db.query(`delete from pets where id = $1 returning id`, [pet])).rows.length, 1);
});

test('guard helper is not callable by clients', async () => {
  const pet = await addPet(db, owner);
  await as(db, 'authenticated', owner, async () => {
    assert.match(await errorOf(() => db.query(`select pet_has_open_booking($1)`, [pet])), /permission denied/);
  });
});

test('existing pet access still works: owner and booked provider read, strangers do not', async () => {
  const pet = await addPet(db, owner, { name: 'Visible' });
  await book(db, owner, prov.serviceId, inDays(6), [pet]);
  const stranger = await addUser(db);
  const count = (uid) => as(db, 'authenticated', uid, async () => (await db.query(`select id from pets where id = $1`, [pet])).rows.length);
  assert.equal(await count(owner), 1);
  assert.equal(await count(prov.id), 1);
  assert.equal(await count(stranger), 0);
});
