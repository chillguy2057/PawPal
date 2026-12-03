import { requireAuth } from './guard.js';
import { createBooking, getProvider, listPets } from './api.js';
import { validateBooking } from './validate.js';

async function load() {
  const user = await requireAuth();
  if (!user) return;
  const params = new URL(location.href).searchParams;
  const providerId = params.get('provider');
  const requestedServiceId = params.get('service');
  const form = document.querySelector('#booking-form');

  try {
    const [provider, pets] = await Promise.all([
      providerId ? getProvider(providerId) : { services: [], availability: [] },
      listPets(user.id),
    ]);

    form.elements.service_id.innerHTML = '<option value="">Choose a service</option>' +
      (provider.services ?? []).map((service) => `<option value="${service.id}" ${service.id === requestedServiceId ? 'selected' : ''}>${service.service_type} — €${service.price}</option>`).join('');

    form.elements.slot_id.innerHTML = '<option value="">Choose a slot</option>' +
      (provider.availability ?? []).map((slot) => `<option value="${slot.id}" data-start="${slot.start_time}" data-end="${slot.end_time}">${new Date(slot.start_time).toLocaleString()} — ${new Date(slot.end_time).toLocaleString()}</option>`).join('');

    document.querySelector('#pet-options').innerHTML =
      '<legend>Select at least one <span class="req">required</span></legend>' +
      pets.map((pet) => `<label style="display:flex;align-items:center;gap:8px;margin:8px 0"><input type="checkbox" name="pet_ids" value="${pet.id}"> ${pet.name} <span class="badge">${pet.animal_type}</span></label>`).join('');
  } catch (error) {
    document.querySelector('#form-error').textContent = error.message;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const slot = form.elements.slot_id.selectedOptions[0];
    const input = {
      service_id: data.get('service_id'),
      start_time: data.get('start_time'),
      end_time: data.get('end_time'),
      pet_ids: data.getAll('pet_ids'),
    };
    const availability = slot?.dataset.start ? {
      start_time: slot.dataset.start,
      end_time: slot.dataset.end,
    } : null;
    const errors = validateBooking(input, { availability });

    form.querySelectorAll('[data-error-for]').forEach((node) => { node.textContent = ''; });
    Object.entries(errors).forEach(([field, message]) => {
      form.elements[field]?.setAttribute?.('aria-invalid', 'true');
      const error = form.querySelector(`[data-error-for="${field}"]`);
      if (error) error.textContent = message;
    });
    if (Object.keys(errors).length) return;
    if (!providerId) {
      document.querySelector('#form-error').textContent = 'A provider is required for this booking.';
      return;
    }
    try {
      const service = (await getProvider(providerId)).services.find((item) => item.id === input.service_id);
      await createBooking({
        service_id: input.service_id,
        owner_id: user.id,
        provider_id: providerId,
        start_time: input.start_time,
        end_time: input.end_time,
        pet_ids: input.pet_ids,
        agreed_price: service?.price ?? null,
      });
      location.replace('/pages/my-bookings.html');
    } catch (error) {
      document.querySelector('#form-error').textContent = error.message;
    }
  });
}
load();
