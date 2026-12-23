begin;
-- A missing pair means the check predates the memory step. Keep the existing
-- owner policy and save only two numbers, never prompts or answers.
alter table health.focus_checks
  add column digit_span smallint,
  add column recall_correct smallint,
  add constraint focus_memory_summary check (
    (digit_span is null and recall_correct is null)
    or (digit_span is not null and recall_correct is not null and (
      (recall_correct = 0 and digit_span = 0)
      or (recall_correct between 1 and 8 and digit_span between 2 and 9
        and digit_span <= 3 + recall_correct)
    ))
  );
commit;
