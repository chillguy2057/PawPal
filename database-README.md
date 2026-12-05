# PawPal – Andmebaas (Supabase)

## Supabase projekt

- Projekti URL: `https://umvoijxuhqbzhapwrjim.supabase.co`
- Regioon: Europe
- Kust leida API võtmed: Supabase Dashboard → Project Settings → API Keys (Publishable key = ANON_KEY, Secret key = SERVICE_ROLE_KEY)
- Tiimiliikmed on lisatud organisatsiooni kaudu (Developer roll) — iga liige saab võtmed ja ühenduse andmed ise dashboardist, eraldi jagamist pole vaja

## Env muutujad, mis backend vajab

```
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=
```

Eraldi JWT secretit ei kasutata — backend kontrollib tokeneid `supabase.auth.getUser(token)` kutsega, mitte ise JWT-d verifitseerides.

## Supabase Auth seadistus

- Provider: Email/Password (enabled)
- Site URL: `http://localhost:5173`
- Redirect URLs: `http://localhost:5173`, `http://localhost:5173/**`
- Confirm email: **enabled** (kasutaja peab emaili kinnitama enne esimest sisselogimist)
- Backend port (3000) ei lähe Site URL/Redirect URLs sekka — need seaded puudutavad ainult brauseripõhiseid suunamisi (nt kinnituslingid), mitte API tokeni kontrolli

## Tabelite skeem

- **`auth.users`** – Supabase Auth haldab automaatselt
- **`profiles`** – `id` (FK auth.users), `first_name`, `last_name`, `role` (owner / caretaker / both), `created_at`
- **`pets`** – `id`, `owner_id`, `name`, `animal_type`, `category_id` (FK animal_categories), `notes`, `created_at`
- **`provider_profiles`** – `user_id` (FK profiles), `bio`, `latitude`, `longitude`, `location_label`, `service_radius_km`, `reliability_score` (nullable — NULL tähendab "uus provider, veel ebapiisav ajalugu", mitte 0), `created_at`, `updated_at`
- **`animal_categories`** – `id`, `name` (dog / cat / bird / small_mammal / reptile / other)
- **`services`** – `id`, `provider_id`, `service_type`, `description`, `price`, `duration_minutes`, `max_animals`, `is_active` (vaikimisi true; mitteaktiivne teenus on peidetud avalikust otsingust, aga jääb nähtavaks omale providerile ja juba broneerinud owneritele), `created_at`, `updated_at`
- **`service_animal_categories`** – `service_id`, `category_id` (many-to-many, millised kategooriad teenus aktsepteerib)
- **`availability`** – `id`, `provider_id`, `start_time`, `end_time`, `created_at`. Ühe provideri vabad ajad ei tohi omavahel kattuda (andmebaasi tasemel jõustatud, vt allpool).
- **`bookings`** – `id`, `owner_id`, `provider_id`, `service_id`, `start_time`, `end_time`, `status`, `agreed_price`, `created_at`, `updated_at`, ning lisaväljad broneeringu elukäigu jaoks: `cancelled_by` (FK profiles, kes tühistas), `cancel_reason`, `cancelled_at`, `responded_at` (millal provider esimest korda reageeris), `confirmed_at`, `started_at`, `completed_at`. Need täidab backend (vt "Broneeringu funktsioonid" allpool), neid ei saa klient otse määrata.
- **`booking_pets`** – `booking_id`, `pet_id` (many-to-many, milliseid loomi broneering katab)
- **`reviews`** – `id`, `booking_id` (unique), `reviewer_id`, `provider_id` (täidetakse automaatselt triggeriga broneeringult, kliendi käest ei küsita — võimaldab arvustusi avalikult providerile siduda, ilma et broneeringud ise avalikud oleks), `rating`, `comment`, `created_at`
- **`messages`** – `id`, `booking_id` (nullable), `sender_id`, `recipient_id`, `content`, `read_at`, `created_at`

## Asukoha käsitlus

Provider valib oma asukoha otsingu/kaardi kaudu (OpenStreetMap Nominatim), mitte tekstivälja täites — see annab otse täpsed koordinaadid (`latitude`/`longitude`) ja kuvamisnime (`location_label`, nt "Õismäe, Tallinn"), ükskõik millisel granulaarsusel (linn, linnaosa, küla). Ei kasutata staatilist asulate nimekirja ega eraldi geokodeerimise sammu.

