# PawPal – Manual RLS Verification (live project)

Tested against the actual deployed Supabase project (`umvoijxuhqbzhapwrjim`) via Postman, using real Auth tokens from two signed-up accounts (`token1` = owner, `token2` = caretaker). This complements the local PGlite test suite (`server/tests/sql/*`), which simulates Supabase but cannot catch issues in the project's actual live privilege configuration.

## Test 1 — Clients cannot write directly to `bookings`

**Request:** `POST /rest/v1/bookings` as an authenticated owner, with a hand-crafted booking payload.

**Result:** `403 Forbidden`

```json
{ "code": "42501", "message": "permission denied for table bookings" }
```

**Verdict:** ✅ Pass. Direct writes are blocked; bookings can only be created through the `create_booking()` backend function, as intended by the hardening migrations.

## Test 2 — A provider's exact coordinates are not readable by other users

**Request:** `GET /rest/v1/provider_profiles?user_id=eq.<provider>` as a different authenticated user.

**Result (without an explicit `select=`):** `403 Forbidden`, `permission denied for table provider_profiles`.

**Result (with `select=user_id,bio,location_label,service_radius_km,reliability_score`):** `200 OK`, returning exactly those columns — **no `latitude`/`longitude`**.

**Verdict:** ✅ Pass, with a noted caveat: PostgREST's default `select *` behavior means any client that does not explicitly list columns gets a blanket permission error rather than a partial result, because `latitude`/`longitude` have no grant at all. This is correct from a security standpoint, but the frontend/backend must always request `provider_profiles` with an explicit column list.

## Test 3 — A user cannot read another user's private data

**Request:** `GET /rest/v1/pets?owner_id=eq.<another_user>` as a different authenticated user.

**First attempt result:** `403 Forbidden`, `permission denied for table pets` — **not** the expected "RLS returns an empty array" behavior.

**Investigation:** Querying `information_schema.table_privileges` showed that almost every table (`pets`, `profiles`, `animal_categories`, `availability`, `bookings`, `booking_pets`, `reviews`, `messages`, `services`, `service_animal_categories`) had **no `SELECT`/`INSERT`/`UPDATE`/`DELETE` grant at all** for `anon`/`authenticated` — only the Postgres defaults (`REFERENCES`, `TRIGGER`, `TRUNCATE`). The original RLS migration (`20261202000300_enable_rls_policies.sql`) created policies but never granted the underlying table-level privileges, which this project needs explicitly since "grant API access to new tables automatically" was turned off at project creation. A policy alone does not grant access — Postgres checks table-level privileges first, before RLS is evaluated at all.

**Fix:** `20261205000300_grant_base_table_privileges.sql` adds the missing grants (see that file for the exact privilege matrix per table), matching the write-restrictions already established by the hardening migrations (e.g. `bookings`/`booking_pets`/`availability` only get `SELECT`, since writes are function-only).

**Result after the fix:** `200 OK`, `[]` — the other user's pets are correctly hidden by RLS.

**Verdict:** ✅ Pass (after fix in `20261205000300_grant_base_table_privileges.sql`, see issue #108).

## Summary

| Scenario | Result |
|---|---|
| Direct write to `bookings`/`booking_pets` | Blocked (403) |
| Another provider's exact coordinates | Hidden (requires explicit column selection) |
| Another user's pets | Hidden (after fixing missing base grants) |

A real, project-wide bug (missing base table grants) was found and fixed as a direct result of this manual verification — something the local PGlite test suite did not catch, since its stub environment grants blanket privileges by default. This confirms the value of testing against the live project in addition to the local test suite.
