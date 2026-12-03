import { requireAuth } from './guard.js';
import { listPets } from './api.js';

async function load() {
  const user = await requireAuth();
  if (!user) return;
  try {
    const pets = await listPets(user.id);
    const host = document.querySelector('#pets');
    host.innerHTML = pets.map((pet) => `<article class="card"><h3>${pet.name}</h3><p class="sub">${pet.animal_type}</p><a href="/pages/pet-form.html?id=${pet.id}">Edit</a></article>`).join('');
    document.querySelector('#pets-empty').hidden = pets.length > 0;
  } catch (error) {
    document.querySelector('#pets-empty').textContent = error.message;
  }
}
load();
