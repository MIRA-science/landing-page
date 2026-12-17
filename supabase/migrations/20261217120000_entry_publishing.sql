-- Publishing the proposals page's entries: which version of an entry the public sees.
--
-- An entry the group has not reviewed is internal: members see it (and its owner, its edit key and the
-- admins, as the lifecycle migration says), visitors who are none of these do not. Publishing pins one
-- version of it for everyone:
--
-- - published_version_no: the version everyone sees; null while the entry is internal. published_at: when
--   that version was published.
-- - Who sees what: whoever sees the entry's latest version (members, admins, its owner, the browser that
--   holds its edit key) still does. Anyone else sees the published version, as it was kept when it was
--   saved, and does not see the entry at all while it is unpublished or a draft. Edits after publishing
--   therefore reach the public only once they are published in turn: an author with an edit key cannot
--   change what the public reads after review.
-- - That holds for what links entries too: a coverage link (20261216140000_coverage_links.sql) shows when
--   it holds for the versions of both sides the visitor sees, so the public sees the links of the published
--   versions, and each link says whether it is confirmed for them. The adoption map's own columns (level, narrative, parts, …) are set by members only and are
--   not versioned; they show as they are.
-- - Who publishes: admins, with set_entry_published (publish pins the current version; unpublish makes the
--   entry internal again). Endorsing an entry publishes its current version, and an endorsed entry stays
--   published. When an entry is published and up to date, an edit by an admin publishes the new version
--   with it (private.edits_publish: whether members' own edits should do the same is for the group to
--   decide). Any other edit leaves the published version in place until an admin publishes the new one.
-- - A published entry taken back to draft is seen by its owner only, as any draft; proposed again, it is
--   public again at the version that was published.
-- - Thumbs up go to the version the visitor sees, and the lists count those of the version they show.
-- - The lists add published_version_no and published_at at the end. For a visitor who sees the published
--   version, version_no and updated_at are the published version's; for one who sees the latest, a
--   published_version_no below version_no says the entry changed since it was published.
-- - The adoption map's imported use cases stay internal; the tools it imported (proposals holding a tool)
--   are published, as are the endorsed entries.

-- Columns ---------------------------------------------------------------------------------------------

alter table public.proposals
  add column published_version_no integer,
  add column published_at timestamptz;
alter table public.use_cases
  add column published_version_no integer,
  add column published_at timestamptz;

update public.proposals set published_version_no = version_no, published_at = coalesce(stage_changed_at, now())
 where stage = 'endorsed';
update public.use_cases set published_version_no = version_no, published_at = coalesce(stage_changed_at, now())
 where stage = 'endorsed';
-- The tools are published from the start: they exist and are in use, so there is nothing to review.
update public.proposals set published_version_no = version_no, published_at = now()
 where has_tool and stage = 'proposed' and published_version_no is null;

alter table public.proposals
  add constraint proposals_published_check check (
    (published_version_no is null) = (published_at is null)
    and published_version_no between 1 and version_no
    and (stage <> 'endorsed' or published_version_no is not null));
alter table public.use_cases
  add constraint use_cases_published_check check (
    (published_version_no is null) = (published_at is null)
    and published_version_no between 1 and version_no
    and (stage <> 'endorsed' or published_version_no is not null));

comment on column public.proposals.published_version_no is 'The version everyone sees; null while the entry is internal (members only). Set with set_entry_published, or by endorsing.';
comment on column public.use_cases.published_version_no is 'The version everyone sees; null while the entry is internal (members only). Set with set_entry_published, or by endorsing.';

-- Kept versions -----------------------------------------------------------------------------------------

-- Keeps the entry's current content as its current version, unless that version is kept already. The page's
-- functions keep every version they make; entries added otherwise (the adoption map's, members' direct
-- additions) may not have theirs, and a published version must be kept before the entry changes again.
create function private.entry_keep_current(p_proposal_id uuid, p_use_case_id uuid)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  if p_proposal_id is not null then
    insert into private.proposals_page_versions (proposal_id, version_no, content)
    select e.id, e.version_no,
           private.proposals_page_proposal_fields(e.id)
           || jsonb_build_object('rows', private.proposals_page_proposal_rows(e.id, true))
      from public.proposals e where e.id = p_proposal_id
    on conflict do nothing;
  else
    insert into private.proposals_page_versions (use_case_id, version_no, content)
    select u.id, u.version_no,
           private.proposals_page_use_case_fields(u.id)
           || jsonb_build_object('picks', private.proposals_page_use_case_picks(u.id))
      from public.use_cases u where u.id = p_use_case_id
    on conflict do nothing;
  end if;
