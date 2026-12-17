-- The lifecycle of the proposals page's entries, use cases and proposals alike: where an entry stands,
-- apart from whether it is hidden.
--
-- Stages:
-- - draft:     still being written. Seen by its owner and the admins; by all members once its owner
--              shares it with them, or once a member sponsors it. A draft proposal may leave its kinds
--              (schema, tool, convention) unticked; every other proposal holds at least one.
-- - proposed:  submitted for the group to consider; what the page's forms make, as before. Seen by everyone.
-- - endorsed:  the group endorses it. Seen by everyone.
--              An endorsed proposal that holds a schema says whether that schema goes into the core
--              (proposal_schema.in_core true) or stays an endorsed extension (false); in_core is null
--              until then. Whether a use case needs the core, an extension, a tool or a convention is not
--              stored on it: it follows from the proposals that cover it.
-- - rejected:  considered and declined, with a reason. Seen by everyone; pages show these on their own.
-- - duplicate: the same as another entry of its kind (duplicate_of). Seen by everyone; pages show these
--              on their own.
--
-- Apart from its stage, an entry may have a page written by hand on the site (page_url), at any stage;
-- an admin sets it with set_entry_page. A use case and a proposal may share a page (the pages under
-- /use-cases/ describe both), but nothing here assumes they do.
--
-- Who moves an entry:
-- - draft → proposed: whoever may edit it (its owner, its edit key, an admin).
-- - proposed → draft: its owner or an admin (a draft is seen through its owner, so a key alone is not enough).
-- - anything else: admins. Endorsing commits the group (and in_core the core schema), so this is where a
--   group decision (member votes) would come in later.
-- Each move is logged (entry_stage_changes, read by members). A move is not a change of content: it
-- makes no version and leaves updated_at alone.
--
-- Sharing and sponsoring are two things:
-- - Sharing (shared_with_members) only says who sees a draft: its owner or an admin shares it with all
--   members, or stops sharing it. A member who adds a use case draft directly may share it at once.
-- - Sponsoring is vouching: any member can sponsor a draft or a proposal they can see, except its owner.
--   A sponsored proposal is "under consideration"; a sponsored draft is seen by all members, shared or not
--   (so the imported map drafts need only a sponsor).
--
-- A proposal's tool: a proposal that holds a tool may name it in the adoption map's tools (tool_id, added
-- by the map). Members set it directly, as they set the map's other columns; unticking the tool clears it.
-- The map's own proposals (its tool coverage) are drafts, like its use cases, until a member sponsors them.
--
-- What does not change: hidden stays the admins' moderation flag, apart from the stage (hidden means
-- "does not belong here"; rejected means "considered and declined"). Versions, thumbs up, comments, edit
-- keys and owners work as before, on the entries the visitor can see. The views keep their columns, in
-- the same order, and add the lifecycle's at the end.
--
-- The adoption map's imported use cases become drafts. They are seen by admins only until a member
-- sponsors them: once this has run, an admin runs, in the SQL editor,
--   select private.sponsor_map_drafts('<the sponsoring member''s user_id>');

-- Stage ---------------------------------------------------------------------------------------------

alter table public.use_cases
  add column stage text not null default 'proposed'
    check (stage in ('draft', 'proposed', 'endorsed', 'rejected', 'duplicate')),
  add column stage_reason text check (char_length(stage_reason) <= 2000),
  add column duplicate_of uuid references public.use_cases (id) on delete set null,
  add column stage_changed_at timestamptz,
  add column shared_with_members boolean not null default false,
  -- The member who added it, when one did: so that they see their new draft before its owner is recorded
  -- (an insert returns the row before the trigger that records the owner has run).
  add column added_by uuid default private.current_member_id() references public.members (user_id) on delete set null,
  -- The use case's page on the site, written by hand: a path on the site or an https:// address.
  add column page_url text
    check (char_length(page_url) <= 500 and page_url !~ '^//' and page_url ~ '^(https://|/)[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$'),
  add constraint use_cases_duplicate_of_check
    check (duplicate_of is null or (stage = 'duplicate' and duplicate_of <> id));

