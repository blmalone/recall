begin;

-- Only the server knows which Google account is allowed before sign-in.
-- Its origin-scoped lookup key is separate from the Google subject that
-- owns the actual health rows. The credential and subject are encrypted.
create table health.owner_passkeys (
  owner text primary key default current_setting('recall.owner') check (owner like 'google:%'),
  enrollment uuid not null default gen_random_uuid(),
  credential text check (length(credential) between 40 and 16384),
  last_challenge bigint not null default 0,
  created_at timestamptz,
  check ((credential is null) = (created_at is null))
);
alter table health.owner_passkeys enable row level security;
alter table health.owner_passkeys force row level security;
create policy owner_only on health.owner_passkeys to recall_app
  using (owner = nullif(current_setting('recall.owner',true),''))
  with check (owner = nullif(current_setting('recall.owner',true),''));
revoke all on health.owner_passkeys from public;
grant select,insert,delete on health.owner_passkeys to recall_app;
grant update (credential,last_challenge,created_at) on health.owner_passkeys to recall_app;
commit;