end;
$$;

select private.entry_keep_current(e.id, null) from public.proposals e where e.published_version_no is not null;
select private.entry_keep_current(null, u.id) from public.use_cases u where u.published_version_no is not null;

-- A kept version, whole: its fields, its rows (proposal) or picks (use case), even when it names the earlier
-- version that holds them, and when and which version it is (updated_at, version_no).
create function private.entry_version(p_proposal_id uuid, p_use_case_id uuid, p_no integer)
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select (v.content - 'same_as_version')
         || coalesce((select jsonb_build_object(k.key, w.content -> k.key)
                        from private.proposals_page_versions w,
                             (select case when p_proposal_id is not null then 'rows' else 'picks' end) k(key)
                       where v.content ? 'same_as_version'
                         and w.version_no = (v.content ->> 'same_as_version')::integer
                         and (w.proposal_id = p_proposal_id or w.use_case_id = p_use_case_id)), '{}'::jsonb)
         || jsonb_build_object('updated_at', v.created_at, 'version_no', v.version_no)
    from private.proposals_page_versions v
   where v.version_no = p_no
     and (v.proposal_id = p_proposal_id or v.use_case_id = p_use_case_id);
$$;

-- Who sees what ------------------------------------------------------------------------------------------

-- Whether the visitor sees the entry's latest version: its owner (or the member who added it, until its
-- owner is recorded) and admins at any stage; members and whoever gave its edit key unless it is a draft.
create function private.entry_sees_latest(p_proposal_id uuid, p_use_case_id uuid, p_stage text, p_added_by uuid)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  -- coalesce: for a visitor without an account, added_by = current_member_id() is null, not false.
  select coalesce(coalesce(private.is_library_admin(), false)
      or (p_stage <> 'draft' and coalesce(private.is_member(), false))
      or exists (select 1 from private.entry_owners o
                  where (o.proposal_id = p_proposal_id or o.use_case_id = p_use_case_id)
                    and o.owner_id = private.current_member_id())
      or (not exists (select 1 from private.entry_owners o
                       where o.proposal_id = p_proposal_id or o.use_case_id = p_use_case_id)
          and p_added_by = private.current_member_id())
      or (p_stage <> 'draft' and private.entry_key_given(p_proposal_id, p_use_case_id)), false);
$$;

-- Whether the visitor sees the entry at all: published and not a draft, or they see its latest version.
-- Same signature as before, so the views, policies and functions that call it are unchanged.
create or replace function private.entry_visible(p_proposal_id uuid, p_use_case_id uuid, p_stage text, p_added_by uuid)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select (p_stage <> 'draft'
          and (exists (select 1 from public.proposals e where e.id = p_proposal_id and e.published_version_no is not null)
               or exists (select 1 from public.use_cases u where u.id = p_use_case_id and u.published_version_no is not null)))
      or private.entry_sees_latest(p_proposal_id, p_use_case_id, p_stage, p_added_by);
$$;

-- Whether the visitor sees the published version rather than the latest (the entry is visible to them).
create function private.entry_sees_published(p_proposal_id uuid, p_use_case_id uuid, p_stage text, p_added_by uuid,
                                             p_version_no integer, p_published integer)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select p_published is not null and p_published <> p_version_no
     and not private.entry_sees_latest(p_proposal_id, p_use_case_id, p_stage, p_added_by);
$$;

-- An entry as the visitor sees it: the fields, links and rows (with their ids) of a proposal, or the fields
-- of a use case, with updated_at and version_no; the published version's or the latest.
create function private.proposal_shown(e public.proposals)
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select case when private.entry_sees_published(e.id, null, e.stage, e.added_by, e.version_no, e.published_version_no)
              then private.entry_version(e.id, null, e.published_version_no)
              else private.proposals_page_proposal_fields(e.id)
                   || jsonb_build_object('rows', private.proposals_page_proposal_rows(e.id, true),
                                         'updated_at', e.updated_at, 'version_no', e.version_no) end;
$$;

-- (A kept version also holds the use case's picks, for the record; the lists read the links from
-- coverage_links instead.)
create function private.use_case_shown(u public.use_cases)
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select case when private.entry_sees_published(null, u.id, u.stage, u.added_by, u.version_no, u.published_version_no)
              then private.entry_version(null, u.id, u.published_version_no) - 'picks'
              else private.proposals_page_use_case_fields(u.id)
                   || jsonb_build_object('updated_at', u.updated_at, 'version_no', u.version_no) end;
