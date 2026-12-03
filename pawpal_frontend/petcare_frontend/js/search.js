import { listAnimalCategories, listProviders } from './api.js';

const results = document.querySelector('#provider-results');
const empty = document.querySelector('#provider-empty');
const count = document.querySelector('#result-count');
const search = document.querySelector('#provider-search');
const category = document.querySelector('#category-filter');
let providers = [];
let userLocation = null;

function toRadians(value) {
  return Number(value) * Math.PI / 180;
}

function distanceKm(provider) {
  if (!userLocation || provider.latitude == null || provider.longitude == null) return Infinity;
  const lat1 = toRadians(userLocation.latitude);
  const lat2 = toRadians(provider.latitude);
  const deltaLat = toRadians(Number(provider.latitude) - userLocation.latitude);
  const deltaLon = toRadians(Number(provider.longitude) - userLocation.longitude);
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char]);
}

function render() {
  const term = search.value.trim().toLowerCase();
  const categoryId = category.value;
  const minPrice = document.querySelector('#min-price')?.value;
  const maxPrice = document.querySelector('#max-price')?.value;
  let filtered = providers.filter((provider) => {
    const profile = provider.profiles ?? {};
    const name = `${profile.first_name ?? ''} ${profile.last_name ?? ''}`;
    const services = (provider.services ?? []).map((service) => service.service_type).join(' ');
    const matchesText = !term || `${name} ${provider.location_label ?? ''} ${services}`.toLowerCase().includes(term);
    const matchesCategory = !categoryId || (provider.services ?? []).some((service) =>
      (service.service_animal_categories ?? []).some((link) => String(link.category_id) === String(categoryId))
    );
    const lowest = (provider.services ?? []).reduce((min, service) => Math.min(min, Number(service.price ?? Infinity)), Infinity);
    const matchesMin = !minPrice || lowest >= Number(minPrice);
    const matchesMax = !maxPrice || lowest <= Number(maxPrice);
    return matchesText && matchesCategory && matchesMin && matchesMax;
  });
  const distanceLimit = Number(document.querySelector('#distance-filter')?.value);
  if (userLocation) filtered = filtered.filter((provider) => distanceKm(provider) <= distanceLimit);
  const sort = document.querySelector('#provider-sort')?.value;
  if (sort === 'price') filtered = [...filtered].sort((a, b) => {
    const prices = (provider) => (provider.services ?? []).reduce((min, service) => Math.min(min, Number(service.price ?? Infinity)), Infinity);
    return prices(a) - prices(b);
  });
  if (sort === 'distance') filtered = [...filtered].sort((a, b) => distanceKm(a) - distanceKm(b));
  if (sort === 'rating') filtered = [...filtered].sort((a, b) => Number(b.reliability_score || 0) - Number(a.reliability_score || 0));

  count.textContent = `${filtered.length} result${filtered.length === 1 ? '' : 's'}`;
  empty.hidden = filtered.length !== 0;
  results.innerHTML = filtered.map((provider) => {
    const profile = provider.profiles ?? {};
    const name = `${profile.first_name ?? 'PawPal'} ${profile.last_name ?? 'provider'}`.trim();
    const lowest = (provider.services ?? []).reduce((min, service) => Math.min(min, Number(service.price ?? Infinity)), Infinity);
    return `<article class="card provider-card" data-provider="${escapeHtml(provider.user_id)}">
      <h3>${escapeHtml(name)}</h3>
      <p>${escapeHtml(provider.location_label || 'Location not set')} · ${escapeHtml(provider.service_radius_km ?? '—')} km radius</p>
      <p><strong>${lowest === Infinity ? 'Price unavailable' : `From €${lowest}`}</strong></p>
    </article>`;
  }).join('');
  const map = document.querySelector('#provider-map');
  map.innerHTML = filtered.map((provider) => {
    const left = provider.longitude == null ? 50 : 10 + ((Number(provider.longitude) + 180) % 80);
    const top = provider.latitude == null ? 50 : 15 + ((Number(provider.latitude) + 90) % 70);
    return `<button class="map-pin" title="${escapeHtml(provider.location_label || 'Provider')}" style="left:${left}%;top:${top}%"></button>`;
  }).join('');
}

async function load() {
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition((position) => {
      userLocation = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      render();
    }, () => {});
  }
  try {
    const [categories, rows] = await Promise.all([listAnimalCategories(), listProviders()]);
    category.innerHTML = '<option value="">All categories</option>' + categories.map((item) =>
      `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`
    ).join('');
    providers = rows;
  } catch (error) {
    providers = [];
    count.textContent = 'Unavailable';
  }
  render();
}

search.addEventListener('input', render);
category.addEventListener('change', render);
document.querySelector('#min-price').addEventListener('input', render);
document.querySelector('#max-price').addEventListener('input', render);
document.querySelector('#distance-filter').addEventListener('change', render);
document.querySelector('#provider-sort').addEventListener('change', render);
document.querySelector('#provider-search-button').addEventListener('click', render);
document.querySelector('#list-view').addEventListener('click', () => {
  results.hidden = false;
  document.querySelector('#provider-map').hidden = true;
});
document.querySelector('#map-view').addEventListener('click', () => {
  results.hidden = true;
  document.querySelector('#provider-map').hidden = false;
});
results.addEventListener('click', (event) => {
  const card = event.target.closest('[data-provider]');
  if (card) location.href = `/pages/provider.html?id=${encodeURIComponent(card.dataset.provider)}`;
});

load();
