import { requireAuth } from './guard.js';
import { addAvailability, listAvailability, removeAvailability } from './api.js';

async function render(user) {
  const slots = await listAvailability(user.id);
  document.querySelector('#availability-list').innerHTML = slots.map((slot) => `
    <article class="card" style="margin-bottom:10px;display:flex;justify-content:space-between;align-items:center">
      <span>${new Date(slot.start_time).toLocaleString()} — ${new Date(slot.end_time).toLocaleString()}</span>
      <button class="ghost remove-slot" data-id="${slot.id}">Remove</button>
    </article>`).join('') || '<p class="sub">No availability slots.</p>';
}

async function init() {
  const user = await requireAuth();
  if (!user) return;
  await render(user);
  document.querySelector('#availability-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const start = data.get('start_time');
    const end = data.get('end_time');
    if (new Date(end) <= new Date(start)) {
      document.querySelector('#availability-error').textContent = 'End time must be after start time.';
      return;
    }
    await addAvailability(user.id, { start_time: new Date(start).toISOString(), end_time: new Date(end).toISOString() });
    event.currentTarget.reset();
    await render(user);
  });
  document.querySelector('#availability-list').addEventListener('click', async (event) => {
    const button = event.target.closest('.remove-slot');
    if (!button) return;
    await removeAvailability(button.dataset.id);
    await render(user);
  });
}
init();
