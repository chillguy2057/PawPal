/**
 * PawPal — form validation.
 * Pure functions, no DOM, no network. Every rule the tests cover lives here so
 * the forms only render the errors this module returns.
 *
 * Field names and constraints come from the Supabase schema in the project's
 * database README:
 *   pets     – name, animal_type, category_id (FK), notes NULLABLE
 *   bookings – service_id, start_time, end_time
 *   booking_pets – booking_id / pet_id, many-to-many (>= 1 pet per booking)
 *   availability – provider_id, start_time, end_time (the slot a booking sits in)
 */

export const ANIMAL_TYPES = ['dog', 'cat', 'bird', 'small_mammal', 'reptile', 'other'];

/** Errors are returned as { field: message }. An empty object means valid. */

function blank(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

function toDate(v) {
  if (blank(v)) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/* ------------------------------------------------------------------ pets -- */

export function validatePet(input = {}) {
  const errors = {};

  if (blank(input.name)) {
    errors.name = 'Pet name is required.';
  } else if (String(input.name).trim().length > 60) {
    errors.name = 'Pet name must be 60 characters or fewer.';
  }

  if (blank(input.animal_type)) {
    errors.animal_type = 'Animal type is required.';
  } else if (!ANIMAL_TYPES.includes(input.animal_type)) {
    errors.animal_type = 'Choose a valid animal type.';
  }

  if (blank(input.category_id)) {
    errors.category_id = 'Category is required.';
  }

  // notes is NULLABLE in the schema — never an error.

  return errors;
}

/* --------------------------------------------------------------- booking -- */

export function validateBooking(input = {}, options = {}) {
  const { now = new Date(), availability = null } = options;
  const errors = {};

  if (blank(input.service_id)) {
    errors.service_id = 'Choose a service.';
  }

  const pets = Array.isArray(input.pet_ids) ? input.pet_ids.filter((p) => !blank(p)) : [];
  if (pets.length === 0) {
    errors.pet_ids = 'Select at least one pet.';
  }

  const start = toDate(input.start_time);
  const end = toDate(input.end_time);

  if (!start) {
    errors.start_time = 'Start time is required.';
  }
  if (!end) {
    errors.end_time = 'End time is required.';
  }

  // Range rules only make sense once both ends parse.
  if (start && end) {
    if (end.getTime() === start.getTime()) {
      errors.end_time = 'End time must be after the start time.';
    } else if (end.getTime() < start.getTime()) {
      errors.end_time = 'End time must be after the start time.';
    }

    if (start.getTime() <= now.getTime()) {
      errors.start_time = 'Start time must be in the future.';
    }

    if (availability) {
      const avStart = toDate(availability.start_time);
      const avEnd = toDate(availability.end_time);
      if (avStart && avEnd && (
        start.getTime() < avStart.getTime()
        || start.getTime() > avEnd.getTime()
        || end.getTime() < avStart.getTime()
        || end.getTime() > avEnd.getTime()
      )) {
        errors.start_time = 'Pick a time inside the provider\u2019s availability.';
      }
    }
  }

  return errors;
}

/* ------------------------------------------------------------------ auth -- */

export function validateRegistration(input = {}) {
  const errors = {};

  if (blank(input.email)) {
    errors.email = 'Email is required.';
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(input.email).trim())) {
    errors.email = 'Enter a valid email address.';
  }

  if (blank(input.password)) {
    errors.password = 'Password is required.';
  } else if (String(input.password).length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  }

  if (blank(input.first_name)) errors.first_name = 'First name is required.';
  if (blank(input.last_name)) errors.last_name = 'Last name is required.';

  if (blank(input.role)) {
    errors.role = 'Choose a role.';
  } else if (!['owner', 'caretaker', 'both'].includes(input.role)) {
    errors.role = 'Choose a valid role.';
  }

  return errors;
}

export function validateLogin(input = {}) {
  const errors = {};
  if (blank(input.email)) errors.email = 'Email is required.';
  if (blank(input.password)) errors.password = 'Password is required.';
  return errors;
}

export function isValid(errors) {
  return Object.keys(errors).length === 0;
}