Täpne asukoht on privaatne: avalikud funktsioonid (`search_providers`, `public_provider`) ei tagasta kunagi täpset `latitude`/`longitude` väärtust, vaid selle ~500m täpsusega ümardatud versiooni (`round(lat * 200) / 200`), et korduvate otsingutega ei saaks kellegi kodu täpselt tuvastada.

## Loomakategooriad

`animal_categories` on lai, mitte liigipõhine klassifikatsioon (nt "small_mammal" katab nii hamstri kui merisea). Pets saab ühe kategooria, services saavad mitu (many-to-many) — nii leiab niši-lemmikloom (nt hamster) sobiva hooldaja ilma, et iga hooldaja peaks konkreetset liiki ette nägema.

## Migratsioonid

Kõik migratsioonid asuvad `supabase/migrations/` kaustas, kuupäeva+järjekorra-prefiksiga failinimedes (`YYYYMMDDNNNN_kirjeldus.sql`, nt `20261201000100_create_profiles.sql`). Algsed tabelid (`20261201`/`20261202`) on käivitatud Supabase SQL Editori kaudu; backend hardening migratsioonid (`20261203`, vt allpool) samamoodi.

## Row Level Security (RLS)

RLS on sisse lülitatud kõigil tabelitel (vt `20261202000300_enable_rls_policies.sql` algse mudeli jaoks, ja `20261203000200_rls_hardening.sql` hilisema karmistamise jaoks — vt allpool, mis muutus).

- **`profiles`** – kõigile loetav, iga kasutaja saab kirjutada ainult enda rida
- **`animal_categories`** – kõigile loetav, kirjutamine ainult migratsioonide kaudu
- **`provider_profiles`** – kõigile loetav (ainult avalikud veerud: `bio`, `location_label`, `service_radius_km`, `reliability_score` — täpne `latitude`/`longitude` pole kliendile loetav), kirjutada saab ainult vastav provider ning ainult kui tema `profiles.role` on `caretaker`/`both`
- **`services`** – avalikult loetavad ainult `is_active = true` teenused (pluss oma teenused ja juba broneeritud teenused), kirjutada saab ainult vastav provider
- **`service_animal_categories`** – kõigile loetav, ainult selle teenuse provider saab muuta
- **`availability`** – kõigile loetav, otsene kirjutamine kliendilt ära võetud (vt allpool)
- **`pets`** – loetav omanikule ja providerile, kellel on selle loomaga broneering; kirjutada saab ainult omanik, aga mitte kustutada/kategooriat muuta, kui loomal on pooleliolev broneering (vt "Lemmiklooma kaitse" allpool)
- **`bookings`** – loetav ainult kahele osapoolele (owner, provider); otsene kirjutamine kliendilt täielikult ära võetud (vt allpool)
- **`booking_pets`** – loetav mõlemale osapoolele, otsene kirjutamine kliendilt ära võetud
- **`reviews`** – kõigile loetav (usaldusväärsuse läbipaistvuse jaoks), otsene insert kliendilt ära võetud (vt allpool)
- **`messages`** – loetav/saadetav ainult saatjale ja saajale; saaja tohib märkida sõnumi loetuks (`read_at`), muud otsest kirjutamist pole

## Backend hardening (20261203 migratsioonid)

Pärast algset skeemi/RLS-i lisas backendi arendaja täiendava turvakihi ("hardening") — piirangud ja funktsioonid, mis takistavad valesid/pahatahtlikke päringuid andmebaasi tasemel, mitte ainult rakenduse koodis. Peamine põhimõte: kõik, millel on äriloogika reegleid (broneeringud, nende staatused, hinnad, kattuvuse kontroll), kirjutatakse ainult backendi kaudu (`service_role` + `SECURITY DEFINER` funktsioonid); kliendid säilitavad otsese ligipääsu ainult sellele, mis on ohutu teha otse.

### Uued piirangud (`core_constraints`, osad lisatud `NOT VALID` — vt "Lõpetamata tööd" allpool)

- Hinnad/kestused/`max_animals` ei saa olla negatiivsed või null
- `service_type` peab olema teadaolevate väärtuste seast (`dog_walking` / `feeding_visit` / `pet_sitting` / `home_visit`)
- `latitude`/`longitude` peavad olema kehtivas vahemikus, `service_radius_km` ja `reliability_score` samuti
- Ühe provideri vabad ajad (`availability`) ei tohi omavahel kattuda — andmebaasi exclusion constraint, mitte ainult rakenduse kontroll
- Ühel provideril ei saa olla kahte kattuvat `confirmed`/`in_progress` broneeringut (topeltbroneeringu vältimine andmebaasi tasemel)
- Sama owner ei saa saata sama `service_id` + `start_time` kohta teist `pending`/`confirmed`/`in_progress` päringut

