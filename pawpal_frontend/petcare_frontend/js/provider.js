import { getProvider, listReviews } from './api.js';

async function load() {
  const id = new URL(location.href).searchParams.get('id');
  if (!id) return;
  try {
    const [provider, reviews] = await Promise.all([getProvider(id), listReviews(id)]);
    const profile = provider.profiles ?? {};
    const name = `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || 'PawPal provider';
    document.querySelector('#provider-profile').innerHTML = `
      <h1>${name}</h1><p class="sub">${provider.location_label ?? 'Location not set'}</p>
      <section class="card"><h2>Bio</h2><p>${provider.bio ?? 'No bio provided.'}</p></section>
      <h2>Services</h2>${(provider.services ?? []).map((service) => `<article class="card" style="margin-bottom:10px"><div class="section-heading"><strong>${service.service_type}</strong><a href="/pages/booking.html?service=${service.id}&provider=${id}"><button>Request booking</button></a></div><p class="sub">€${service.price} · ${service.duration_minutes} min · up to ${service.max_animals} animals</p></article>`).join('')}
      <h2>Availability</h2>${(provider.availability ?? []).map((slot) => `<span class="badge">${new Date(slot.start_time).toLocaleString()} — ${new Date(slot.end_time).toLocaleString()}</span>`).join('') || '<p class="sub">No availability listed.</p>'}
      <h2>Reviews</h2>${reviews.map((review) => {
        const reviewer = review.profiles ?? {};
        const reviewerName = `${reviewer.first_name ?? ''} ${reviewer.last_name ?? ''}`.trim() || 'PawPal member';
        return `<article class="card" style="margin-bottom:10px"><strong>${'★'.repeat(review.rating)}</strong><span class="sub"> · ${reviewerName}</span><p>${review.comment ?? ''}</p></article>`;
      }).join('') || '<p class="sub">No reviews yet.</p>'}`;
  } catch (error) {
    document.querySelector('#provider-profile').innerHTML = `<p class="sub">${error.message}</p>`;
  }
}
load();