comment on column public.use_cases.stage is 'draft, proposed, endorsed, rejected (with stage_reason), or duplicate (of duplicate_of).';
comment on column public.use_cases.page_url is 'Its page on the site, written by hand, if it has one; at any stage. Set with set_entry_page.';

create index use_cases_stage_idx on public.use_cases (stage);
create index use_cases_duplicate_of_idx on public.use_cases (duplicate_of);

alter table public.proposals
  add column stage text not null default 'proposed'
    check (stage in ('draft', 'proposed', 'endorsed', 'rejected', 'duplicate')),
  add column stage_reason text check (char_length(stage_reason) <= 2000),
  add column duplicate_of uuid references public.proposals (id) on delete set null,
  add column stage_changed_at timestamptz,
  add column shared_with_members boolean not null default false,
  add column added_by uuid default private.current_member_id() references public.members (user_id) on delete set null,
  -- The proposal's page on the site, written by hand; it may be the page of a use case it covers.
  add column page_url text
    check (char_length(page_url) <= 500 and page_url !~ '^//' and page_url ~ '^(https://|/)[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$'),
  add constraint proposals_duplicate_of_check
    check (duplicate_of is null or (stage = 'duplicate' and duplicate_of <> id)),
  add constraint proposals_tool_id_check
    check (tool_id is null or has_tool);

comment on column public.proposals.stage is 'draft, proposed, endorsed (in_core on proposal_schema says core or extension), rejected (with stage_reason), or duplicate (of duplicate_of).';
comment on column public.proposals.page_url is 'Its page on the site, written by hand, if it has one; at any stage. Set with set_entry_page.';

create index proposals_stage_idx on public.proposals (stage);
create index proposals_duplicate_of_idx on public.proposals (duplicate_of);

-- Whether an endorsed proposal's schema goes into the core (true) or stays an extension (false); null
-- until the proposal is endorsed. set_entry_stage keeps it so.
alter table public.proposal_schema add column in_core boolean;
comment on column public.proposal_schema.in_core is 'Set when the proposal is endorsed: true, the schema goes into the core; false, it stays an endorsed extension. Null before.';

-- A draft may leave its kinds unticked; leaving draft needs one. Unticking the tool clears tool_id, and a
-- tool can be named only on a proposal that holds one.
create or replace function private.proposals_check_kinds() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if not new.has_tool then
    if tg_op = 'UPDATE' and new.tool_id is not null and new.tool_id is distinct from old.tool_id then
      raise exception 'Tick “Tool” on the proposal before naming its tool.';
    end if;
    new.tool_id := null;
  end if;
  if new.stage <> 'draft' and not (new.has_schema or new.has_tool or new.has_convention) then
    raise exception 'Say what the proposal holds: a schema, a tool, a convention, or several.';
  end if;
  return new;
end;
$$;
drop trigger proposals_check_kinds on public.proposals;
create trigger proposals_check_kinds before insert or update of has_schema, has_tool, has_convention, stage, tool_id
  on public.proposals for each row execute function private.proposals_check_kinds();

-- Sponsors and stage changes, for either kind of entry (one of the two ids, as for thumbs up).
create table public.entry_sponsors (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid references public.proposals (id) on delete cascade,
  use_case_id uuid references public.use_cases (id) on delete cascade,
  member_id uuid not null references public.members (user_id) on delete cascade,
  created_at timestamptz not null default now(),
  check (num_nonnulls(proposal_id, use_case_id) = 1),
  unique (proposal_id, member_id),
  unique (use_case_id, member_id)
);
create index entry_sponsors_member_idx on public.entry_sponsors (member_id);