### Broneeringu funktsioonid (`booking_functions`)

- `create_booking(owner, service, start, pet_ids, message)` – loob broneeringu atomaarselt: kontrollib teenuse olemasolu/aktiivsust, et owner ei broneeri iseennast, et loomad kuuluvad owner'ile ja teenus aktsepteerib nende kategooriat, et aeg mahub provideri vabasse aega ega kattu olemasoleva kinnitatud broneeringuga; hind/lõppaeg tuletatakse teenuselt, mitte kliendilt
- `expire_stale_bookings()` – märgib "pending" broneeringud, mille algusaeg on möödas, staatusesse `expired`

### Otsingu ja avaliku profiili funktsioonid (`search_providers`, `public_provider`)

- `search_providers(...)` – asukoha (kaugus) + kategooria + hinna + reitingu-põhine järjestatud otsing ühe päringuga; asukohad on ümardatud (vt "Asukoha käsitlus"); `relevance = 0.35 kaugus + 0.35 reliability + 0.20 reiting (Bayesi silumisega, prior keskmine 4.0, kaal 5 arvustust) + 0.10 saadavus` — valem peab jääma kooskõlla `server/src/modules/reliability/reliability.score.js`-ga
- `public_provider(id)` – ühe provideri avalik kaart (bio, teenused, reiting, ümardatud asukoht), tagastab `NULL`, kui `provider_profiles` rida puudub

### Teenuste funktsioonid (`service_functions`)

- `create_service` / `update_service` – salvestavad teenuse ja selle loomakategooriad ühe tehinguna (ei saa pooleli jääda); `service_type` pole pärast loomist muudetav (olemasolevad broneeringud viitavad sellele)

### Vabade aegade funktsioonid (`availability_functions`)

- `create_availability` / `update_availability` / `delete_availability` – kontrollivad min/max kestust (30 min – 30 päeva), max 100 aktiivset slotti provideri kohta, ega muudatus jätaks pooleliolevat broneeringut "katmata" (`slot_has_bookings`)
- `provider_free_windows(provider, from, to)` – avalik, tagastab ainult vabad ajavahemikud (vabad ajad miinus kinnitatud broneeringud), mitte kunagi, kes on broneerinud

### Lemmiklooma kaitse (`pet_guards`)

Loom, millel on pooleliolev broneering (`pending`/`confirmed`/`in_progress`), ei saa kustutada ega kategooriat muuta — väldib "orvuks" jäänud broneeringuid ja vale loomakategooria broneeringu loomise järel.

### Arvustuste funktsioonid (`review_functions`)

- `create_review(reviewer, booking, rating, comment)` – ainult broneeringu owner, ainult kui status on `completed`, üks arvustus broneeringu kohta
- `provider_reviews(provider, limit, offset)` – avalik, lehekülgedeks jaotatud, arvustaja kuvatakse ainult eesnime + perekonnanime initsiaaliga ("Anna K."), mitte ID-ga

### Sõnumite funktsioonid (`message_functions`)

- `send_message(sender, booking, content)` – saatja ja saaja peavad olema broneeringu osapooled; vestlus sulgub 7 päeva pärast broneeringu lõppemist (`completed`/`cancelled`/`rejected`/`expired`); 20 sõnumi/minuti piirang ujutuse vältimiseks
- Lugemine ja `read_at` märkimine käib ikka otse RLS kaudu (võimaldab Supabase Realtime kasutamist uute sõnumite jälgimiseks)

### `provider_stats(provider)`

Tagastab usaldusväärsuse arvutuseks vajalikud toorandmed (lõpetatud/tühistatud/aegunud broneeringud, keskmine vastamisaeg, arvustuste summa) JSON objektina; skoori enda arvutab backend (`server/src/modules/reliability`), et valemit saaks muuta ilma migratsioonita.

## Lõpetamata tööd

Mitmed `core_constraints` piirangud lisati `NOT VALID` (kehtivad uutele/muudetud ridadele, aga ei skaneeri olemasolevaid ridu). Tuleb lisada migratsioon, mis need `ALTER TABLE ... VALIDATE CONSTRAINT ...` käsuga valideerib, kui on kinnitatud, et olemasolevad andmed vastavad neile.
