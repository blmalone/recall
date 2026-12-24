begin;
set local lock_timeout = '3s';

-- Existing rows use the default layout until the account first saves its order.
-- Leave the old mood_first column in place for deployments still rolling over.
alter table health.preferences
  add column overview_order text[]
  check (array_ndims(overview_order) = 1 and cardinality(overview_order) between 1 and 32);

commit;