create table public.entry_stage_changes (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid references public.proposals (id) on delete cascade,
  use_case_id uuid references public.use_cases (id) on delete cascade,
  from_stage text not null,
  to_stage text not null,
  reason text,
  duplicate_of uuid,                -- of the same kind as the entry; kept as it was when the move was made
  in_core boolean,
  changed_by uuid references public.members (user_id) on delete set null,   -- null: by an edit key
  changed_at timestamptz not null default now(),
  check (num_nonnulls(proposal_id, use_case_id) = 1)
);
create index entry_stage_changes_proposal_idx on public.entry_stage_changes (proposal_id, changed_at);
create index entry_stage_changes_use_case_idx on public.entry_stage_changes (use_case_id, changed_at);

-- The imported map use cases and proposals are drafts.
update public.use_cases set stage = 'draft' where author_name = 'MIRA adoption map';
update public.proposals set stage = 'draft' where author_name = 'MIRA adoption map';

-- Who sees an entry --------------------------------------------------------------------------------------
-- Leaves hidden to the callers, which treat it as before (the views leave hidden entries out for
-- everyone; the use_cases policy lets admins read them).

create function private.entry_visible(p_proposal_id uuid, p_use_case_id uuid, p_stage text, p_added_by uuid,
                                      p_shared boolean)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select p_stage <> 'draft'
      or coalesce(private.is_library_admin(), false)
      or exists (select 1 from private.entry_owners o
                  where (o.proposal_id = p_proposal_id or o.use_case_id = p_use_case_id)
                    and o.owner_id = private.current_member_id())
      or (not exists (select 1 from private.entry_owners o
                       where o.proposal_id = p_proposal_id or o.use_case_id = p_use_case_id)
          and p_added_by = private.current_member_id())
      or (coalesce(private.is_member(), false)
          and (p_shared or exists (select 1 from public.entry_sponsors s
                                    where s.proposal_id = p_proposal_id or s.use_case_id = p_use_case_id)));
$$;

create function private.use_case_visible(p_id uuid, p_stage text, p_added_by uuid, p_shared boolean)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select private.entry_visible(null, p_id, p_stage, p_added_by, p_shared);
$$;

create function private.proposal_visible(p_id uuid, p_stage text, p_added_by uuid, p_shared boolean)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select private.entry_visible(p_id, null, p_stage, p_added_by, p_shared);
$$;

-- The same for an entry by id (one of the two), hidden ones left to admins.
create function private.may_see_entry(p_proposal_id uuid, p_use_case_id uuid)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.proposals e
                  where e.id = p_proposal_id
                    and (not e.hidden or coalesce(private.is_library_admin(), false))
                    and private.proposal_visible(e.id, e.stage, e.added_by, e.shared_with_members))
      or exists (select 1 from public.use_cases u
                  where u.id = p_use_case_id
                    and (not u.hidden or coalesce(private.is_library_admin(), false))
                    and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members));
$$;

revoke execute on function private.entry_visible, private.use_case_visible, private.proposal_visible,
  private.may_see_entry from public, anon, authenticated;
-- The views call these with the visitor's rights, so signed-out visitors need them too.
grant execute on function private.entry_visible, private.use_case_visible, private.proposal_visible
  to anon, authenticated;
grant execute on function private.may_see_entry to authenticated;

-- Thumbs up and comments: only on an entry the visitor can see.
create or replace function private.proposals_page_target(p_proposal_id uuid, p_use_case_id uuid)
  returns void
  language plpgsql stable set search_path = ''
as $$
begin
  if num_nonnulls(p_proposal_id, p_use_case_id) <> 1 then
    raise exception 'Choose one entry.';
  end if;
  if p_proposal_id is not null
     and not exists (select 1 from public.proposals
                      where id = p_proposal_id and not hidden and private.proposal_visible(id, stage, added_by, shared_with_members)) then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
  if p_use_case_id is not null
     and not exists (select 1 from public.use_cases
                      where id = p_use_case_id and not hidden and private.use_case_visible(id, stage, added_by, shared_with_members)) then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
end;
$$;

