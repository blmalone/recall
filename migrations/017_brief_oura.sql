begin;
set local lock_timeout = '3s';

-- Existing brief consent does not cover wearable measurements.
alter table health.daily_briefs
  add column oura_enabled boolean not null default false;

commit;
