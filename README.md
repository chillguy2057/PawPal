# PawPal API

Node.js 22+, Express 5, Supabase. Plain JavaScript (ES modules).

```sh
cd server
npm install
cp .env.example .env    # keys: Supabase Dashboard → Project Settings → API Keys
npm run dev             # http://localhost:3000
npm test                # API tests + SQL tests on a real in-memory Postgres (PGlite)
```

## How it talks to the database

| Client | Used for |
|---|---|
| `req.db` | the logged-in user's own client: RLS applies, used for reads |
| `supabase.anon` | public reads (search) |
| `supabase.admin` | service role: writes with business rules (bookings), reliability |

Bookings are never written by clients directly (RLS forbids it). All rules
(who may do what, prices, availability, double booking) live in
`modules/bookings` and the `create_booking` SQL function.

## Errors

Every error has the same shape. `code` is stable; branch on it in the UI.

```json
{ "error": { "code": "provider_busy", "message": "Teenusepakkujal on sel ajal juba broneering" } }
```

`message` is **in Estonian by default** and can be shown to the user as is.
Send `Accept-Language: en` to get English instead; the response carries
`Content-Language: et|en`. Validation `details[].message` follows the same
rule. New messages are written in English in the code and translated in
`src/lib/i18n.js`; a test fails if one has no Estonian translation.

| Status | Meaning |
|---|---|
| 400 | `validation_error` (with `details`), `bad_request`, booking rule codes |
| 401 | missing or expired token |
| 403 | logged in, but not allowed (`caretaker_role_required`, ...) |
| 404 | not found, or not visible to you |
| 429 | too many requests (`too_many_messages`) |
| 409 | conflict: wrong state, overlap, duplicate, concurrent change (`provider_profile_exists`, `open_bookings`, `pet_in_open_booking`, `service_has_bookings`, ...) |

## Endpoints

Authenticated routes need `Authorization: Bearer <supabase access_token>`.

### Account (`/me`, authenticated)

| Method | Path | Notes |
|---|---|---|
| GET | `/me` | account plus `provider_profile` (or `null`). The provider sees their own exact position here, nobody else does |
| PATCH | `/me` | any of `first_name`, `last_name`, `role` (`owner`, `caretaker`, `both`). Switching to `owner` is refused (`provider_profile_exists`) until the provider profile is deleted |
| PUT | `/me/provider-profile` | create (201) or replace (200): `{ latitude, longitude, location_label?, bio?, service_radius_km? }`. Omitted optional fields become `null`. Only `caretaker` / `both` (`caretaker_role_required`). Choose the position on a map or via OpenStreetMap Nominatim, not free text |
| DELETE | `/me/provider-profile` | 204. Hides the provider from search and deactivates their services. Refused while they have pending, confirmed or in-progress bookings (`open_bookings`) |

`reliability_score` cannot be set by the client; it is computed by the backend.

### Provider card (public)

`GET /providers/:id` returns the public card: first name and last initial, bio,
`location_label`, rounded position (`approx_lat`, `approx_lng`), service radius,
reliability score, `rating_avg` and `review_count`, and the provider's active
services with the animal categories they accept. 404 if the user has no provider
profile. The list of individual reviews comes with the reviews endpoints.

### Pets (authenticated)

| Method | Path | Notes |
|---|---|---|
| POST | `/pets` | `{ name, category, animal_type?, notes? }` → 201. `category` is one of `dog`, `cat`, `bird`, `small_mammal`, `reptile`, `other`; `animal_type` is free text ("Labrador") and defaults to the category; `notes` are care instructions for the caretaker |
| GET | `/pets` | the caller's own pets, sorted by name: `{ items }` |
| GET | `/pets/:id` | the owner, or a caretaker who has a booking for this pet (so they can read the notes) |
| PATCH | `/pets/:id` | any of `name`, `category`, `animal_type`, `notes`; `notes: null` or `""` clears them |
| DELETE | `/pets/:id` | 204 |

