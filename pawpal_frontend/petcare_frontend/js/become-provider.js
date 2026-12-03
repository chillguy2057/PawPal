import { requireAuth } from './guard.js';
import { upsertProviderProfile } from './api.js';

async function init() {
  const user = await requireAuth();
  if (!user) return;
  const form = document.querySelector('#provider-form');
  async function searchLocation() {
    const query = document.querySelector('#location-search').value.trim();
    if (!query) return;
    const response = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5`);
    const places = await response.json();
    document.querySelector('#location-results').innerHTML = places.map((place, index) =>
      `<button type="button" class="location-result ghost" data-index="${index}" style="display:block;width:100%;text-align:left;margin:6px 0">${place.display_name}</button>`
    ).join('');
    document.querySelectorAll('.location-result').forEach((button) => button.addEventListener('click', () => {
      const place = places[Number(button.dataset.index)];
      form.elements.latitude.value = place.lat;
      form.elements.longitude.value = place.lon;
      form.elements.location_label.value = place.display_name;
      document.querySelector('#location-results').innerHTML = '';
    }));
  }
  document.querySelector('#location-search-button').addEventListener('click', searchLocation);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.elements.latitude.value) {
      document.querySelector('#provider-error').textContent = 'Choose a location from the search results.';
      return;
    }
    await upsertProviderProfile(user.id, {
      bio: form.elements.bio.value,
      service_radius_km: Number(form.elements.service_radius_km.value),
      latitude: Number(form.elements.latitude.value),
      longitude: Number(form.elements.longitude.value),
      location_label: form.elements.location_label.value,
    });
    location.replace('/pages/provider-profile.html');
  });
}
init();
