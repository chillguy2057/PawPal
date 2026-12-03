import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(root, 'index.html'),
        login: resolve(root, 'pages/login.html'),
        register: resolve(root, 'pages/register.html'),
        pets: resolve(root, 'pages/my-pets.html'),
        petForm: resolve(root, 'pages/pet-form.html'),
        bookings: resolve(root, 'pages/my-bookings.html'),
        booking: resolve(root, 'pages/booking.html'),
        provider: resolve(root, 'pages/provider.html'),
        myServices: resolve(root, 'pages/my-services.html'),
        availability: resolve(root, 'pages/availability.html'),
        becomeProvider: resolve(root, 'pages/become-provider.html'),
        providerProfile: resolve(root, 'pages/provider-profile.html'),
        thread: resolve(root, 'pages/thread.html'),
        wireframes: resolve(root, 'wireframes.html'),
      },
    },
  },
});
