import { requireAuth } from './guard.js';
import { listAnimalCategories, listServices, createService, updateService } from './api.js';

const dialog = document.querySelector('#service-dialog');
const form = document.querySelector('#service-form');
let user, editingId = null;

async function render() {
  const services = await listServices(user.id);
  document.querySelector('#services').innerHTML = services.map((service) => `
    <article class="card" style="margin-bottom:12px">
      <div class="section-heading"><h3>${service.service_type}</h3><button class="ghost edit-service" data-id="${service.id}">Edit</button></div>
      <p class="sub">${service.description || ''}</p>
      <strong>€${service.price}</strong> · ${service.duration_minutes} min · up to ${service.max_animals}
    </article>`).join('') || '<p class="sub">No services yet.</p>';
}

async function init() {
  user = await requireAuth();
  if (!user) return;
  const categories = await listAnimalCategories();
  document.querySelector('#category-options').innerHTML = '<legend>Accepted categories</legend>' +
    categories.map((category) => `<label style="display:flex;gap:8px;margin:7px 0"><input type="checkbox" name="category_ids" value="${category.id}"> ${category.name}</label>`).join('');
  await render();
  document.querySelector('#new-service').addEventListener('click', () => {
    editingId = null;
    form.reset();
    dialog.showModal();
  });
  document.querySelector('#cancel-service').addEventListener('click', () => dialog.close());
  document.querySelector('#services').addEventListener('click', async (event) => {
    const button = event.target.closest('.edit-service');
    if (!button) return;
    editingId = button.dataset.id;
    const service = (await listServices(user.id)).find((item) => item.id === editingId);
    if (!service) return;
    for (const field of ['service_type', 'description', 'price', 'duration_minutes', 'max_animals']) {
      form.elements[field].value = service[field] ?? '';
    }
    const accepted = new Set((service.service_animal_categories ?? []).map((link) => String(link.category_id)));
    form.querySelectorAll('[name="category_ids"]').forEach((input) => { input.checked = accepted.has(input.value); });
    dialog.showModal();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const service = {
      service_type: data.get('service_type'),
      description: data.get('description') || null,
      price: Number(data.get('price')),
      duration_minutes: Number(data.get('duration_minutes')),
      max_animals: Number(data.get('max_animals')),
    };
    const categoryIds = data.getAll('category_ids');
    if (!editingId) await createService(user.id, service, categoryIds);
    else await updateService(editingId, service, categoryIds);
    dialog.close();
    await render();
  });
}
init();
