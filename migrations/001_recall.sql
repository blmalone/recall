begin;
create role recall_app login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
create schema recall;
revoke all on schema recall from public;
grant usage on schema recall to recall_app;

create table recall.collections (
 owner text primary key default current_setting('recall.owner'),
 revision uuid not null default gen_random_uuid(),
 data jsonb not null
);
create table recall.sources (
 owner text references recall.collections on delete cascade default current_setting('recall.owner'),
 id uuid not null,
 body text not null,
 primary key(owner,id)
);
create table recall.reviews (
 owner text references recall.collections on delete cascade default current_setting('recall.owner'),
 seq bigint generated always as identity,
 card_id uuid not null,
 event jsonb not null,
 primary key(owner,seq)
);
do $$
declare t text;
begin
foreach t in array array['collections','sources','reviews'] loop
 execute format('alter table recall.%I enable row level security',t);
 execute format('alter table recall.%I force row level security',t);
 execute format('create policy owner_only on recall.%I to recall_app using (owner = nullif(current_setting(''recall.owner'',true),'''')) with check (owner = nullif(current_setting(''recall.owner'',true),''''))',t);
 execute format('grant select,insert,update,delete on recall.%I to recall_app',t);
end loop;
end $$;
commit;
