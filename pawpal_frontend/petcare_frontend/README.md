# PawPal front end

Vanilla multi-page PawPal front end. Sign-in uses Supabase Auth; all data
goes through the PawPal API (`server/` in this repository), see `js/api.js`.

## Run locally

1. Install Node.js (LTS).
2. Start the API: in `server/`, copy `.env.example` to `.env`, fill in the
   keys, then `npm install` and `npm run dev` (port 3000).
3. In this folder, run `npm install`.
4. Copy `env.example.js` to `env.js` and add the Supabase anon key. `API_URL`
   defaults to `http://localhost:3000`.
5. Run `npm run dev` and open the local URL Vite prints (5173, which the API
   allows through `CORS_ORIGIN`).

## Tests

`npm test`

The frontend includes login, registration, protected redirects, pet validation,
booking validation, provider search, provider profiles, booking management,
availability, services, conversations, reviews, and provider setup pages.
