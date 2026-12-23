begin;
-- Delivery markers contain no provider payload or health measurement.
alter table health.sources
  add column notified_at timestamptz,
  add column subscribed_until timestamptz;
commit;
