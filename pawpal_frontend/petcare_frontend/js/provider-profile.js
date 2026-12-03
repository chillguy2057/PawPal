import { requireAuth } from './guard.js';
import { getProvider, listReviews } from './api.js';

async function init() {
  const user = await requireAuth();
  if (!user) return;
  try {
    const [provider, reviews] = await Promise.all([getProvider(user.id), listReviews(user.id)]);
    document.querySelector('#provider-profile').innerHTML = `
      <section class="card"><h2>Bio</h2><p>${provider.bio || 'No bio provided.'}</p><p class="sub">${provider.location_label || 'No location'} · ${provider.service_radius_km || '—'} km radius</p><a href="/pages/become-provider.html"><button>Edit profile</button></a></section>
      <h2>Services</h2><a href="/pages/my-services.html"><button class="ghost">Manage services</button></a>
      <h2>Reviews</h2>${reviews.map((review) => `<article class="card" style="margin-bottom:10px"><strong>${review.rating}/5</strong><p>${review.comment || ''}</p></article>`).join('') || '<p class="sub">No reviews yet.</p>'}`;
  } catch (error) {
    document.querySelector('#provider-profile').innerHTML = `<p class="sub">${error.message}</p><a href="/pages/become-provider.html"><button>Create provider profile</button></a>`;
  }
}
init();