$$;

-- The version of an entry the visitor sees.
create function private.entry_shown_version(p_proposal_id uuid, p_use_case_id uuid, p_stage text, p_added_by uuid,
                                            p_version_no integer, p_published integer)
  returns integer
  language sql stable security definer set search_path = ''
as $$
  select case when private.entry_sees_published(p_proposal_id, p_use_case_id, p_stage, p_added_by, p_version_no, p_published)
              then p_published else p_version_no end;
$$;

-- The use cases the visitor sees that a proposal covers (through one of its rows, when p_row_id is given),
-- for the version of the proposal the visitor sees (p_vp) and of each use case: the links that hold for
-- those versions, each with its status (confirmed or unconfirmed).
create function private.use_cases_picking(p_proposal_id uuid, p_row_id uuid, p_vp integer)
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  with links as materialized (
    select l as link, u as uc
      from public.coverage_links l
      join public.use_cases u on u.id = l.use_case_id
     where l.proposal_id = p_proposal_id and not u.hidden
       and (p_row_id is null or p_row_id = any (l.row_ids))
       and private.use_case_visible(u.id, u.stage, u.added_by)
  ), held as materialized (
    select distinct on ((k.uc).id) k.uc,
           private.coverage_status(k.link, p_vp,
             private.entry_shown_version(null, (k.uc).id, (k.uc).stage, (k.uc).added_by, (k.uc).version_no,
                                         (k.uc).published_version_no)) as status
      from links k
     where private.coverage_status(k.link, p_vp,
             private.entry_shown_version(null, (k.uc).id, (k.uc).stage, (k.uc).added_by, (k.uc).version_no,
                                         (k.uc).published_version_no)) is not null
     order by (k.uc).id, (k.link).proposal_from desc, (k.link).use_case_from desc
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', (h.uc).id, 'title', private.use_case_shown(h.uc) ->> 'title',
                                               'page_url', (h.uc).page_url, 'status', h.status)
                            order by (h.uc).created_at, (h.uc).id), '[]'::jsonb)
    from held h;
$$;

revoke execute on function private.entry_keep_current, private.entry_version, private.entry_sees_latest,
  private.entry_sees_published, private.proposal_shown, private.use_case_shown, private.entry_shown_version,
  private.use_cases_picking from public, anon, authenticated;
-- The views call these with the visitor's rights.
grant execute on function private.entry_sees_published, private.proposal_shown, private.use_case_shown,
  private.entry_shown_version, private.use_cases_picking to anon, authenticated;

-- Publishing ---------------------------------------------------------------------------------------------

-- Whether an edit of a published, up-to-date entry publishes the new version with it. Admins for now;
-- the group may extend it (say, to members, or to entries another member sponsors).
create function private.edits_publish()
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select coalesce(private.is_library_admin(), false);
$$;
revoke execute on function private.edits_publish from public, anon, authenticated;

-- Endorsing publishes the current version; an edit by whoever edits_publish allows keeps an up-to-date
-- entry up to date.
create function private.entries_publish_on_change() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.version_no <> old.version_no and old.published_version_no = old.version_no
     and new.published_version_no is not distinct from old.published_version_no and private.edits_publish() then
    new.published_version_no := new.version_no;
    new.published_at := now();
  end if;
  if new.stage = 'endorsed' and old.stage <> 'endorsed' then
    new.published_version_no := new.version_no;
    new.published_at := now();
  end if;
  return new;
end;
$$;

-- A version that becomes published without an edit (an edit keeps its own version) is kept now, so that
-- later edits leave it readable.
create function private.entries_keep_published() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if new.published_version_no is not null and new.version_no = old.version_no
     and new.published_version_no is distinct from old.published_version_no then
    if tg_table_name = 'proposals' then
      perform private.entry_keep_current(new.id, null);
    else
      perform private.entry_keep_current(null, new.id);
    end if;
  end if;
  return null;
end;
$$;
revoke execute on function private.entries_publish_on_change(), private.entries_keep_published()
  from public, anon, authenticated;

create trigger entries_publish_on_change before update of version_no, stage on public.proposals
  for each row execute function private.entries_publish_on_change();
create trigger entries_publish_on_change before update of version_no, stage on public.use_cases
  for each row execute function private.entries_publish_on_change();
create trigger entries_keep_published after update of published_version_no, stage on public.proposals
  for each row execute function private.entries_keep_published();
