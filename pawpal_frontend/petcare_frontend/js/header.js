import { getSession } from './supabase.js';

async function updateHeader() {
  let header = document.querySelector('header.pp');
  if (!header) {
    header = document.createElement('header');
    header.className = 'pp';
    header.innerHTML = '<div class="wrap"></div>';
    document.body.prepend(header);
  }
  let wrap = header.querySelector('.wrap');
  if (!wrap.querySelector('.logo')) {
    wrap.innerHTML = '<a class="logo" href="/">Paw<span>Pal</span></a><nav class="pp" id="main-nav" aria-label="Main navigation"></nav>';
  }
  const nav = document.querySelector('#main-nav');
  const session = await getSession();
  nav.innerHTML = `
    <a href="/" ${location.pathname === '/' ? 'aria-current="page"' : ''}>Search</a>
    ${session?.user ? `
      <a href="/pages/my-pets.html">My Pets</a>
      <a href="/pages/my-bookings.html">My Bookings</a>
      <a href="/pages/my-services.html">My Services</a>
      <a href="/pages/availability.html">Availability</a>
      <a href="/pages/provider-profile.html">Profile</a>
      <a href="#" id="logout-link">Log out</a>` :
      '<a href="/pages/login.html">Log in</a><a href="/pages/register.html">Register</a>'}
  `;
  document.querySelector('#logout-link')?.addEventListener('click', async (event) => {
    event.preventDefault();
    const { signOut } = await import('./auth.js');
    await signOut();
    location.href = '/';
  });
}

updateHeader();
