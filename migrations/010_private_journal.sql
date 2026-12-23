begin;

alter table health.preferences add column mood_first boolean;

-- The invitation can only be exchanged for a new account's first passkey.
-- This table contains no contact details. The address lives in server config.
create table health.member_access (
  owner text primary key default current_setting('recall.owner'),
  revision uuid not null default gen_random_uuid(),
  session_id uuid not null default gen_random_uuid(),
  last_challenge bigint not null default 0,
  invite_hash text,
  expires timestamptz,
  passkey text,
  oura_app text,
  check (owner like 'member:%'),
  check (
    (passkey is not null and invite_hash is null and expires is null)
    or (passkey is null and invite_hash is not null and expires is not null)
  )
);

-- Keep the contents of each daily record encrypted, including the optional
-- symptom screen. The date and revision are used for editing across devices.
create table health.journal (
  owner text not null default current_setting('recall.owner'),
  day date not null,
  revision uuid not null default gen_random_uuid(),
  recorded timestamptz not null default now(),
  content text not null check (length(content) between 40 and 8192),
  primary key (owner, day)
);
do $$
declare t text;
begin
  foreach t in array array['journal','member_access'] loop
    execute format('alter table health.%I enable row level security', t);
    execute format('alter table health.%I force row level security', t);
    execute format('create policy owner_only on health.%I to recall_app using (owner = nullif(current_setting(''recall.owner'',true),'''')) with check (owner = nullif(current_setting(''recall.owner'',true),''''))', t);
    execute format('grant select,insert,delete on health.%I to recall_app', t);
  end loop;
end $$;
grant update (invite_hash,expires,passkey,revision,last_challenge,oura_app) on health.member_access to recall_app;
commit;
