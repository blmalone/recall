begin;
set local lock_timeout = '3s';

-- A cleared report and a failed first attempt both have a null report.
-- Only the failed attempt can be retried on the same day.
alter table health.daily_briefs
  add column retry_allowed boolean not null default false,
  add column upgrade_dismissed boolean not null default false;

-- Provider approval makes the full brief available to a particular member.
-- It neither enables AI nor changes that person's existing sharing choice.
-- The application role has no update grant for this column.
alter table health.member_access
  add column oura_brief_allowed boolean not null default false;

commit;