create trigger entries_keep_published after update of published_version_no, stage on public.use_cases
  for each row execute function private.entries_keep_published();

-- Publish an entry's current version (p_published true), or make it internal again (false). Admins only.
create function public.set_entry_published(p_kind text, p_id uuid, p_published boolean)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_stage text;
  v_no integer;
  v_at timestamptz;
begin
  if not coalesce(private.is_library_admin(), false) then
    raise exception 'Only admins can publish an entry.';
  end if;
  if p_kind is null or p_kind not in ('proposal', 'use_case') then
    raise exception 'Unknown kind of entry.';
  end if;
  if p_published is null then
    raise exception 'Say whether to publish or not.';
  end if;
  if p_kind = 'proposal' then
    select stage into v_stage from public.proposals where id = p_id for update;
  else
    select stage into v_stage from public.use_cases where id = p_id for update;
  end if;
  if not found then
    raise exception 'That entry does not exist.';
  end if;
  if p_published and v_stage = 'draft' then
    raise exception 'A draft cannot be published; it must be proposed first.';
  end if;
  if not p_published and v_stage = 'endorsed' then
    raise exception 'An endorsed entry stays published.';
  end if;
  if p_kind = 'proposal' then
    update public.proposals
       set published_version_no = case when p_published then version_no end,
           published_at = case when p_published then now() end
     where id = p_id
    returning published_version_no, published_at into v_no, v_at;
  else
    update public.use_cases
       set published_version_no = case when p_published then version_no end,
           published_at = case when p_published then now() end
     where id = p_id
    returning published_version_no, published_at into v_no, v_at;
  end if;
  return jsonb_build_object('id', p_id, 'published_version_no', v_no, 'published_at', v_at);
end;
$$;
revoke execute on function public.set_entry_published from public, anon, authenticated;
grant execute on function public.set_entry_published to authenticated;

-- What the page needs to know about the visitor: whether they are a member (they see internal entries and
-- may sponsor) and whether they are an admin (they publish and moderate).
create function public.entries_viewer()
  returns jsonb
  language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('member', coalesce(private.is_member(), false),
                            'admin', coalesce(private.is_library_admin(), false));
$$;
revoke execute on function public.entries_viewer from public, anon, authenticated;
grant execute on function public.entries_viewer to anon, authenticated;

-- Thumbs up: on the version the visitor sees -------------------------------------------------------------