-- Members read the use cases they can see (admins also the hidden ones), and change the map's columns of
-- those. They may add drafts and proposals directly; the stage changes only through set_entry_stage.
-- Members read the proposals they can see in the same way, and change the map's columns of those
-- (tool_id, helps_role). Everything else about a proposal goes through the page's functions.
drop policy "Members can read" on public.use_cases;
create policy "Members can read" on public.use_cases for select to authenticated
  using ((select private.is_member())
         and (not hidden or (select private.is_library_admin()))
         and private.use_case_visible(id, stage, added_by, shared_with_members));
drop policy "Members can change the map" on public.use_cases;
create policy "Members can change the map" on public.use_cases for update to authenticated
  using ((select private.is_member())
         and (not hidden or (select private.is_library_admin()))
         and private.use_case_visible(id, stage, added_by, shared_with_members))
  with check ((select private.is_member()));
grant insert (stage, shared_with_members) on public.use_cases to authenticated;
drop policy "Members can read" on public.proposals;
create policy "Members can read" on public.proposals for select to authenticated
  using ((select private.is_member())
         and (not hidden or (select private.is_library_admin()))
         and private.proposal_visible(id, stage, added_by, shared_with_members));
drop policy "Members can change the map" on public.proposals;
create policy "Members can change the map" on public.proposals for update to authenticated
  using ((select private.is_member())
         and (not hidden or (select private.is_library_admin()))
         and private.proposal_visible(id, stage, added_by, shared_with_members))
  with check ((select private.is_member()));

create function private.use_cases_check_new_stage() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' and new.stage not in ('draft', 'proposed') then
    raise exception 'A new use case is a draft or a proposal.';
  end if;
  return new;
end;
$$;
revoke execute on function private.use_cases_check_new_stage() from public, anon, authenticated;
create trigger use_cases_check_new_stage before insert on public.use_cases
  for each row execute function private.use_cases_check_new_stage();

-- Sponsors and stage changes: members read those of the entries they can see; writes go through the
-- functions below.
alter table public.entry_sponsors enable row level security;
alter table public.entry_stage_changes enable row level security;
revoke all on public.entry_sponsors, public.entry_stage_changes from public, anon, authenticated;
grant select on public.entry_sponsors, public.entry_stage_changes to authenticated;
create policy "Members can read" on public.entry_sponsors for select to authenticated
  using ((select private.is_member()) and private.may_see_entry(proposal_id, use_case_id));
create policy "Members can read" on public.entry_stage_changes for select to authenticated
  using ((select private.is_member()) and private.may_see_entry(proposal_id, use_case_id));

-- Moving an entry -------------------------------------------------------------------------------------

