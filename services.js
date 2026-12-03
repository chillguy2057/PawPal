import { createBookingService } from './modules/bookings/booking.service.js';
import { createReliabilityService } from './modules/reliability/reliability.service.js';
import { createSearchService } from './modules/search/search.service.js';
import { createProfileService } from './modules/profiles/profile.service.js';
import { createPetService } from './modules/pets/pet.service.js';
import { createListingService } from './modules/listings/listing.service.js';
import { createAvailabilityService } from './modules/availability/availability.service.js';
import { createReviewService } from './modules/reviews/review.service.js';
import { createMessageService } from './modules/messages/message.service.js';
import { createCategoryDirectory } from './lib/categories.js';

// Wires the domain services together. Shared by the HTTP app and the
// background jobs, and replaceable with fakes in tests.
export function createServices(supabase) {
  const reliability = createReliabilityService({ admin: supabase.admin });
  const bookings = createBookingService({
    admin: supabase.admin,
    onProviderChanged: reliability.refreshSafe,
  });
  const search = createSearchService({ anon: supabase.anon });
  const profiles = createProfileService({ admin: supabase.admin, anon: supabase.anon });
  const categories = createCategoryDirectory({ anon: supabase.anon });
  const pets = createPetService({ categories });
  const listings = createListingService({ admin: supabase.admin, categories });
  const availability = createAvailabilityService({ admin: supabase.admin, anon: supabase.anon });
  const reviews = createReviewService({
    admin: supabase.admin,
    anon: supabase.anon,
    onProviderChanged: reliability.refreshSafe,
  });
  const messages = createMessageService({ admin: supabase.admin });
  return { reliability, bookings, search, profiles, pets, listings, availability, reviews, messages };
}