create or replace function public.set_entry_support(
  p_voter uuid,
  p_on boolean,
  p_proposal_id uuid default null,
  p_use_case_id uuid default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_version integer;
  v_count integer;
  v_earlier integer;
begin
  if p_voter is null or p_on is null then
    raise exception 'This thumbs up could not be saved.';
  end if;
  perform private.proposals_page_target(p_proposal_id, p_use_case_id);
  perform private.proposals_page_limit('support');

  if p_proposal_id is not null then
    select case when private.entry_sees_published(id, null, stage, added_by, version_no, published_version_no)
                then published_version_no else version_no end
      into v_version from public.proposals where id = p_proposal_id;
    if p_on then
      insert into public.supports (proposal_id, voter, version_no) values (p_proposal_id, p_voter, v_version)
      on conflict (proposal_id, voter) do update
        set version_no = excluded.version_no, created_at = now()
        where public.supports.version_no <> excluded.version_no;
    else
      delete from public.supports where proposal_id = p_proposal_id and voter = p_voter;
    end if;
    select count(*) filter (where version_no = v_version), count(*) filter (where version_no <> v_version)
      into v_count, v_earlier
      from public.supports where proposal_id = p_proposal_id;
  else
    select case when private.entry_sees_published(null, id, stage, added_by, version_no, published_version_no)
                then published_version_no else version_no end
      into v_version from public.use_cases where id = p_use_case_id;
    if p_on then
      insert into public.supports (use_case_id, voter, version_no) values (p_use_case_id, p_voter, v_version)
      on conflict (use_case_id, voter) do update
        set version_no = excluded.version_no, created_at = now()
        where public.supports.version_no <> excluded.version_no;
    else
      delete from public.supports where use_case_id = p_use_case_id and voter = p_voter;
    end if;
    select count(*) filter (where version_no = v_version), count(*) filter (where version_no <> v_version)
      into v_count, v_earlier
      from public.supports where use_case_id = p_use_case_id;
  end if;

  return jsonb_build_object('supported', p_on, 'support_count', v_count, 'earlier_support_count', v_earlier,
                            'version_no', v_version);
end;
$$;
revoke execute on function public.set_entry_support from public, anon, authenticated;
grant execute on function public.set_entry_support to anon, authenticated;

-- What visitors read -----------------------------------------------------------------------------------
-- Same columns, in the same order, now taken from the version the visitor sees; published_version_no and
-- published_at at the end.

create or replace view public.proposals_shown with (security_invoker = false, security_barrier = true) as
select
  e.id, s.c ->> 'name' as name, s.c ->> 'also_known_as' as also_known_as, s.c ->> 'purpose' as purpose, s.c ->> 'field' as field, s.c ->> 'status' as status,
  (s.c ->> 'has_schema')::boolean as has_schema, (s.c ->> 'has_tool')::boolean as has_tool, (s.c ->> 'has_convention')::boolean as has_convention,
  s.c ->> 'written_as' as written_as, s.c ->> 'repository' as repository, s.c ->> 'branch' as branch, s.c ->> 'pull_request' as pull_request, s.c ->> 'commit' as commit,
  s.c ->> 'version' as version, s.c ->> 'compared_against' as compared_against, s.c ->> 'core_relation' as core_relation, s.c ->> 'contact' as contact, s.c ->> 'author_name' as author_name,
  e.created_at, (s.c ->> 'updated_at')::timestamptz as updated_at,
  (select count(*) from public.supports p
    where p.proposal_id = e.id and p.version_no = (s.c ->> 'version_no')::integer)::integer as support_count,
  (select count(*) from public.comments c where c.proposal_id = e.id and not c.hidden)::integer as comment_count,
  coalesce(s.c -> 'links', '[]'::jsonb) as links,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.v -> 'id', 'name', r.v -> 'name', 'kind', r.v -> 'kind', 'standing', r.v -> 'standing',
             'core_term', r.v -> 'core_term', 'note', r.v -> 'note',
             'use_cases', private.use_cases_picking(e.id, (r.v ->> 'id')::uuid, (s.c ->> 'version_no')::integer))
           order by r.n)
      from jsonb_array_elements(s.c -> 'rows') with ordinality r(v, n)
  ), '[]'::jsonb) as rows,
  private.use_cases_picking(e.id, null, (s.c ->> 'version_no')::integer) as use_cases,
  (select count(*) from public.supports p
    where p.proposal_id = e.id and p.version_no <> (s.c ->> 'version_no')::integer)::integer as earlier_support_count,
  (s.c ->> 'version_no')::integer as version_no,
  e.stage, e.stage_reason,
  (select d.id from public.proposals d
    where d.id = e.duplicate_of and not d.hidden and private.proposal_visible(d.id, d.stage, d.added_by)) as duplicate_of,
  e.stage_changed_at,
  (select count(*) from public.entry_sponsors p where p.proposal_id = e.id)::integer as sponsor_count,
  ps.in_core,
  (select jsonb_build_object('id', t.id, 'name', t.name) from public.tools t where t.id = e.tool_id) as tool,
  e.page_url,
  e.published_version_no, e.published_at
from public.proposals e
left join public.proposal_schema ps on ps.proposal_id = e.id
cross join lateral (select private.proposal_shown(e) as c offset 0) s
where not e.hidden and private.proposal_visible(e.id, e.stage, e.added_by);

