import { signUp } from './auth.js';
import { validateRegistration } from './validate.js';
import { requireGuest } from './guard.js';

requireGuest();
const form = document.querySelector('#register-form');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = Object.fromEntries(new FormData(form));
  const errors = validateRegistration(input);
  form.querySelectorAll('[data-error-for]').forEach((node) => { node.textContent = ''; });
  Object.entries(errors).forEach(([field, message]) => {
    if (form.elements[field]) form.elements[field].setAttribute('aria-invalid', 'true');
    const error = form.querySelector(`[data-error-for="${field}"]`);
    if (error) error.textContent = message;
  });
  if (Object.keys(errors).length) return;
  try {
    const result = await signUp(input);
    const sessionCreated = Boolean(result?.session);
    if (sessionCreated) {
      location.replace('/');
      return;
    }
    form.innerHTML = `
      <div class="card">
        <h2>Check your email</h2>
        <p class="sub">Your account was created. Please check your email and confirm your email address before logging in.</p>
        <a href="/pages/login.html"><button type="button">Go to login</button></a>
      </div>`;
  } catch (error) {
    document.querySelector('#auth-error').textContent = error.message;
  }
});
