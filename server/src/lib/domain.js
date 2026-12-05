// Enumerations shared with the database CHECK constraints. If you change one
// here, change the matching constraint in supabase/migrations too.
export const SERVICE_TYPES = ['dog_walking', 'feeding_visit', 'pet_sitting', 'home_visit'];
export const ANIMAL_CATEGORIES = ['dog', 'cat', 'bird', 'small_mammal', 'reptile', 'other'];
export const BOOKING_STATUSES = [
  'pending', 'confirmed', 'in_progress', 'completed', 'rejected', 'cancelled', 'expired',
];
