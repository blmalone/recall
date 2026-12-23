begin;
-- User-provided reference values, separate from dated provider observations.
alter table health.preferences
  add column height_cm double precision check (height_cm > 0 and height_cm <= 300),
  add column weight_kg double precision check (weight_kg > 0 and weight_kg <= 1000);
commit;
