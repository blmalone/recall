begin;
-- Keep long conversations out of the collection returned on every review.
create table recall.tutor_turns (
  owner text references recall.collections on delete cascade default current_setting('recall.owner'),
  plan uuid not null,
  chapter smallint not null check (chapter between 0 and 4),
  seq bigint generated always as identity,
  at timestamptz not null default now(),
  question text not null,
  reply text not null,
  model text not null,
  primary key(owner, plan, chapter, seq)
);
alter table recall.tutor_turns enable row level security;
alter table recall.tutor_turns force row level security;
create policy owner_only on recall.tutor_turns
  using (owner = nullif(current_setting('recall.owner',true),''))
  with check (owner = nullif(current_setting('recall.owner',true),''));
grant select, insert, delete on recall.tutor_turns to recall_app;
commit;
