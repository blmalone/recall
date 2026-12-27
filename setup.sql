-- For a new Baseline database. Existing installations apply only missing migrations.
-- Use psql so included files resolve relative to this script.
\set ON_ERROR_STOP on
do $$
begin
  if to_regnamespace('health') is not null then
    raise exception 'Baseline already exists. Apply only missing migrations.';
  end if;
  -- Roles belong to the PostgreSQL cluster. The test database can share this login.
  if not exists (select from pg_roles where rolname = 'recall_app') then
    create role recall_app login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  elsif exists (select from pg_roles where rolname = 'recall_app'
                and (rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication or rolinherit or not rolcanlogin)) then
    raise exception 'Expected a restricted recall_app login. Check the existing role before installing.';
  end if;
end $$;

-- Start with health directly. Skip the old learning tables (001–002)
-- and the direct Strava integration that was added then removed (012–013).
\ir migrations/003_health.sql
\ir migrations/004_profile.sql
\ir migrations/005_updates.sql
\ir migrations/006_focus.sql
\ir migrations/007_work_focus.sql
\ir migrations/008_memory.sql
\ir migrations/009_independent_focus.sql
\ir migrations/010_private_journal.sql
\ir migrations/011_owner_passkey.sql
\ir migrations/014_overview_order.sql
\ir migrations/015_daily_briefs.sql
\ir migrations/016_brief_scope.sql
\ir migrations/017_brief_oura.sql
\ir migrations/018_brief_retry.sql
\ir migrations/019_brief_refresh.sql
\ir migrations/020_habitkit_sync.sql