A pet in a pending, confirmed or in-progress booking cannot be deleted and its
category cannot be changed (409 `pet_in_open_booking`). This is enforced by a
database trigger, so it also holds for direct Supabase calls. Deleting a pet
removes it from finished bookings.

### Services (authenticated, provider)

A service is something a provider offers: a type, price, duration and the
animal categories it accepts.

| Method | Path | Notes |
|---|---|---|
| POST | `/services` | `{ service_type, price, duration_minutes, animal_categories, description?, max_animals? }` → 201. Needs a `caretaker`/`both` role (`caretaker_role_required`) and a provider profile (`provider_profile_required`); at most 20 services (`too_many_services`) |
| GET | `/services` | the caller's own services, including inactive ones |
| GET | `/services/:id` | any active service, or your own / one you booked |
| PATCH | `/services/:id` | any of `description`, `price`, `duration_minutes`, `max_animals`, `is_active`, `animal_categories` (replaces the whole set) |
| DELETE | `/services/:id` | 204. Refused once the service has bookings (`service_has_bookings`): deactivate it with `is_active: false` instead |

Limits: `price` 0–10000 with at most 2 decimals, `duration_minutes` 5–20160,
`max_animals` 1–20 (default 1). `animal_categories` needs at least one entry,
otherwise the service could never be booked.

`service_type` (`dog_walking`, `feeding_visit`, `pet_sitting`, `home_visit`)
cannot be changed after creation, because existing bookings refer to it:
create a new service instead. Changing price, duration or categories does not
affect existing bookings, which keep the price and times they were made with.
A service and its categories are saved in one database call, so a failure
never leaves a half-saved service.

### Availability (authenticated, provider)

Slots in which a provider can take bookings. A booking must fit completely
inside one slot (`outside_availability` otherwise). Times are ISO 8601 with an
offset (`2026-12-05T09:00:00+02:00` or `...Z`) and come back in UTC. Clients
cannot write the table directly; all changes go through these endpoints.

| Method | Path | Notes |
|---|---|---|
| POST | `/availability` | `{ start_time, end_time }` → 201. Needs a `caretaker`/`both` role and a provider profile |
| GET | `/availability?from&to` | your own slots touching the window (default: now to +30 days, at most 90 days) |
| PATCH | `/availability/:id` | `start_time` and/or `end_time`; the omitted one keeps its value |
| DELETE | `/availability/:id` | 204 |

Rules: start in the future, 30 minutes to 30 days long, at most one year
ahead, at most 100 upcoming slots, and slots of one provider may not overlap
(`slot_overlaps`; touching is fine). A slot that has started keeps its start
and one that has ended cannot change (`slot_in_past`). A slot cannot be
deleted or shrunk away from a pending, confirmed or running booking inside it
(`slot_has_bookings`): reject or cancel the booking first.

Public: `GET /providers/:id/availability?from&to` returns the provider's
**free windows** (`{ provider_id, from, to, items: [{ start_time, end_time }] }`):
the slots minus confirmed and running bookings, clipped to the window and to
the future, with touching slots merged. Pending requests do not block time,
and nothing is revealed about who booked.

### Reviews

| Method | Path | Notes |
|---|---|---|
| POST | `/bookings/:id/review` | authenticated. `{ rating (1–5, integer), comment? (max 1000) }` → 201 |
| GET | `/providers/:id/reviews?limit&offset` | public. `limit` 1–50 (default 10), newest first |

Only the owner of a **completed** booking can review it, once, and a review
cannot be edited or deleted. A booking that does not exist and one that
belongs to someone else both answer 404 `booking_not_found`; other errors:
`booking_not_completed` (409), `already_reviewed` (409). The provider and
the reviewer come from the booking and the token, never from the body.
Clients cannot insert reviews directly any more. After a new review the
provider's reliability score is recomputed.

