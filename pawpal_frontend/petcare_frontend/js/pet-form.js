import { requireAuth } from './guard.js';
import { createPet, listAnimalCategories, listPets, updatePet } from './api.js';
import { validatePet } from './validate.js';

async function load() {
  const user = await requireAuth();
  if (!user) return;
  const categories = await listAnimalCategories();
  const select = document.querySelector('#category_id');
  select.innerHTML = '<option value="">Choose</option>' + categories.map((item) => `<option value="${item.id}">${item.name}</option>`).join('');
  const id = new URL(location.href).searchParams.get('id');
  if (id) {
    const pet = (await listPets(user.id)).find((item) => item.id === id);
    if (pet) {
      for (const field of ['name', 'animal_type', 'category_id', 'notes']) {
        if (document.querySelector(`[name="${field}"]`) && pet[field] != null) document.querySelector(`[name="${field}"]`).value = pet[field];
      }
    }
  }
  document.querySelector('#pet-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    const errors = validatePet(input);
    document.querySelectorAll('[data-error-for]').forEach((node) => { node.textContent = ''; });
    Object.entries(errors).forEach(([field, message]) => {
      event.currentTarget.elements[field]?.setAttribute('aria-invalid', 'true');
      const error = event.currentTarget.querySelector(`[data-error-for="${field}"]`);
      if (error) error.textContent = message;
    });
    if (Object.keys(errors).length) return;
    try {
      if (id) await updatePet(id, input);
      else await createPet(user.id, input);
      location.replace('/pages/my-pets.html');
    } catch (error) {
      document.querySelector('#form-error').textContent = error.message;
    }
  });
}
load();
