-- Coverage links: that a proposal covers a use case, with the versions of each side it holds for.
--
-- The current links stay where they are: proposal_use_cases (a proposal covers a use case) and
-- use_case_rows (through which of the proposal's rows). They are what the forms write and what coverage
-- and gaps count. coverage_links keeps their history, as periods:
--
-- - A period names the proposal, the use case and the rows, and for each side the version it holds from
--   and the version it is confirmed up to.
-- - A link the current versions of both sides fall within is confirmed. A link one side has changed since
--   is unconfirmed: it still counts as coverage, and the page can ask for it to be confirmed.
-- - Confirming moves both sides' confirmed versions up to the current ones. The editor of either side (its
--   owner, its edit key, an admin) may confirm, with confirm_coverage. Saving a use case confirms its links,
--   since its form shows them; saving a proposal does not, until its form shows them too.
-- - Ending a link closes its period at the current versions: "no longer holds". The use case's form ends a
--   link by unpicking the proposal; the editor of either side may also end one with end_coverage. A change
--   of rows closes the period as superseded and opens a new one. A closed period still holds for the
--   versions it was confirmed for, before those it was closed at.
-- - Whoever sees a version of each side sees the links that hold for those versions: the public, which
--   sees published versions, sees the links as they were published (20261217120000_entry_publishing.sql).
--   A link a save adds starts at the version that save made, so it reaches the public with that version.
--
-- The periods follow the current links by themselves: a trigger brings a use case's periods in line with
-- its current links when the transaction that changed them commits, after its version is counted.

create table public.coverage_links (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals (id) on delete cascade,
  use_case_id uuid not null references public.use_cases (id) on delete cascade,
  row_ids uuid[] not null default '{}',             -- sorted
  proposal_from integer not null check (proposal_from >= 1),
  proposal_to integer not null,
  use_case_from integer not null check (use_case_from >= 1),
  use_case_to integer not null,
  closed text check (closed in ('ended', 'superseded')),
  closed_at_proposal integer,                        -- the versions it was closed at
  closed_at_use_case integer,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz not null default now(),
  confirmed_by uuid references public.members (user_id) on delete set null,   -- null: by an edit key or the seed
  closed_at timestamptz,
  closed_by uuid references public.members (user_id) on delete set null,
  check (proposal_to >= proposal_from and use_case_to >= use_case_from),
  check ((closed is null) = (closed_at_proposal is null) and (closed is null) = (closed_at_use_case is null))
);
create unique index coverage_links_open_idx on public.coverage_links (proposal_id, use_case_id) where closed is null;
create index coverage_links_proposal_idx on public.coverage_links (proposal_id);
create index coverage_links_use_case_idx on public.coverage_links (use_case_id);

comment on table public.coverage_links is 'The history of proposal_use_cases and use_case_rows: each period of a link, with the versions of both sides it holds for. See 20261216140000_coverage_links.sql.';

-- Members read the periods of the entries they can see; writes go through the triggers and functions below.
alter table public.coverage_links enable row level security;
revoke all on public.coverage_links from public, anon, authenticated;
grant select on public.coverage_links to authenticated;
create policy "Members can read" on public.coverage_links for select to authenticated
  using ((select private.is_member()) and private.may_see_entry(proposal_id, null) and private.may_see_entry(null, use_case_id));

-- The links as they stand: every current link becomes a period from the current versions.
insert into public.coverage_links (proposal_id, use_case_id, row_ids, proposal_from, proposal_to, use_case_from, use_case_to,
                                   created_at, confirmed_at)
select l.proposal_id, l.use_case_id,
       coalesce((select array_agg(r.row_id order by r.row_id) from public.use_case_rows r
                  where r.use_case_id = l.use_case_id and r.proposal_id = l.proposal_id), '{}'),
       e.version_no, e.version_no, u.version_no, u.version_no, l.created_at, l.created_at
  from public.proposal_use_cases l
  join public.proposals e on e.id = l.proposal_id
  join public.use_cases u on u.id = l.use_case_id;

-- Whether a period holds for these versions of the proposal (p_vp) and the use case (p_vu): 'confirmed',
-- 'unconfirmed' (an open period that one side has moved past), or null.
create function private.coverage_status(l public.coverage_links, p_vp integer, p_vu integer)
  returns text
  language sql immutable set search_path = ''
as $$
  select case
    when p_vp is null or p_vu is null or p_vp < l.proposal_from or p_vu < l.use_case_from then null
    when l.closed is not null and p_vp >= l.closed_at_proposal and p_vu >= l.closed_at_use_case then null
    when p_vp <= l.proposal_to and p_vu <= l.use_case_to then 'confirmed'
    when l.closed is null then 'unconfirmed'
  end;
$$;
revoke execute on function private.coverage_status from public, anon, authenticated;
grant execute on function private.coverage_status to anon, authenticated;

-- Brings a use case's periods in line with its current links, at its and its proposals' current versions:
-- opens a period for a new link, closes the period of a link that is gone (ended) or whose rows changed
-- (superseded, and opens the new one). p_confirm: also confirm the periods of the links it keeps.
create function private.coverage_sync(p_use_case_id uuid, p_confirm boolean)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uv integer;
  v_me uuid := private.current_member_id();
  v_link record;
