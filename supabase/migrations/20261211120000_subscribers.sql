-- MIRA newsletter signups (/api/subscribe on mira.science).
--
-- Moved into the MIRA Supabase project from the older MRNA project so mira.science no longer depends on MRNA.
-- Visitors post to the subscribe Edge Function (deployed with JWT verification off), which validates input, enforces a
-- salted 24-hour rate limit, and calls public.newsletter_subscribe using the service role. Only library admins can read
-- public.subscribers directly.

-- pg_cron, for the hourly clean-up of the attempt log at the end of this file. Runs only when pg_cron is missing: on
-- Supabase, every CREATE EXTENSION fires the platform's pg_cron access trigger, whose revoke on cron.job fails once
-- other privileges depend on it, even when the extension already exists.
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    create extension pg_cron with schema pg_catalog;
    grant usage on schema cron to postgres;
    grant all privileges on all tables in schema cron to postgres;
  end if;
end
$$;

-- Subscribers ---------------------------------------------------------------------------------------------------------

create table public.subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null check (btrim(email) <> '' and char_length(email) <= 254),
  source text check (source is null or source in ('hero', 'get-involved', 'blog-kickoff')),
  status text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed')),
  created_at timestamptz not null default now()
);

create unique index subscribers_email_lower_idx on public.subscribers (lower(email));

-- Rate-limit log (private) --------------------------------------------------------------------------------------------

create table private.subscribe_attempts (
  id bigint generated always as identity primary key,
  caller_hash text not null,
  created_at timestamptz not null default now()
);

create index subscribe_attempts_caller_idx on private.subscribe_attempts (caller_hash, created_at);
create index subscribe_attempts_time_idx on private.subscribe_attempts (created_at);

create table private.subscribe_salt (
  only_row boolean primary key default true check (only_row),
  salt text not null
);

insert into private.subscribe_salt (salt)
values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- Row-level security and privileges -----------------------------------------------------------------------------------

alter table public.subscribers enable row level security;
alter table private.subscribe_attempts enable row level security;
alter table private.subscribe_salt enable row level security;

revoke all on public.subscribers from public, anon, authenticated;
revoke all on private.subscribe_attempts, private.subscribe_salt from public, anon, authenticated;

grant select on public.subscribers to authenticated;

create policy "Library admins can read subscribers"
  on public.subscribers for select to authenticated
  using ((select private.is_library_admin()));

-- Helpers -------------------------------------------------------------------------------------------------------------

create function private.subscribe_hash(p_value text)
  returns text
  language sql stable set search_path = ''
as $$
  select encode(sha256(convert_to(p_value, 'UTF8')), 'hex');
$$;

create function private.subscribe_forget_attempts()
  returns void
  language sql volatile set search_path = ''
as $$
  delete from private.subscribe_attempts where created_at < now() - interval '1 day';
$$;

revoke execute on function private.subscribe_hash(text), private.subscribe_forget_attempts()
  from public, anon, authenticated;

-- Signup function (called by the subscribe Edge Function with the service role) ---------------------------------------

create function public.newsletter_subscribe(
  p_email text,
  p_source text default null,
  p_caller text default null
)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_address text := coalesce(nullif(btrim(p_caller), ''), 'unknown');
  v_inet inet;
  v_caller text;
  v_hash text;
  v_recent integer;
  v_total integer;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_source text := case when p_source in ('hero', 'get-involved', 'blog-kickoff') then p_source else null end;
begin
  begin
    v_inet := v_address::inet;
  exception when invalid_text_representation then
    v_inet := null;
  end;
  if v_inet is null then
    v_caller := lower(left(v_address, 100));
  elsif family(v_inet) = 6 then
    v_caller := text(network(set_masklen(v_inet, 64)));
  else
    v_caller := host(v_inet);
  end if;

  select private.subscribe_hash(s.salt || v_caller) into v_hash from private.subscribe_salt s;

  perform pg_advisory_xact_lock(hashtextextended('subscribe_attempts', 0));
  perform private.subscribe_forget_attempts();

  select count(*) into v_recent from private.subscribe_attempts
   where caller_hash = v_hash and created_at > now() - interval '1 hour';
  if v_recent >= 60 then
    raise exception 'Too many signup attempts. Please try again later.';
  end if;

  select count(*) into v_total from private.subscribe_attempts
   where created_at > now() - interval '1 hour';
  if v_total >= 500 then
    raise exception 'Too many signup attempts. Please try again later.';
  end if;

  insert into private.subscribe_attempts (caller_hash) values (v_hash);

  if v_email = '' or char_length(v_email) > 254 or v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then
    raise exception 'Please enter a valid email address.';
  end if;

  insert into public.subscribers (email, source)
  values (v_email, v_source)
  on conflict ((lower(email))) do nothing;

  return jsonb_build_object('success', true);
end;
$$;

revoke execute on function public.newsletter_subscribe(text, text, text) from public, anon, authenticated;
grant execute on function public.newsletter_subscribe(text, text, text) to service_role;

-- Hourly clean-up of the rate-limit log -------------------------------------------------------------------------------

select cron.schedule('subscribe-forget-attempts', '0 * * * *', 'select private.subscribe_forget_attempts()');

do $$
begin
  if not exists (select 1 from cron.job
                  where jobname = 'subscribe-forget-attempts'
                    and schedule = '0 * * * *'
                    and command = 'select private.subscribe_forget_attempts()'
                    and active) then
    raise exception 'The hourly job that forgets old signup attempts was not scheduled.';
  end if;
end
$$;