-- p_kind: 'proposal' or 'use_case'. p_in_core: when endorsing a proposal that holds a schema, whether the
-- schema goes into the core (required then, refused otherwise). The entry's page is set apart, with
-- set_entry_page.
create function public.set_entry_stage(
  p_kind text,
  p_id uuid,
  p_stage text,
  p_reason text default null,
  p_duplicate_of uuid default null,
  p_in_core boolean default null,
  p_edit_key text default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin boolean := coalesce(private.is_library_admin(), false);
  v_me uuid := private.current_member_id();
  v_proposal uuid;
  v_use_case uuid;
  v_from text;
  v_hidden boolean;
  v_has_schema boolean := false;
  v_reason text;
  v_dup uuid;
  v_in_core boolean;
begin
  if p_kind = 'proposal' then
    v_proposal := p_id;
  elsif p_kind = 'use_case' then
    v_use_case := p_id;
  else
    raise exception 'Unknown kind of entry.';
  end if;
  -- The rights come first, so that without them a hidden entry, a draft and a missing one look the same.
  if not private.proposals_page_may_edit(v_proposal, v_use_case, p_edit_key) then
    raise exception 'This browser cannot change that entry.';
  end if;
  if v_proposal is not null then
    select stage, hidden, has_schema into v_from, v_hidden, v_has_schema
      from public.proposals where id = p_id for update;
  else
    select stage, hidden into v_from, v_hidden from public.use_cases where id = p_id for update;
  end if;
  if not found then
    raise exception 'That entry does not exist.';
  end if;
  if v_hidden and not v_admin then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
  if p_stage is null or p_stage not in ('draft', 'proposed', 'endorsed', 'rejected', 'duplicate') then
    raise exception 'Unknown stage.';
  end if;
  if not v_admin then
    if not ((v_from = 'draft' and p_stage = 'proposed') or (v_from = 'proposed' and p_stage = 'draft')) then
      raise exception 'Only admins can endorse, reject or mark a duplicate, or move an entry back from there.';
    end if;
    if p_stage = 'draft' and not exists (select 1 from private.entry_owners o
                                         where (o.proposal_id = v_proposal or o.use_case_id = v_use_case)
                                           and o.owner_id = v_me) then
      raise exception 'Only the entry''s owner can take it back to draft.';
    end if;
    perform private.proposals_page_limit('content', 1);
  end if;
  v_reason := private.proposals_page_text(p_reason, 'Reason', 2000, p_stage = 'rejected');
  if p_stage = 'duplicate' then
    if p_duplicate_of is null then
      raise exception 'Say which entry it duplicates.';
    end if;
    if v_proposal is not null then
      select e.id into v_dup from public.proposals e
       where e.id = p_duplicate_of and e.id <> p_id and not e.hidden and e.stage <> 'duplicate';
    else
      select u.id into v_dup from public.use_cases u
       where u.id = p_duplicate_of and u.id <> p_id and not u.hidden and u.stage <> 'duplicate';
    end if;
    if v_dup is null then
      raise exception 'That entry cannot be the original: pick one of the same kind that is listed and is not itself a duplicate.';
    end if;
  end if;
  if p_in_core is not null and not (p_stage = 'endorsed' and v_has_schema) then
    raise exception 'Only a proposal endorsed with a schema goes into the core or stays an extension.';
  end if;
  if p_stage = 'endorsed' and v_has_schema then
    if p_in_core is null then
      raise exception 'Say whether the schema goes into the core or stays an extension.';
    end if;
    v_in_core := p_in_core;
  end if;

  if v_proposal is not null then
    update public.proposals
       set stage = p_stage, stage_reason = v_reason, duplicate_of = v_dup, stage_changed_at = now()
     where id = p_id;
    update public.proposal_schema set in_core = v_in_core where proposal_id = p_id;
  else
    update public.use_cases
       set stage = p_stage, stage_reason = v_reason, duplicate_of = v_dup, stage_changed_at = now()
     where id = p_id;
  end if;
  insert into public.entry_stage_changes (proposal_id, use_case_id, from_stage, to_stage, reason, duplicate_of,
                                          in_core, changed_by)
  values (v_proposal, v_use_case, v_from, p_stage, v_reason, v_dup, v_in_core, v_me);
  return jsonb_build_object('id', p_id, 'stage', p_stage, 'from', v_from, 'in_core', v_in_core);
end;
$$;

-- Share a draft with all members (p_on true), or stop sharing it, as its owner or an admin.
create function public.share_entry(p_kind text, p_id uuid, p_on boolean)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_ext uuid;
  v_uc uuid;
begin
  if p_on is null then
    raise exception 'Say whether to share or not.';
  end if;
  select o_proposal_id, o_use_case_id into v_ext, v_uc from private.entry_owner_target(p_kind, p_id);
  if not (coalesce(private.is_library_admin(), false)
          or exists (select 1 from private.entry_owners o
                      where (o.proposal_id = v_ext or o.use_case_id = v_uc)
                        and o.owner_id = private.current_member_id())) then
    raise exception 'Only the entry''s owner or an admin can share it.';
  end if;
  if v_ext is not null then
    update public.proposals set shared_with_members = p_on where id = p_id;
  else
    update public.use_cases set shared_with_members = p_on where id = p_id;
  end if;
  return jsonb_build_object('id', p_id, 'shared_with_members', p_on);
end;
$$;

-- Sponsor an entry (p_on true), or stop sponsoring it (false), as the signed-in member.
create function public.sponsor_entry(p_kind text, p_id uuid, p_on boolean)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_me uuid := private.current_member_id();
  v_ext uuid;
  v_uc uuid;
  v_stage text;
begin
  if v_me is null then
    raise exception 'Sign in as a member to sponsor an entry.';
  end if;
  if p_on is null then
    raise exception 'Say whether to sponsor or not.';
  end if;
  if p_kind = 'proposal' then
    v_ext := p_id;
  elsif p_kind = 'use_case' then
    v_uc := p_id;
  else
    raise exception 'Unknown kind of entry.';
  end if;
  if not private.may_see_entry(v_ext, v_uc) then
    raise exception 'That entry does not exist.';
  end if;
  if p_on then
    select coalesce((select stage from public.proposals where id = v_ext),
                    (select stage from public.use_cases where id = v_uc)) into v_stage;
    if v_stage not in ('draft', 'proposed') then
      raise exception 'Only drafts and proposals can be sponsored.';
    end if;
    if exists (select 1 from private.entry_owners o
                where (o.proposal_id = v_ext or o.use_case_id = v_uc) and o.owner_id = v_me) then
      raise exception 'You cannot sponsor your own entry; ask another member.';
    end if;
    insert into public.entry_sponsors (proposal_id, use_case_id, member_id) values (v_ext, v_uc, v_me)
    on conflict do nothing;
  else
    delete from public.entry_sponsors
     where (proposal_id = v_ext or use_case_id = v_uc) and member_id = v_me;
  end if;
  return jsonb_build_object('id', p_id, 'sponsored', p_on,
    'sponsor_count', (select count(*) from public.entry_sponsors where proposal_id = v_ext or use_case_id = v_uc));
end;
$$;

-- For an admin, in the SQL editor: p_member sponsors every imported map draft (use case or proposal) that
-- has no sponsor yet. Returns how many it sponsored.
create function private.sponsor_map_drafts(p_member uuid)
  returns integer
  language plpgsql volatile set search_path = ''
as $$
declare
  v_member uuid;
  v_count integer;
begin
  select coalesce(m.alias_of, m.user_id) into v_member from public.members m where m.user_id = p_member;
  if v_member is null then
    raise exception 'That person is not a member.';
  end if;
  insert into public.entry_sponsors (use_case_id, member_id)
  select u.id, v_member from public.use_cases u
   where u.author_name = 'MIRA adoption map' and u.stage = 'draft'
     and not exists (select 1 from public.entry_sponsors s where s.use_case_id = u.id);
  get diagnostics v_count = row_count;
  insert into public.entry_sponsors (proposal_id, member_id)
  select e.id, v_member from public.proposals e
   where e.author_name = 'MIRA adoption map' and e.stage = 'draft'
     and not exists (select 1 from public.entry_sponsors s where s.proposal_id = e.id);
  return v_count;
end;
$$;

-- Name an entry's page on the site, written by hand (a path starting with a single /, or an https:// address), or
-- clear it with null. Admins only: a page is written and published through the site's repository.
create function public.set_entry_page(p_kind text, p_id uuid, p_page_url text)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_page text;
begin
  if not coalesce(private.is_library_admin(), false) then
    raise exception 'Only admins can name an entry''s page.';
  end if;
  if p_kind not in ('proposal', 'use_case') or p_kind is null then
    raise exception 'Unknown kind of entry.';
  end if;
  v_page := private.proposals_page_text(p_page_url, 'Page', 500, false);
  if v_page is not null and (v_page ~ '^//' or v_page !~ '^(https://|/)[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$') then
    raise exception '“Page” must be a path on this site, starting with /, or an https:// address.';
  end if;
  if p_kind = 'proposal' then
    update public.proposals set page_url = v_page where id = p_id;
  else
    update public.use_cases set page_url = v_page where id = p_id;
  end if;
  if not found then
    raise exception 'That entry does not exist.';
  end if;
  return jsonb_build_object('id', p_id, 'page_url', v_page);
end;
$$;

revoke execute on function public.set_entry_stage, public.set_entry_page, public.share_entry, public.sponsor_entry,
  private.sponsor_map_drafts
  from public, anon, authenticated;
grant execute on function public.set_entry_stage to anon, authenticated;
grant execute on function public.set_entry_page to authenticated;
grant execute on function public.share_entry, public.sponsor_entry to authenticated;

-- What visitors read ------------------------------------------------------------------------------------
-- The views keep their columns and order, add the lifecycle's at the end, and leave out the entries the
-- visitor cannot see. They stay owner-rights views with security_barrier; auth.uid() is still the
-- visitor's inside them, so a member also sees the shared and sponsored drafts, and an owner their own.

create or replace view public.proposals_shown with (security_invoker = false, security_barrier = true) as
select
  e.id, e.name, e.also_known_as, e.purpose, e.field, e.status, e.has_schema, e.has_tool, e.has_convention,
  ps.written_as, ps.repository, ps.branch, ps.pull_request, ps.commit, e.version,
  e.compared_against, e.core_relation, e.contact, e.author_name, e.created_at, e.updated_at,
  (select count(*) from public.supports s where s.proposal_id = e.id and s.version_no = e.version_no)::integer as support_count,
  (select count(*) from public.comments c where c.proposal_id = e.id and not c.hidden)::integer as comment_count,
  coalesce((
    select jsonb_agg(jsonb_build_object('label', k.label, 'url', k.url) order by k.sort_order)
      from public.proposal_links k
     where k.proposal_id = e.id
  ), '[]'::jsonb) as links,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'name', r.name, 'kind', r.kind, 'standing', r.standing,
             'core_term', r.core_term, 'note', r.note,
             'use_cases', coalesce((
               select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title) order by u.created_at, u.id)
                 from public.use_case_rows p
                 join public.use_cases u on u.id = p.use_case_id
                where p.proposal_id = r.proposal_id and p.row_id = r.id   -- both, so use_case_rows_row_idx applies
                  and not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members)), '[]'::jsonb))
           order by r.sort_order)
      from public.proposal_rows r
     where r.proposal_id = e.id
  ), '[]'::jsonb) as rows,
  coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'page_url', u.page_url) order by u.created_at, u.id)
      from public.proposal_use_cases l
      cross join lateral (select u.id, u.title, u.created_at, u.page_url from public.use_cases u
                           where u.id = l.use_case_id and not u.hidden
                             and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members) offset 0) u
     where l.proposal_id = e.id
  ), '[]'::jsonb) as use_cases,
  (select count(*) from public.supports s where s.proposal_id = e.id and s.version_no <> e.version_no)::integer as earlier_support_count,
  e.version_no,
  e.stage, e.stage_reason,
  (select d.id from public.proposals d
    where d.id = e.duplicate_of and not d.hidden and private.proposal_visible(d.id, d.stage, d.added_by, d.shared_with_members)) as duplicate_of,
  e.stage_changed_at,
  (select count(*) from public.entry_sponsors s where s.proposal_id = e.id)::integer as sponsor_count,
  e.shared_with_members,
  ps.in_core,
  (select jsonb_build_object('id', t.id, 'name', t.name) from public.tools t where t.id = e.tool_id) as tool,
  e.page_url
