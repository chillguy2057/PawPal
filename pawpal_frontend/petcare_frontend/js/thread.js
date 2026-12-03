import { requireAuth } from './guard.js';
import { listBookings, listMessages, sendMessage, createReview } from './api.js';

async function init() {
  const user = await requireAuth();
  if (!user) return;
  const bookingId = new URL(location.href).searchParams.get('id');
  if (!bookingId) {
    document.querySelector('#message-error').textContent = 'No booking selected.';
    return;
  }
  const bookings = await listBookings(user.id);
  const booking = bookings.find((item) => item.id === bookingId);
  if (!booking) {
    document.querySelector('#message-error').textContent = 'You cannot access this booking.';
    return;
  }
  async function render() {
    const messages = await listMessages(bookingId);
    document.querySelector('#messages').innerHTML = messages.map((message) =>
      `<p><strong>${message.sender_id === user.id ? 'You' : 'Other participant'}</strong><br>${message.content}<br><small class="sub">${new Date(message.created_at).toLocaleString()}</small></p>`
    ).join('') || '<p class="sub">No messages yet.</p>';
  }
  await render();
  document.querySelector('#message-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const recipientId = booking.owner_id === user.id ? booking.provider_id : booking.owner_id;
    await sendMessage({ bookingId, senderId: user.id, recipientId, content: data.get('content') });
    event.currentTarget.reset();
    await render();
  });
  if (booking.owner_id === user.id && booking.status === 'completed') {
    document.querySelector('#messages').insertAdjacentHTML('afterend', `
      <form id="review-form" class="card" style="margin-top:12px">
        <h2>Leave a review</h2>
        <div class="field"><label>Rating</label><select name="rating" required><option value="">Choose</option>${[1,2,3,4,5].map((rating) => `<option value="${rating}">${rating}</option>`).join('')}</select></div>
        <div class="field"><label>Comment</label><textarea name="comment" rows="3"></textarea></div>
        <button type="submit">Submit review</button><p class="err" id="review-error"></p>
      </form>`);
    document.querySelector('#review-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      try {
        await createReview({ bookingId, reviewerId: user.id, rating: Number(data.get('rating')), comment: data.get('comment') });
        event.currentTarget.innerHTML = '<p class="sub">Review submitted.</p>';
      } catch (error) {
        document.querySelector('#review-error').textContent = error.message;
      }
    });
  }
}
init();
