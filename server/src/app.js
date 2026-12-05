import express from 'express';
import cors from 'cors';
import { requireAuth } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { language } from './middleware/language.js';
import { createServices } from './services.js';
import { healthRoutes } from './modules/health/health.routes.js';
import { searchRoutes } from './modules/search/search.routes.js';
import { reliabilityRoutes } from './modules/reliability/reliability.routes.js';
import { bookingRoutes } from './modules/bookings/booking.routes.js';
import { meRoutes, providerCardRoutes } from './modules/profiles/profile.routes.js';
import { petRoutes } from './modules/pets/pet.routes.js';
import { availabilityRoutes, providerAvailabilityRoutes } from './modules/availability/availability.routes.js';
import { bookingReviewRoutes, providerReviewRoutes } from './modules/reviews/review.routes.js';
import { bookingMessageRoutes, inboxRoutes } from './modules/messages/message.routes.js';
import { listingRoutes } from './modules/listings/listing.routes.js';

// supabase and services are injected so tests can pass fakes.
export function createApp({ config, supabase, services = createServices(supabase) }) {
  const app = express();
  const auth = requireAuth(supabase);

  app.use(language());
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/health', healthRoutes());

  app.use('/me', meRoutes({ ...services, auth }));
  app.use('/pets', petRoutes({ ...services, auth }));
  app.use('/services', listingRoutes({ ...services, auth }));
  app.use('/availability', availabilityRoutes({ ...services, auth }));
  app.use('/providers', searchRoutes(services));
  app.use('/providers', reliabilityRoutes(services));
  app.use('/providers', providerAvailabilityRoutes(services));
  app.use('/providers', providerReviewRoutes(services));
  app.use('/providers', providerCardRoutes(services));
  // Before bookingRoutes: its POST /:id/:action would swallow /:id/review
  // and /:id/messages.
  app.use('/bookings', bookingReviewRoutes({ ...services, auth }));
  app.use('/bookings', bookingMessageRoutes({ ...services, auth }));
  app.use('/bookings', bookingRoutes({ ...services, auth }));
  app.use('/messages', inboxRoutes({ ...services, auth }));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
