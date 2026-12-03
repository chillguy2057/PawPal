import { requireGuest } from './guard.js';
import { signIn } from './auth.js';
import { validateLogin } from './validate.js';
import { consumeDestination } from './guard.js';

requireGuest();
const form = document.querySelector('#login-form');
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = Object.fromEntries(new FormData(form));
  const errors = validateLogin(input);
  form.querySelectorAll('[data-error-for]').forEach((node) => { node.textContent = ''; });
  Object.entries(errors).forEach(([field, message]) => {
    const control = form.elements[field];
    if (control) control.setAttribute('aria-invalid', 'true');
    const error = form.querySelector(`[data-error-for="${field}"]`);
    if (error) error.textContent = message;
  });
  if (Object.keys(errors).length) return;
  try {
    await signIn(input.email, input.password);
    location.replace(consumeDestination());
  } catch (error) {
    document.querySelector('#auth-error').textContent = error.message;
  }
});