from public.proposals e
left join public.proposal_schema ps on ps.proposal_id = e.id
where not e.hidden and private.proposal_visible(e.id, e.stage, e.added_by, e.shared_with_members);

create or replace view public.use_cases_shown with (security_invoker = false, security_barrier = true) as
select
  u.id, u.title, u.goal, u.gap, u.field, u.author_name, u.created_at, u.updated_at,
  (select count(*) from public.supports s where s.use_case_id = u.id and s.version_no = u.version_no)::integer as support_count,
  (select count(*) from public.comments c where c.use_case_id = u.id and not c.hidden)::integer as comment_count,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'name', e.name, 'page_url', e.page_url,
             'rows', coalesce((
               select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.sort_order)
                 from public.use_case_rows p
                 join public.proposal_rows r on r.id = p.row_id
                where p.use_case_id = u.id and p.proposal_id = e.id), '[]'::jsonb))
           order by e.name, e.id)
      from public.proposal_use_cases l
      cross join lateral (select e.id, e.name, e.page_url from public.proposals e
                           where e.id = l.proposal_id and not e.hidden
                             and private.proposal_visible(e.id, e.stage, e.added_by, e.shared_with_members) offset 0) e
     where l.use_case_id = u.id
  ), '[]'::jsonb) as proposals,
  (select count(*) from public.supports s where s.use_case_id = u.id and s.version_no <> u.version_no)::integer as earlier_support_count,
  u.version_no,
  u.stage, u.stage_reason,
  (select d.id from public.use_cases d
    where d.id = u.duplicate_of and not d.hidden and private.use_case_visible(d.id, d.stage, d.added_by, d.shared_with_members)) as duplicate_of,
  u.stage_changed_at,
  (select count(*) from public.entry_sponsors s where s.use_case_id = u.id)::integer as sponsor_count,
  u.shared_with_members,
  u.page_url
