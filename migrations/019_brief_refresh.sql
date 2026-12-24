begin;
set local lock_timeout = '3s';

-- Extra paid requests are granted per enrolled member by an administrator.
-- The restricted app role cannot update this permission.
alter table health.member_access
  add column brief_refresh_allowed boolean not null default false;

commit;