create or replace view public.use_cases_shown with (security_invoker = false, security_barrier = true) as
select
  u.id, s.c ->> 'title' as title, s.c ->> 'goal' as goal, s.c ->> 'gap' as gap, s.c ->> 'field' as field, s.c ->> 'author_name' as author_name,
  u.created_at, (s.c ->> 'updated_at')::timestamptz as updated_at,
  (select count(*) from public.supports p
    where p.use_case_id = u.id and p.version_no = (s.c ->> 'version_no')::integer)::integer as support_count,
  (select count(*) from public.comments c where c.use_case_id = u.id and not c.hidden)::integer as comment_count,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', h.id, 'name', h.c ->> 'name', 'page_url', h.page_url, 'status', h.status,
             'rows', coalesce((
               select jsonb_agg(jsonb_build_object('id', r.v -> 'id', 'name', r.v -> 'name') order by r.n)
                 from jsonb_array_elements(h.c -> 'rows') with ordinality r(v, n)
                where (r.v ->> 'id')::uuid = any (h.row_ids)), '[]'::jsonb))
           order by h.c ->> 'name', h.id)
      from (select distinct on (e.id) e.id, e.page_url, l.row_ids, st.status, private.proposal_shown(e) as c
              from public.coverage_links l
              join public.proposals e on e.id = l.proposal_id
              cross join lateral (select private.coverage_status(l,
                                    private.entry_shown_version(e.id, null, e.stage, e.added_by, e.version_no, e.published_version_no),
                                    (s.c ->> 'version_no')::integer) as status offset 0) st
             where l.use_case_id = u.id and not e.hidden and private.proposal_visible(e.id, e.stage, e.added_by)
               and st.status is not null
             order by e.id, l.proposal_from desc, l.use_case_from desc) h
  ), '[]'::jsonb) as proposals,
  (select count(*) from public.supports p
    where p.use_case_id = u.id and p.version_no <> (s.c ->> 'version_no')::integer)::integer as earlier_support_count,
  (s.c ->> 'version_no')::integer as version_no,
  u.stage, u.stage_reason,
  (select d.id from public.use_cases d
    where d.id = u.duplicate_of and not d.hidden and private.use_case_visible(d.id, d.stage, d.added_by)) as duplicate_of,
  u.stage_changed_at,
  (select count(*) from public.entry_sponsors p where p.use_case_id = u.id)::integer as sponsor_count,
  u.page_url,
  u.published_version_no, u.published_at
from public.use_cases u
cross join lateral (select private.use_case_shown(u) as c offset 0) s
where not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by);

-- The map: the use case's title, goal and gap from the version the visitor sees; the map's own columns as
-- they are.
create or replace view public.use_case_map with (security_invoker = false, security_barrier = true) as
select
  u.id, s.c ->> 'title' as title, u.level, u.composition_type, u.horizon, u.novelty, u.narrative, u.current_practice, u.mira_practice, u.benefit_to_persona, u.virality_point, u.source,
  coalesce((select jsonb_agg(j.persona_id order by j.persona_id) from public.use_case_primary_persona j
             where j.use_case_id = u.id), '[]'::jsonb) as primary_persona,
  coalesce((select jsonb_agg(j.persona_id order by j.persona_id) from public.use_case_counterpart_personas j
             where j.use_case_id = u.id), '[]'::jsonb) as counterpart_personas,
  coalesce((select jsonb_agg(j.persona_id order by j.persona_id) from public.use_case_also_used_by j
             where j.use_case_id = u.id), '[]'::jsonb) as also_used_by,
  coalesce((select jsonb_agg(j.composed_of_id order by j.position, j.composed_of_id)
              from public.use_case_composed_of j join public.use_cases c on c.id = j.composed_of_id
             where j.use_case_id = u.id and not c.hidden and private.use_case_visible(c.id, c.stage, c.added_by)), '[]'::jsonb) as composed_of,
  coalesce((select jsonb_agg(j.process_id order by j.process_id) from public.use_case_processes j
             where j.use_case_id = u.id), '[]'::jsonb) as processes,
  coalesce((select jsonb_agg(j.depends_on_id order by j.depends_on_id)
              from public.use_case_depends_on j join public.use_cases c on c.id = j.depends_on_id
             where j.use_case_id = u.id and not c.hidden and private.use_case_visible(c.id, c.stage, c.added_by)), '[]'::jsonb) as depends_on,
  (select count(*) from public.proposal_use_cases l join public.proposals p on p.id = l.proposal_id
    where l.use_case_id = u.id and p.has_tool and p.status = 'in_use' and not p.hidden and p.stage not in ('rejected', 'duplicate'))::integer as tools_now,
  not c.covered as gap,
  u.stage, u.stage_reason,
  (select d.id from public.use_cases d
    where d.id = u.duplicate_of and not d.hidden and private.use_case_visible(d.id, d.stage, d.added_by)) as duplicate_of,
  (select count(*) from public.entry_sponsors p where p.use_case_id = u.id)::integer as sponsor_count,
  s.c ->> 'goal' as goal, s.c ->> 'gap' as gap_text, (s.c ->> 'version_no')::integer as version_no, u.page_url,
  c.covered, c.parts, c.parts_covered,
  u.published_version_no, u.published_at
from public.use_cases u
cross join lateral private.use_case_coverage(u.id) c
cross join lateral (select private.use_case_shown(u) as c offset 0) s
where not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by);

revoke all on public.proposals_shown, public.use_cases_shown, public.use_case_map from public, anon, authenticated;
grant select on public.proposals_shown, public.use_cases_shown, public.use_case_map to anon, authenticated;
