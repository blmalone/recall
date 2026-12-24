begin;

-- Reuse the private, per-account source row and its existing policies.
-- API connections have a sealed grant and an opaque uniqueness check.
-- A manual import instead has one encrypted, user-supplied file summary.
alter table health.sources drop constraint sources_provider_check,
  add constraint sources_provider_check check (provider in ('oura','hevy','habitkit','strava')),
  add constraint strava_source_shape check (
    provider <> 'strava' or
    (vault is not null and snapshot ? 'binding' and jsonb_typeof(snapshot->'binding') = 'string'
      and snapshot - 'binding' = '{}'::jsonb) or
    (vault is null and snapshot ? 'file' and jsonb_typeof(snapshot->'file') = 'string'
      and snapshot - 'file' = '{}'::jsonb)
  );

-- Prevent a phone already signed into one athlete from silently pairing
-- that same athlete with a second dashboard.
create unique index strava_one_dashboard on health.sources ((snapshot->>'binding'))
  where provider = 'strava' and vault is not null;

commit;
