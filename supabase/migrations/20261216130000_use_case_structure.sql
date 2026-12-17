-- The structure of use cases: parts, and what covers them.
--
-- - A use case is made of parts (use_case_composed_of, the adoption map's Composed of); how the parts
--   combine is its composition type. A journey is a use case whose parts form a Sequence.
-- - Parts never loop: a use case cannot be a part of itself, directly or through other parts. A trigger
--   refuses the link that would close a loop.
-- - What covers a use case: a proposal that holds something (a schema, a tool or a convention), is not
--   hidden, and was not rejected or marked a duplicate. A draft with nothing ticked (a capability someone
--   wants but nobody has proposed) does not count.
-- - A use case is covered when a proposal covers it, or when its parts do: all of them for Aspects and
--   for a Sequence (or no composition type), any one of them for Means. Parts that are hidden, rejected
--   or duplicates are left out. A gap is a use case that is not covered.
-- - use_case_map's gap now means that (it meant "no tool in use"; tools_now still counts those), and the
--   map adds covered, parts (how many parts count) and parts_covered at the end.

-- No loops ------------------------------------------------------------------------------------------------

create function private.use_case_parts_no_loop() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if new.use_case_id = new.composed_of_id then
    raise exception 'A use case cannot be a part of itself.';
  end if;
  if exists (with recursive below(id) as (
               select new.composed_of_id
               union
               select j.composed_of_id from public.use_case_composed_of j join below b on j.use_case_id = b.id)
             select 1 from below where id = new.use_case_id) then
    raise exception 'That would make a use case a part of itself, through its parts.';
  end if;
  return new;
end;
$$;
revoke execute on function private.use_case_parts_no_loop() from public, anon, authenticated;
create trigger use_case_parts_no_loop before insert or update of use_case_id, composed_of_id
  on public.use_case_composed_of for each row execute function private.use_case_parts_no_loop();

-- Coverage ------------------------------------------------------------------------------------------------

-- Whether a use case is covered, with how many of its parts count and how many of those are covered.
-- Reads with its owner's rights, like the views that call it; it returns only counts and a flag.
create function private.use_case_coverage(p_id uuid, out covered boolean, out parts integer, out parts_covered integer)
  language plpgsql stable security definer set search_path = ''
as $$
declare
  v_type text;
  v_direct boolean;
  v_part record;
begin
  select u.composition_type into v_type from public.use_cases u where u.id = p_id;
  v_direct := exists (select 1 from public.proposal_use_cases l join public.proposals p on p.id = l.proposal_id
                       where l.use_case_id = p_id and not p.hidden and p.stage not in ('rejected', 'duplicate')
                         and (p.has_schema or p.has_tool or p.has_convention));
  parts := 0;
  parts_covered := 0;
  for v_part in select j.composed_of_id as id from public.use_case_composed_of j
                  join public.use_cases c on c.id = j.composed_of_id
                 where j.use_case_id = p_id and not c.hidden and c.stage not in ('rejected', 'duplicate') loop
    parts := parts + 1;
    if (select x.covered from private.use_case_coverage(v_part.id) x) then
      parts_covered := parts_covered + 1;
    end if;
  end loop;
  covered := v_direct or (parts > 0 and case when v_type = 'Means' then parts_covered > 0
                                             else parts_covered = parts end);
end;
$$;
revoke execute on function private.use_case_coverage from public, anon, authenticated;
grant execute on function private.use_case_coverage to anon, authenticated;

-- The map, with coverage ------------------------------------------------------------------------------------

create or replace view public.use_case_map with (security_invoker = false, security_barrier = true) as
select
  u.id, u.title, u.level, u.composition_type, u.horizon, u.novelty, u.narrative, u.current_practice, u.mira_practice, u.benefit_to_persona, u.virality_point, u.source,
  coalesce((select jsonb_agg(j.persona_id order by j.persona_id) from public.use_case_primary_persona j
             where j.use_case_id = u.id), '[]'::jsonb) as primary_persona,
  coalesce((select jsonb_agg(j.persona_id order by j.persona_id) from public.use_case_counterpart_personas j
             where j.use_case_id = u.id), '[]'::jsonb) as counterpart_personas,
  coalesce((select jsonb_agg(j.persona_id order by j.persona_id) from public.use_case_also_used_by j
             where j.use_case_id = u.id), '[]'::jsonb) as also_used_by,
  coalesce((select jsonb_agg(j.composed_of_id order by j.position, j.composed_of_id)
              from public.use_case_composed_of j join public.use_cases c on c.id = j.composed_of_id
             where j.use_case_id = u.id and not c.hidden and private.use_case_visible(c.id, c.stage, c.added_by, c.shared_with_members)), '[]'::jsonb) as composed_of,
  coalesce((select jsonb_agg(j.process_id order by j.process_id) from public.use_case_processes j
             where j.use_case_id = u.id), '[]'::jsonb) as processes,
  coalesce((select jsonb_agg(j.depends_on_id order by j.depends_on_id)
              from public.use_case_depends_on j join public.use_cases c on c.id = j.depends_on_id
             where j.use_case_id = u.id and not c.hidden and private.use_case_visible(c.id, c.stage, c.added_by, c.shared_with_members)), '[]'::jsonb) as depends_on,
  (select count(*) from public.proposal_use_cases l join public.proposals p on p.id = l.proposal_id
    where l.use_case_id = u.id and p.has_tool and p.status = 'in_use' and not p.hidden and p.stage not in ('rejected', 'duplicate'))::integer as tools_now,
  not c.covered as gap,
  u.stage, u.stage_reason,
  (select d.id from public.use_cases d
    where d.id = u.duplicate_of and not d.hidden and private.use_case_visible(d.id, d.stage, d.added_by, d.shared_with_members)) as duplicate_of,
  (select count(*) from public.entry_sponsors s where s.use_case_id = u.id)::integer as sponsor_count,
  u.goal, u.gap as gap_text, u.version_no, u.shared_with_members, u.page_url,
  c.covered, c.parts, c.parts_covered
from public.use_cases u
cross join lateral private.use_case_coverage(u.id) c
where not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members);

revoke all on public.use_case_map from public, anon, authenticated;
grant select on public.use_case_map to anon, authenticated;
