import { requireAuth } from './guard.js';
import { listBookings, updateBookingStatus, createReview } from './api.js';

async function load() {
  const user = await requireAuth();
  if (!user) return;
  try {
    const bookings = await listBookings(user.id);
    document.querySelector('#bookings').innerHTML = bookings.map((booking) => {
      const role = booking.owner_id === user.id ? 'owner' : 'provider';
      let actions = '';
      if (role === 'provider' && booking.status === 'pending') {
        actions = `<button class="booking-action" data-action="confirmed" data-id="${booking.id}">Confirm</button> <button class="ghost booking-action" data-action="rejected" data-id="${booking.id}">Reject</button>`;
      }
      if (role === 'provider' && booking.status === 'confirmed') actions += ` <button class="booking-action" data-action="in_progress" data-id="${booking.id}">Mark in progress</button>`;
      if (role === 'provider' && booking.status === 'in_progress') actions += ` <button class="booking-action" data-action="completed" data-id="${booking.id}">Mark complete</button>`;
      if (role === 'owner' && ['pending', 'confirmed'].includes(booking.status)) actions += ` <button class="ghost booking-action" data-action="cancelled" data-id="${booking.id}">Cancel</button>`;
      if (role === 'owner' && booking.status === 'completed') actions += ` <a href="/pages/thread.html?id=${booking.id}"><button class="ghost">Review / Thread</button></a>`;
      return `<article class="card"><h3>${booking.services?.service_type || 'Booking'} · ${role}</h3><p class="sub">${new Date(booking.start_time).toLocaleString()} — ${new Date(booking.end_time).toLocaleString()}</p><span class="badge">${booking.status}</span><div style="margin-top:12px">${actions} <a href="/pages/thread.html?id=${booking.id}"><button class="ghost">Conversation</button></a></div></article>`;
    }).join('');
    document.querySelector('#bookings-empty').hidden = bookings.length > 0;
  } catch (error) {
    document.querySelector('#bookings-empty').textContent = error.message;
  }
  document.querySelector('#bookings').addEventListener('click', async (event) => {
    const button = event.target.closest('.booking-action');
    if (!button) return;
    await updateBookingStatus(button.dataset.id, button.dataset.action);
    await load();
  });
}
load();
