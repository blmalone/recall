begin;
-- Split a day's check into independently replaceable results. The original
-- input, rating and time are the only ones known for older combined checks.
-- Fail the migration if the migrating role cannot see every owner's rows.
set local row_security = off;
alter table health.focus_checks
  drop constraint focus_checks_pkey,
  add column test text not null default 'reaction',
  alter column reaction drop not null,
  alter column taps drop not null,
  alter column slow drop not null,
  alter column missed drop not null,
  alter column early drop not null,
  alter column matches drop not null,
  alter column errors drop not null;

insert into health.focus_checks
  (owner,day,test,recorded,input,alertness,matches,errors)
select owner,day,'matching',recorded,input,alertness,matches,errors
  from health.focus_checks where test = 'reaction';

insert into health.focus_checks
  (owner,day,test,recorded,input,alertness,digit_span,recall_correct)
select owner,day,'memory',recorded,input,alertness,digit_span,recall_correct
  from health.focus_checks where test = 'reaction' and digit_span is not null;

update health.focus_checks
  set matches = null, errors = null, digit_span = null, recall_correct = null
  where test = 'reaction';

alter table health.focus_checks
  alter column test drop default,
  add primary key (owner,day,test),
  add constraint focus_one_test check (
    test in ('reaction','matching','memory')
    and num_nonnulls(reaction,taps,slow,missed,early) = case when test = 'reaction' then 5 else 0 end
    and num_nonnulls(matches,errors) = case when test = 'matching' then 2 else 0 end
    and num_nonnulls(digit_span,recall_correct) = case when test = 'memory' then 2 else 0 end
  );
commit;
