/**
 * PawPal — data layer.
 * Thin wrappers over the Supabase tables named in the database README so no
 * page talks to the client directly and the schema lives in one place.
 */

import { supabase } from './supabase.js';

/* ------------------------------------------------------------------ pets -- */

export async function listPets(ownerId) {
  const { data, error } = await supabase
    .from('pets')
    .select('id, name, animal_type, category_id, notes, animal_categories(name)')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function createPet(ownerId, pet) {
  const { data, error } = await supabase
    .from('pets')
    .insert({ owner_id: ownerId, ...pet })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updatePet(id, pet) {
  const { data, error } = await supabase.from('pets').update(pet).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

export async function deletePet(id) {
  const { error } = await supabase.from('pets').delete().eq('id', id);
  if (error) throw error;
}

export async function listAnimalCategories() {
  const { data, error } = await supabase.from('animal_categories').select('id, name').order('name');
  if (error) throw error;
  return data ?? [];
}

/* -------------------------------------------------------------- bookings -- */

/** Bookings where the user is owner or provider, with service + counterpart. */
export async function listBookings(userId) {
  const { data, error } = await supabase
    .from('bookings')
    .select(`
      id, owner_id, provider_id, service_id, start_time, end_time, status, agreed_price,
      services(service_type, price, duration_minutes),
      booking_pets(pet_id, pets(name, animal_type))
    `)
    .or(`owner_id.eq.${userId},provider_id.eq.${userId}`)
    .order('start_time', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function createBooking({ service_id, owner_id, provider_id, start_time, end_time, pet_ids, agreed_price }) {
  const { data: booking, error } = await supabase
    .from('bookings')
    .insert({ service_id, owner_id, provider_id, start_time, end_time, agreed_price, status: 'requested' })
    .select()
    .single();
  if (error) throw error;

  const rows = pet_ids.map((pet_id) => ({ booking_id: booking.id, pet_id }));
  const { error: linkError } = await supabase.from('booking_pets').insert(rows);
  if (linkError) throw linkError;

  return booking;
}

export async function updateBookingStatus(id, status) {
  const { data, error } = await supabase.from('bookings').update({ status }).eq('id', id).select().single();
  if (error) throw error;
  return data;
}

/* ------------------------------------------------------------ providers -- */

export async function listProviders({ animal_category_id, min_price, max_price } = {}) {
  let query = supabase
    .from('provider_profiles')
    .select(`
      user_id, bio, latitude, longitude, location_label, service_radius_km, reliability_score,
      profiles(first_name, last_name),
      services(id, service_type, price, duration_minutes, max_animals,
               service_animal_categories(category_id))
    `);

  if (min_price != null) query = query.gte('services.price', min_price);
  if (max_price != null) query = query.lte('services.price', max_price);

  const { data, error } = await query;
  if (error) throw error;

  let rows = data ?? [];
  if (animal_category_id) {
    const id = String(animal_category_id);
    rows = rows.filter((p) =>
      (p.services ?? []).some((s) =>
        (s.service_animal_categories ?? []).some((sac) => String(sac.category_id) === id)
      )
    );
  }
  return rows;
}

export async function getProvider(userId) {
  const { data, error } = await supabase
    .from('provider_profiles')
    .select(`
      user_id, bio, latitude, longitude, location_label, service_radius_km, reliability_score,
      profiles(first_name, last_name),
      services(id, service_type, description, price, duration_minutes, max_animals,
               service_animal_categories(category_id)),
      availability(id, start_time, end_time)
    `)
    .eq('user_id', userId)
    .single();
  if (error) throw error;
  return data;
}

export async function upsertProviderProfile(userId, profile) {
  const { data, error } = await supabase
    .from('provider_profiles')
    .upsert({ user_id: userId, ...profile }, { onConflict: 'user_id' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------- services/avail -- */

export async function listServices(providerId) {
  const { data, error } = await supabase
    .from('services')
    .select('id, service_type, description, price, duration_minutes, max_animals, service_animal_categories(category_id)')
    .eq('provider_id', providerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function createService(providerId, service, categoryIds = []) {
  const { data, error } = await supabase
    .from('services')
    .insert({ provider_id: providerId, ...service })
    .select()
    .single();
  if (error) throw error;

  if (categoryIds.length) {
    const { error: linkError } = await supabase
      .from('service_animal_categories')
      .insert(categoryIds.map((category_id) => ({ service_id: data.id, category_id })));
    if (linkError) throw linkError;
  }
  return data;
}

export async function updateService(id, service, categoryIds) {
  const { data, error } = await supabase.from('services').update(service).eq('id', id).select().single();
  if (error) throw error;

  if (Array.isArray(categoryIds)) {
    await supabase.from('service_animal_categories').delete().eq('service_id', id);
    if (categoryIds.length) {
      const { error: linkError } = await supabase
        .from('service_animal_categories')
        .insert(categoryIds.map((category_id) => ({ service_id: id, category_id })));
      if (linkError) throw linkError;
    }
  }
  return data;
}

export async function listAvailability(providerId) {
  const { data, error } = await supabase
    .from('availability')
    .select('id, start_time, end_time')
    .eq('provider_id', providerId)
    .order('start_time');
  if (error) throw error;
  return data ?? [];
}

export async function addAvailability(providerId, slot) {
  const { data, error } = await supabase
    .from('availability')
    .insert({ provider_id: providerId, ...slot })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function removeAvailability(id) {
  const { error } = await supabase.from('availability').delete().eq('id', id);
  if (error) throw error;
}

/* ------------------------------------------------------------ reviews/msg -- */

export async function listReviews(providerId) {
  const { data, error } = await supabase
    .from('reviews')
    .select('id, booking_id, reviewer_id, rating, comment, created_at, profiles(first_name, last_name), bookings!inner(provider_id)')
    .eq('bookings.provider_id', providerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function createReview({ bookingId, reviewerId, rating, comment }) {
  const { data, error } = await supabase
    .from('reviews')
    .insert({ booking_id: bookingId, reviewer_id: reviewerId, rating, comment })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function listMessages(bookingId) {
  const { data, error } = await supabase
    .from('messages')
    .select('id, booking_id, sender_id, recipient_id, content, created_at')
    .eq('booking_id', bookingId)
    .order('created_at');
  if (error) throw error;
  return data ?? [];
}

export async function sendMessage({ bookingId, senderId, recipientId, content }) {
  const { data, error } = await supabase
    .from('messages')
    .insert({ booking_id: bookingId, sender_id: senderId, recipient_id: recipientId, content })
    .select()
    .single();
  if (error) throw error;
  return data;
}
