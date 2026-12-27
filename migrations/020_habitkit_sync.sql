begin;
set local lock_timeout = '3s';

-- A link can wait for its first backup without creating a health.sources row.
-- Only the account's current link can write. Its upload code stays on the phone.
alter table health.preferences
  add column habitkit_sync_id uuid,
  add column habitkit_backup timestamptz,
  add constraint habitkit_backup_requires_link
    check (habitkit_sync_id is not null or habitkit_backup is null);

commit;
