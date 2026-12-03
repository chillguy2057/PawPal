import { AppError, fromDbError, notFound } from '../../lib/errors.js';

// Codes raised by create_review (migration 20261203001000).
const RPC_ERRORS = {
  booking_not_found: [404, 'Booking not found'],
  booking_not_completed: [409, 'Only a completed booking can be reviewed'],
  already_reviewed: [409, 'You have already reviewed this booking'],
  invalid_rating: [400, 'Rating must be between 1 and 5'],
  comment_too_long: [400, 'The comment is too long'],
};

// admin — service role: create_review acts for the caller taken from the token
// anon  — public list of a provider's reviews
// onProviderChanged — recompute the provider's reliability after a new review
export function createReviewService({ admin, anon, onProviderChanged = async () => {} }) {
  async function create(user, bookingId, { rating, comment }) {
    const { data, error } = await admin.rpc('create_review', {
      p_reviewer: user.id,
      p_booking: bookingId,
      p_rating: rating,
      p_comment: comment,
    });
    if (error) {
      const known = RPC_ERRORS[error.message];
      throw known ? new AppError(known[0], error.message, known[1]) : fromDbError(error);
    }
    await onProviderChanged(data.provider_id);
    return data;
  }

  async function listForProvider(providerId, { limit, offset }) {
    const { data, error } = await anon.rpc('provider_reviews', {
      p_provider: providerId,
      p_limit: limit,
      p_offset: offset,
    });
    if (error) throw fromDbError(error);
    if (!data) throw notFound('Provider not found');
    return data;
  }

  return { create, listForProvider };
}
