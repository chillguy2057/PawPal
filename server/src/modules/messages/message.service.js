import { AppError, fromDbError, notFound, unwrap } from '../../lib/errors.js';

const COLUMNS = 'id, booking_id, sender_id, recipient_id, content, created_at, read_at';
const UNREAD_SCAN_LIMIT = 1000;

// Codes raised by send_message (migration 20261203001100).
const RPC_ERRORS = {
  booking_not_found: [404, 'Booking not found'],
  chat_closed: [409, 'This conversation is closed: the booking ended more than 7 days ago'],
  empty_message: [400, 'The message is empty'],
  message_too_long: [400, 'The message is too long'],
  too_many_messages: [429, 'Too many messages, please slow down'],
};

// Chat inside a booking.
//   admin — service role, only for send_message (the sender comes from the token)
//   db    — the caller's RLS client: reading and marking as read, so the
//           database itself guarantees only the two parties see anything
export function createMessageService({ admin }) {
  // Bookings are only visible to their two parties (RLS), so this is also the
  // access check: anyone else gets the same 404 as for a missing booking.
  async function assertParty(db, bookingId) {
    const booking = unwrap(await db.from('bookings').select('id').eq('id', bookingId).maybeSingle());
    if (!booking) throw notFound('Booking not found');
  }

  async function list(db, bookingId, { limit, before }) {
    await assertParty(db, bookingId);
    let query = db
      .from('messages')
      .select(COLUMNS)
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: false })
      .limit(limit + 1);
    if (before) query = query.lt('created_at', before);
    const rows = unwrap(await query);
    const items = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    return { items, has_more: hasMore, next_before: hasMore ? items[items.length - 1].created_at : null };
  }

  async function send(user, bookingId, { content }) {
    const { data, error } = await admin.rpc('send_message', {
      p_sender: user.id,
      p_booking: bookingId,
      p_content: content,
    });
    if (error) {
      const known = RPC_ERRORS[error.message];
      throw known ? new AppError(known[0], error.message, known[1]) : fromDbError(error);
    }
    return data;
  }

  // Marks every message sent to the caller in this booking as read.
  async function markRead(db, user, bookingId) {
    await assertParty(db, bookingId);
    const rows = unwrap(
      await db
        .from('messages')
        .update({ read_at: new Date().toISOString() })
        .eq('booking_id', bookingId)
        .eq('recipient_id', user.id)
        .is('read_at', null)
        .select('id'),
    );
    return { marked: rows.length };
  }

  // Unread messages for the caller, per booking (for badges).
  async function unread(db, user) {
    const rows = unwrap(
      await db
        .from('messages')
        .select('booking_id')
        .eq('recipient_id', user.id)
        .is('read_at', null)
        .limit(UNREAD_SCAN_LIMIT),
    );
    const counts = new Map();
    for (const { booking_id: id } of rows) counts.set(id, (counts.get(id) ?? 0) + 1);
    return {
      total: rows.length,
      bookings: [...counts].map(([booking_id, count]) => ({ booking_id, unread: count })),
    };
  }

  return { list, send, markRead, unread };
}