from public.use_cases u
where not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members);

create or replace view public.comments_shown with (security_invoker = false, security_barrier = true) as
select c.id, c.proposal_id, c.use_case_id, c.body, c.author_name, c.created_at, c.updated_at
from public.comments c
where not c.hidden
  and (c.proposal_id is null or exists (select 1 from public.proposals e where e.id = c.proposal_id and not e.hidden
                                                                         and private.proposal_visible(e.id, e.stage, e.added_by, e.shared_with_members)))
  and (c.use_case_id is null or exists (select 1 from public.use_cases u where u.id = c.use_case_id and not u.hidden
                                                                          and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members)));

-- The map: the same rule, for the use cases and for the ones they link to.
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
  not exists (select 1 from public.proposal_use_cases l join public.proposals p on p.id = l.proposal_id
               where l.use_case_id = u.id and p.has_tool and p.status = 'in_use' and not p.hidden and p.stage not in ('rejected', 'duplicate')) as gap,
  u.stage, u.stage_reason,
  (select d.id from public.use_cases d
    where d.id = u.duplicate_of and not d.hidden and private.use_case_visible(d.id, d.stage, d.added_by, d.shared_with_members)) as duplicate_of,
  (select count(*) from public.entry_sponsors s where s.use_case_id = u.id)::integer as sponsor_count,
  u.goal, u.gap as gap_text, u.version_no, u.shared_with_members, u.page_url
