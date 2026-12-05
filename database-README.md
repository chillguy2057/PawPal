PawPal – Andmebaas (Supabase)
Supabase projekt
Projekti URL: https://umvoijxuhqbzhapwrjim.supabase.co
Regioon: Europe
Kust leida API võtmed: Supabase Dashboard → Project Settings → API Keys (Publishable key = ANON_KEY, Secret key = SERVICE_ROLE_KEY)
Tiimiliikmed on lisatud organisatsiooni kaudu (Developer roll) — iga liige saab võtmed ja ühenduse andmed ise dashboardist, eraldi jagamist pole vaja
Env muutujad, mis backend vajab
SUPABASE_URL=
SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=
Eraldi JWT secretit ei kasutata — backend kontrollib tokeneid supabase.auth.getUser(token) kutsega, mitte ise JWT-d verifitseerides.

Supabase Auth seadistus
Provider: Email/Password (enabled)
Site URL: http://localhost:5173
Redirect URLs: http://localhost:5173, http://localhost:5173/\*\*
Confirm email: enabled (kasutaja peab emaili kinnitama enne esimest sisselogimist)
Backend port (3000) ei lähe Site URL/Redirect URLs sekka — need seaded puudutavad ainult brauseripõhiseid suunamisi (nt kinnituslingid), mitte API tokeni kontrolli
Tabelite skeem
auth.users – Supabase Auth haldab automaatselt
profiles – id (FK auth.users), first_name, last_name, role (owner / caretaker / both), created_at
pets – id, owner_id, name, animal_type, category_id (FK animal_categories), notes, created_at
provider_profiles – user_id (FK profiles), bio, latitude, longitude, location_label, service_radius_km, reliability_score, created_at
animal_categories – id, name (dog / cat / bird / small_mammal / reptile / other)
services – id, provider_id, service_type, description, price, duration_minutes, max_animals, created_at
service_animal_categories – service_id, category_id (many-to-many, millised kategooriad teenus aktsepteerib)
availability – id, provider_id, start_time, end_time, created_at
bookings – id, owner_id, provider_id, service_id, start_time, end_time, status, agreed_price, created_at
booking_pets – booking_id, pet_id (many-to-many, milliseid loomi broneering katab)
reviews – id, booking_id (unique), reviewer_id, rating, comment, created_at
messages – id, booking_id (nullable), sender_id, recipient_id, content, created_at
Asukoha käsitlus
Provider valib oma asukoha otsingu/kaardi kaudu (OpenStreetMap Nominatim), mitte tekstivälja täites — see annab otse täpsed koordinaadid (latitude/longitude) ja kuvamisnime (location_label, nt "Õismäe, Tallinn"), ükskõik millisel granulaarsusel (linn, linnaosa, küla). Ei kasutata staatilist asulate nimekirja ega eraldi geokodeerimise sammu.

Loomakategooriad
animal_categories on lai, mitte liigipõhine klassifikatsioon (nt "small_mammal" katab nii hamstri kui merisea). Pets saab ühe kategooria, services saavad mitu (many-to-many) — nii leiab niši-lemmikloom (nt hamster) sobiva hooldaja ilma, et iga hooldaja peaks konkreetset liiki ette nägema.

Migratsioonid
Kõik migratsioonid asuvad supabase/migrations/ kaustas, käivitatud Supabase SQL Editori kaudu, kuupäeva-prefiksiga failinimedes (YYYYMMDD_kirjeldus.sql).

Row Level Security (RLS)
RLS on sisse lülitatud kõigil tabelitel (vt supabase/migrations/20261202000300_enable_rls_policies.sql).

profiles – kõigile loetav, iga kasutaja saab kirjutada ainult enda rida
provider_profiles – kõigile loetav, ainult vastav provider saab kirjutada
animal_categories – kõigile loetav, kirjutamine ainult migratsioonide kaudu
services – kõigile loetav, ainult vastav provider saab kirjutada
service_animal_categories – kõigile loetav, ainult selle teenuse provider saab muuta
availability – kõigile loetav, ainult vastav provider saab kirjutada
pets – loetav omanikule ja providerile, kellel on selle loomaga broneering; kirjutada saab ainult omanik
bookings – loetav/kirjutatav ainult kahele osapoolele (owner, provider); owner loob broneeringu
booking_pets – loetav mõlemale osapoolele, ainult owner saab loomi broneeringuga siduda
reviews – kõigile loetav (usaldusväärsuse läbipaistvuse jaoks), kirjutada saab ainult broneeringu owner pärast staatust completed
messages – loetav/kirjutatav ainult saatjale ja saajale
