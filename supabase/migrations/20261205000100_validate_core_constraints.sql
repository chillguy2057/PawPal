-- Validates the CHECK constraints that 20261203000100_core_constraints.sql
-- added as NOT VALID (enforced for new/updated rows, but not yet checked
-- against rows that already existed at that point).
--
-- VALIDATE CONSTRAINT scans the table and fails the whole migration if any
-- existing row violates the constraint, instead of silently accepting bad
-- data. If this migration fails, find and fix the offending rows first
-- (the error names the constraint; query the table for rows that would
-- violate its condition) and re-run it.

alter table services validate constraint services_price_nonneg;
alter table services validate constraint services_duration_positive;
alter table services validate constraint services_max_animals_positive;
alter table services validate constraint services_type_known;

alter table provider_profiles validate constraint provider_profiles_lat_range;
alter table provider_profiles validate constraint provider_profiles_lng_range;
alter table provider_profiles validate constraint provider_profiles_radius_positive;
alter table provider_profiles validate constraint provider_profiles_score_range;

alter table bookings validate constraint bookings_parties_differ;
alter table bookings validate constraint bookings_price_nonneg;
alter table bookings validate constraint bookings_cancelled_has_timestamp;
alter table bookings validate constraint bookings_cancel_reason_length;

alter table reviews validate constraint reviews_comment_length;

alter table messages validate constraint messages_not_to_self;
alter table messages validate constraint messages_content_length;

-- Not listed here: availability_no_overlap and bookings_no_double_booking.
-- Those are EXCLUDE constraints, not CHECK constraints — Postgres always
-- validates them immediately when created, so they were never NOT VALID
-- and need no follow-up.