from public.use_cases u
where not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members);

-- Processes: proposals that were rejected or are duplicates no longer count.
create or replace view public.process_status with (security_invoker = false, security_barrier = true) as
select pr.id, pr.name,
       count(p.id)::integer as tools_now,
       count(p.id) = 0 as gap
  from public.processes pr
  left join public.proposal_processes pp on pp.process_id = pr.id
  left join public.proposals p on p.id = pp.proposal_id and p.has_tool and p.status = 'in_use' and not p.hidden and p.stage not in ('rejected', 'duplicate')
 group by pr.id;

create or replace view public.entries_by_members with (security_invoker = false, security_barrier = true) as
select 'proposal'::text as kind, o.proposal_id as id
  from private.entry_owners o join public.proposals e on e.id = o.proposal_id
 where not e.hidden and private.proposal_visible(e.id, e.stage, e.added_by, e.shared_with_members)
union all
select 'use_case', o.use_case_id
  from private.entry_owners o join public.use_cases u on u.id = o.use_case_id
 where not u.hidden and private.use_case_visible(u.id, u.stage, u.added_by, u.shared_with_members);

-- The same rights on the views as before.
revoke all on public.proposals_shown, public.use_cases_shown, public.comments_shown, public.use_case_map,
  public.process_status, public.entries_by_members from public, anon, authenticated;
grant select on public.proposals_shown, public.use_cases_shown, public.comments_shown, public.use_case_map,
  public.process_status, public.entries_by_members to anon, authenticated;
