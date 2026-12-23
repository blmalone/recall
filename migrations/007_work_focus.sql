begin;
-- Only an explicit redo of the version the user saw can replace a check.
alter table health.focus_checks
  add column revision uuid not null default gen_random_uuid();

-- A work rating is useful even on days without a timed check.
create table health.work_ratings (
  owner text not null default current_setting('recall.owner'),
  day date not null,
  recorded timestamptz not null default now(),
  revision uuid not null default gen_random_uuid(),
  score smallint not null check (score between 1 and 5),
  primary key (owner, day)
);
alter table health.work_ratings enable row level security;
alter table health.work_ratings force row level security;
create policy owner_only on health.work_ratings to recall_app
  using (owner = nullif(current_setting('recall.owner',true),''))
  with check (owner = nullif(current_setting('recall.owner',true),''));
grant select, insert, delete on health.work_ratings to recall_app;
commit;