The public list is
`{ provider_id, total, rating_avg, distribution: { "1": n, ..., "5": n }, limit, offset, items }`
where each item is `{ id, rating, comment, created_at, reviewer, service_type }`.
`reviewer` is the first name plus the initial of the last name (`"Anna K."`);
reviewer ids are never exposed. Unknown provider: 404.

### Messages (authenticated)

A chat inside one booking, between its owner and its provider. The optional
`message` of a booking request becomes the first message.

| Method | Path | Notes |
|---|---|---|
| GET | `/bookings/:id/messages?limit&before` | newest first, `limit` 1–100 (default 50). Response `{ items, has_more, next_before }`: pass `next_before` as `before` to load older messages |
| POST | `/bookings/:id/messages` | `{ content }` (1–2000 chars) → 201. The recipient is always the other party |
| POST | `/bookings/:id/messages/read` | marks every unread message sent to you in this booking as read → `{ marked }` |
| GET | `/messages/unread` | `{ total, bookings: [{ booking_id, unread }] }`, for badges |

Only the two parties see a chat; anyone else gets 404 `booking_not_found`.
Chats of active bookings (pending, confirmed, in progress) are always open;
after a booking ends (completed, cancelled, rejected, expired) it stays open
for 7 days, then sending answers 409 `chat_closed` (reading still works).
At most 20 messages per minute per sender in one booking (429
`too_many_messages`). Messages cannot be edited or deleted.

Clients cannot insert messages directly; they can read their own and set
`read_at` on messages sent to them. Live updates: the frontend can subscribe
to `INSERT` on `messages` filtered by `booking_id` with Supabase Realtime;
row level security limits it to the two parties.

### Search (public)

`GET /providers?lat=59.437&lng=24.753`

| Param | Default | Notes |
|---|---|---|
| `lat`, `lng` | required | searcher's position |
| `radius_km` | 10 | max 100 |
| `category` | | `dog`, `cat`, `bird`, `small_mammal`, `reptile`, `other` |
| `service_type` | | `dog_walking`, `feeding_visit`, `pet_sitting`, `home_visit` |
| `min_price`, `max_price` | | |
| `min_rating` | | 1–5, average rating |
| `available_from`, `available_to` | | ISO datetimes, both or neither |
| `sort` | `relevance` | `distance`, `rating`, `reliability`, `price` |
| `limit`, `offset` | 20, 0 | limit max 50 |

Returns `{ total, limit, offset, items: [...] }`. Positions are rounded to
about 500 m (`approx_lat`, `approx_lng`); exact addresses are never returned.

### Reliability (public)

`GET /providers/:id/reliability` returns `{ provider_id, score, label, components, summary }`.
`score` is `null` and `label` is `new` until a provider has 3 finished
bookings. Formula: `src/modules/reliability/reliability.score.js`.

### Bookings

| Method | Path | Who |
|---|---|---|
| POST | `/bookings` | owner: `{ service_id, start_time, pet_ids, message? }` |
| GET | `/bookings?role=owner\|provider&status=pending,confirmed&limit&offset` | either party |
| GET | `/bookings/:id` | either party |
| POST | `/bookings/:id/confirm` | provider |
| POST | `/bookings/:id/reject` | provider, body `{ reason? }` |
| POST | `/bookings/:id/start` | provider, from 30 min before start |
| POST | `/bookings/:id/complete` | provider, after start |
| POST | `/bookings/:id/cancel` | either, body `{ reason? }` |

```
pending ─confirm→ confirmed ─start→ in_progress ─complete→ completed
   │                  └────────────complete───────────────↗
   ├─reject→ rejected
   ├─cancel→ cancelled ←cancel─ confirmed
   └─(start time passes)→ expired          (background job, every 5 min)
```

Booking creation errors (`error.code`): `service_unavailable`, `own_service`,
`start_in_past`, `no_pets`, `too_many_pets`, `pet_not_found`,
`animal_not_accepted`, `outside_availability`, `provider_busy`,
`duplicate_request`.

A booking must fit inside one of the provider's availability slots, so
providers need to add availability before they can be booked.
