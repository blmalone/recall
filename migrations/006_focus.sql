begin;
-- Store the completed daily summary only. A second browser cannot replace it.
create table health.focus_checks (
  owner text not null default current_setting('recall.owner'),
  day date not null,
  recorded timestamptz not null default now(),
  input text not null check (input in ('touch','mouse','keyboard')),
  alertness smallint not null check (alertness between 1 and 5),
  reaction smallint not null check (reaction between 100 and 2000),
  taps smallint not null check (taps between 20 and 120),
  slow smallint not null check (slow between 0 and taps),
  missed smallint not null check (missed between 0 and taps),
  early smallint not null check (early between 0 and taps),
  matches smallint not null check (matches >= 0),
  errors smallint not null check (errors >= 0),
  check (matches + errors between 5 and 900),
  primary key (owner, day)
);
alter table health.focus_checks enable row level security;
alter table health.focus_checks force row level security;
create policy owner_only on health.focus_checks to recall_app
  using (owner = nullif(current_setting('recall.owner',true),''))
  with check (owner = nullif(current_setting('recall.owner',true),''));
grant select, insert, delete on health.focus_checks to recall_app;
commit;
