-- Seminar admins: the people who manage the seminars page (sessions, speakers, Meet links, and registrations), apart
-- from the library admin. The library admin is a seminar admin too. Only the library admin sets the flag, through the
-- library-admin function. A Google address a person also signs in with (a member row with alias_of) counts as that
-- person.

alter table public.members add column is_seminar_admin boolean not null default false;

-- Whether p_user is a seminar admin: their member row, or the row their alias points at, has is_seminar_admin or
-- is_admin.
create function private.seminar_admin_of(p_user uuid)
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members m
      left join public.members p on p.user_id = m.alias_of
     where m.user_id = p_user
       and (m.is_seminar_admin or m.is_admin or coalesce(p.is_seminar_admin or p.is_admin, false)));
$$;

-- Whether the signed-in account is a seminar admin, for the policies below.
create function private.is_seminar_admin()
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select private.seminar_admin_of((select auth.uid()));
$$;

revoke execute on function private.seminar_admin_of(uuid), private.is_seminar_admin() from public, anon, authenticated;
grant execute on function private.is_seminar_admin() to authenticated;

-- The seminar functions check the account seminar-admin gives them with the same rule.
create or replace function private.seminar_require_admin(p_admin uuid)
  returns void
  language plpgsql stable set search_path = ''
as $$
begin
  if p_admin is null or not private.seminar_admin_of(p_admin) then
    raise exception 'Only seminar admins can manage seminars.';
  end if;
end;
$$;

-- Seminar admins, not only the library admin, read the Meet links and the registrations. (The first name is the
-- policy's name in an earlier version of the seminars migration.)
drop policy if exists "Library admins can read seminar calendar events and Meet links" on public.seminar_private;
drop policy if exists "Library admins can read seminar Meet links" on public.seminar_private;
drop policy if exists "Library admins can read seminar registrations" on public.seminar_registrations;
create policy "Seminar admins can read seminar Meet links"
  on public.seminar_private for select to authenticated using ((select private.is_seminar_admin()));
create policy "Seminar admins can read seminar registrations"
  on public.seminar_registrations for select to authenticated using ((select private.is_seminar_admin()));

-- Sets whether a member is a seminar admin, on their row and their Google aliases' rows. Only the library admin may:
-- library-admin checks that, and so does this function.
create function public.library_set_seminar_admin(p_admin uuid, p_user uuid, p_value boolean)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  if p_admin is null or not exists (select 1 from public.members where user_id = p_admin and is_admin) then
    raise exception 'Only library admins can do this.';
  end if;
  update public.members set is_seminar_admin = coalesce(p_value, false) where user_id = p_user or alias_of = p_user;
  if not found then
    raise exception 'No such member.';
  end if;
  return jsonb_build_object('user_id', p_user, 'is_seminar_admin', coalesce(p_value, false));
end;
$$;

revoke execute on function public.library_set_seminar_admin(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.library_set_seminar_admin(uuid, uuid, boolean) to service_role;
