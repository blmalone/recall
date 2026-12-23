begin;
-- Separate from the retired learning tables. No health data in exposed schemas.
create schema health;
revoke all on schema health from public;
grant usage on schema health to recall_app;

-- A version guards whole-source replacements during overlapping imports.
create table health.sources (
  owner text not null default current_setting('recall.owner'),
  provider text not null check (provider in ('oura','hevy','habitkit')),
  revision uuid not null default gen_random_uuid(),
  vault text,
  synced_at timestamptz,
  snapshot jsonb not null default '{}'::jsonb,
  primary key(owner, provider),
  check (provider <> 'habitkit' or vault is null)
);
-- Set-level detail is fetched only when opening a training session.
create table health.sessions (
  owner text not null default current_setting('recall.owner'),
  provider text not null default 'hevy' check (provider='hevy'),
  id text not null,
  exercises jsonb not null,
  primary key(owner,id),
  foreign key(owner,provider) references health.sources(owner,provider) on delete cascade
);
create table health.preferences (
  owner text primary key default current_setting('recall.owner'),
  zone text not null,
  weight text not null default 'kg' check(weight in ('kg','lb'))
);
do $$
declare t text;
begin
foreach t in array array['sources','sessions','preferences'] loop
 execute format('alter table health.%I enable row level security',t);
 execute format('alter table health.%I force row level security',t);
 execute format('create policy owner_only on health.%I to recall_app using (owner = nullif(current_setting(''recall.owner'',true),'''')) with check (owner = nullif(current_setting(''recall.owner'',true),''''))',t);
 execute format('grant select,insert,update,delete on health.%I to recall_app',t);
end loop;
end $$;
commit;