begin
  select version_no into v_uv from public.use_cases where id = p_use_case_id;
  if v_uv is null then
    return;   -- the use case is gone; its periods went with it
  end if;
  for v_link in
    select o.id as open_id, o.row_ids as open_rows, c.proposal_id as cur_proposal, c.rows as cur_rows,
           coalesce(c.proposal_id, o.proposal_id) as proposal_id, e.version_no as pv
      from (select l.proposal_id,
                   coalesce((select array_agg(r.row_id order by r.row_id) from public.use_case_rows r
                              where r.use_case_id = l.use_case_id and r.proposal_id = l.proposal_id), '{}') as rows
              from public.proposal_use_cases l where l.use_case_id = p_use_case_id) c
      full join (select * from public.coverage_links k where k.use_case_id = p_use_case_id and k.closed is null) o
        on o.proposal_id = c.proposal_id
      left join public.proposals e on e.id = coalesce(c.proposal_id, o.proposal_id)
  loop
    if v_link.cur_proposal is null or (v_link.open_id is not null and v_link.open_rows <> v_link.cur_rows) then
      update public.coverage_links
         set closed = case when v_link.cur_proposal is null then 'ended' else 'superseded' end,
             closed_at_proposal = v_link.pv, closed_at_use_case = v_uv, closed_at = now(), closed_by = v_me
       where id = v_link.open_id;
    end if;
    if v_link.cur_proposal is not null and (v_link.open_id is null or v_link.open_rows <> v_link.cur_rows) then
      insert into public.coverage_links (proposal_id, use_case_id, row_ids, proposal_from, proposal_to,
                                         use_case_from, use_case_to, confirmed_by)
      values (v_link.cur_proposal, p_use_case_id, v_link.cur_rows, v_link.pv, v_link.pv, v_uv, v_uv, v_me);
    elsif v_link.cur_proposal is not null and p_confirm then
      update public.coverage_links
         set proposal_to = v_link.pv, use_case_to = v_uv, confirmed_at = now(), confirmed_by = v_me
       where id = v_link.open_id and (proposal_to <> v_link.pv or use_case_to <> v_uv);
    end if;
  end loop;
end;
$$;

-- At commit: a use case whose links changed, or whose version did (its form showed its links), is synced.
create function private.coverage_links_changed() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'use_cases' then
    perform private.coverage_sync(new.id, true);
  elsif tg_op = 'DELETE' then
    perform private.coverage_sync(old.use_case_id, false);
  else
    perform private.coverage_sync(new.use_case_id, false);
  end if;
  return null;
end;
$$;
revoke execute on function private.coverage_sync, private.coverage_links_changed() from public, anon, authenticated;

create constraint trigger coverage_links_changed after insert or delete on public.proposal_use_cases
  deferrable initially deferred for each row execute function private.coverage_links_changed();
create constraint trigger coverage_links_changed after insert or delete on public.use_case_rows
  deferrable initially deferred for each row execute function private.coverage_links_changed();
create constraint trigger coverage_links_confirmed after update of version_no on public.use_cases
  deferrable initially deferred for each row execute function private.coverage_links_changed();

-- The link between a proposal and a use case, for an editor of either side; refuses otherwise. Returns the
-- open period's id.
create function private.coverage_target(p_proposal_id uuid, p_use_case_id uuid, p_edit_key text)
  returns uuid
  language plpgsql stable security definer set search_path = ''
as $$
declare
  v_admin boolean := coalesce(private.is_library_admin(), false);
  v_id uuid;
begin
  if p_proposal_id is null or p_use_case_id is null then
    raise exception 'Choose a proposal and a use case.';
  end if;
  if not (private.proposals_page_may_edit(p_proposal_id, null, p_edit_key)
          or private.proposals_page_may_edit(null, p_use_case_id, p_edit_key)) then
    raise exception 'This browser cannot change that link.';
  end if;
  if not v_admin and (exists (select 1 from public.proposals where id = p_proposal_id and hidden)
                      or exists (select 1 from public.use_cases where id = p_use_case_id and hidden)) then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
  select id into v_id from public.coverage_links
   where proposal_id = p_proposal_id and use_case_id = p_use_case_id and closed is null;
  if v_id is null then
    raise exception 'That proposal does not cover that use case.';
  end if;
  return v_id;
end;
$$;
revoke execute on function private.coverage_target from public, anon, authenticated;

-- Confirm that a link still holds for the current versions of both sides.
create function public.confirm_coverage(p_proposal_id uuid, p_use_case_id uuid, p_edit_key text default null)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid := private.coverage_target(p_proposal_id, p_use_case_id, p_edit_key);
  v_pv integer;
  v_uv integer;
begin
  if not coalesce(private.is_library_admin(), false) then
    perform private.proposals_page_limit('content', 1);
  end if;
  select version_no into v_pv from public.proposals where id = p_proposal_id;
  select version_no into v_uv from public.use_cases where id = p_use_case_id;
  update public.coverage_links
     set proposal_to = v_pv, use_case_to = v_uv, confirmed_at = now(), confirmed_by = private.current_member_id()
   where id = v_id;
  return jsonb_build_object('proposal_id', p_proposal_id, 'use_case_id', p_use_case_id,
                            'proposal_version', v_pv, 'use_case_version', v_uv);
end;
$$;

-- Say that a link no longer holds: the proposal no longer covers the use case, from the current versions.
create function public.end_coverage(p_proposal_id uuid, p_use_case_id uuid, p_edit_key text default null)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid := private.coverage_target(p_proposal_id, p_use_case_id, p_edit_key);
begin
  if not coalesce(private.is_library_admin(), false) then
    perform private.proposals_page_limit('content', 1);
  end if;
  -- Removing the current link closes its period (as ended) when the transaction commits.
  delete from public.proposal_use_cases where proposal_id = p_proposal_id and use_case_id = p_use_case_id;
  return jsonb_build_object('proposal_id', p_proposal_id, 'use_case_id', p_use_case_id, 'ended', true);
end;
$$;

revoke execute on function public.confirm_coverage, public.end_coverage from public, anon, authenticated;
grant execute on function public.confirm_coverage, public.end_coverage to anon, authenticated;
