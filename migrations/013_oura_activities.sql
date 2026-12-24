begin;
set local lock_timeout = '5s';

-- The restored constraint validates existing rows in this transaction.
-- If an installation still has a direct import, stop without losing it.
alter table health.sources
  drop constraint strava_source_shape,
  drop constraint sources_provider_check,
  add constraint sources_provider_check check (provider in ('oura','hevy','habitkit'));

drop index health.strava_one_dashboard;
commit;
