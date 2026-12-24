begin;
set local lock_timeout = '3s';

-- At most one encrypted brief per account. Keep the last two attempts
-- through opt-out so disabling and re-enabling cannot bypass the limit.
create table health.daily_briefs (
  owner text primary key default current_setting('recall.owner'),
  enabled boolean not null default false,
  previous_try timestamptz,
  last_try timestamptz,
  request_id uuid,
  report_day date,
  report text,
  check ((report is null) = (report_day is null)),
  check (enabled or (report is null and request_id is null))
);
alter table health.daily_briefs enable row level security;
alter table health.daily_briefs force row level security;
create policy owner_only on health.daily_briefs to recall_app
  using (owner = nullif(current_setting('recall.owner',true),''))
  with check (owner = nullif(current_setting('recall.owner',true),''));
grant select,insert,update,delete on health.daily_briefs to recall_app;

commit;
