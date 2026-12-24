begin;
set local lock_timeout = '3s';

-- Anyone who opted into numeric summaries keeps that original scope.
-- Expanded access can only be granted by that account from its own session.
alter table health.daily_briefs
  add column scope text not null default 'summary'
  check (scope in ('summary', 'history', 'journal'));

commit;
