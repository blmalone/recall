-- Read-only diagnostics. Run with an administrator connection for a complete check.
-- Report counts only. No questions, replies, source text or owner IDs leave the database.
with cards as (
  select owner, card->>'id' as id, card->>'source' as source_id, card->'memory' as memory
  from recall.collections cross join lateral jsonb_array_elements(data->'cards') card
), sources as (
  select owner, source->>'id' as id, (source->>'stored')::boolean as stored
  from recall.collections cross join lateral jsonb_array_elements(data->'sources') source
), plans as (
  select owner, plan->>'id' as id, plan->'chatChapters' as chapters
  from recall.collections cross join lateral jsonb_array_elements(data->'plans') plan
), scores as (
  select owner, attempt->>'id' as id, attempt->>'card' as card_id, attempt->'topicIds' as topics
  from recall.collections cross join lateral jsonb_array_elements(data->'attempts') attempt
), topics as (
  select owner, topic->>'id' as id
  from recall.collections cross join lateral jsonb_array_elements(data->'topics') topic
), latest as (
  select distinct on (owner,card_id) owner, card_id::text as id, event->'after' as memory
  from recall.reviews order by owner, card_id, seq desc
)
select
  (select count(*) from cards c where not exists (
    select from sources s where s.owner=c.owner and s.id=c.source_id
  )) as cards_without_source,
  (select count(*) from sources s full join recall.sources b
    on s.owner=b.owner and s.id=b.id::text where s.stored is distinct from (b.id is not null)
  ) as original_storage_mismatches,
  (select count(*) from latest l full join cards c using(owner,id)
    where c.id is null or (l.id is null and (c.memory->>'reps')::int>0)
      or (l.id is not null and c.memory is distinct from l.memory)
  ) as review_schedule_mismatches,
  (select count(*) from scores s where s.card_id is not null and not exists (
    select from cards c where c.owner=s.owner and c.id=s.card_id
  )) as scores_without_card,
  (select count(*) from scores s cross join lateral jsonb_array_elements_text(s.topics) t(id)
    where not exists (select from topics k where k.owner=s.owner and k.id=t.id)
  ) as missing_score_topics,
  (select count(*) from (select owner,id from scores group by owner,id having count(*)>1) duplicates)
    as duplicate_score_ids,
  (select count(*) from recall.tutor_turns t where not exists (
    select from plans p where p.owner=t.owner and p.id=t.plan::text and p.chapters @> jsonb_build_array(t.chapter)
  )) as unlinked_messages,
  (select count(*) from pg_class where relnamespace='recall'::regnamespace and relkind='r'
    and relrowsecurity and relforcerowsecurity) as tables_with_forced_rls,
  (select not (rolsuper or rolbypassrls) from pg_roles where rolname='recall_app') as restricted_app_role;
