-- The seminars page (mira.science/seminars/): MIRA's monthly online seminar. Each session has a time, a title, an
-- abstract, its speakers, and later its recording. Anyone can register for a session, by email or by an RSVP from
-- their own ATProto account; either way they give an email address, which is how the calendar invite with the
-- Google Meet link reaches them. The page never shows the Meet link.
--
-- Who reads what:
-- - Everyone, signed in or not, reads the three public tables: seminar_sessions, seminar_speakers, and
--   seminar_session_speakers. Nothing in them is private: the Meet link and the calendar event's id are not there.
-- - Only library admins (private.is_library_admin()) read seminar_private (each session's calendar event id and
--   Meet link) and seminar_registrations (names, email addresses, and ATProto accounts).
-- - Nobody writes to any of these tables through the API. Every write goes through the functions below, which only
--   the service role may call: the Edge Functions seminar-register (for visitors) and seminar-admin (for library
--   admins, whom it checks first, as library-admin does) call them. The admin functions check again that the
--   account they are given is a library admin.
--
-- Registrations: one per email address per session, and one per ATProto account per session, until the session
-- starts. The registration function checks every field. A repeat of an address or an account saves nothing and gets
-- the same answer as a new registration, so the answer never tells anyone who is on a session's list. The limits run
-- before that check, and a repeat counts toward them exactly as a new registration does, so they answer the same too.
-- Before it counts a registration made with ATProto, seminar-register checks a service-auth token signed with the
-- account's own key (proof that the caller controls the account; each token is accepted once), then reads the RSVP
-- record from the account's repository and checks that it points at the session's event record.
--
-- Write limits, counted per network (an IPv4 address or an IPv6 /64 block):
-- - 60 registration attempts an hour, whatever their outcome, counted before anything is read from an ATProto server;
-- - 30 accepted registrations an hour, new ones and repeats alike.
-- There is no limit for the whole page, so nobody can close registration for everyone; admins delete junk
-- registrations in bulk. Until the address is confirmed by email (build package 3), slower ways to learn whether an
-- address is registered remain, such as the time an answer takes, and are accepted for now. The limits are high
-- enough for many people behind one shared address, such as a university's. The address is kept only as a salted
-- hash, for about a day: rows older than a day are deleted on each attempt and by an hourly pg_cron job, which this
-- migration schedules (it fails if it cannot).

-- pg_cron, for the hourly clean-up of the attempt log at the end of this file. It comes first so that, where pg_cron
-- cannot be enabled, the migration fails before it creates anything.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- Public: sessions and speakers ------------------------------------------------------------------------------------

-- A session. status is 'scheduled' or 'cancelled'; whether it is coming up or past follows from its time. The ATProto
-- columns hold the community.lexicon.calendar.event record that MIRA's account published for it, once published.
create table public.seminar_sessions (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  title text not null check (btrim(title) <> '' and char_length(title) <= 200),
  abstract text check (char_length(abstract) <= 3000),
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled')),
  recording_url text check (char_length(recording_url) <= 500
                            and recording_url ~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'),
  atproto_uri text check (char_length(atproto_uri) <= 1000
                          and atproto_uri ~ '^at://did:(plc|web):[A-Za-z0-9._:%-]{1,200}/community\.lexicon\.calendar\.event/[A-Za-z0-9._~:-]+$'),
  atproto_cid text check (atproto_cid ~ '^[A-Za-z0-9]{1,200}$'),
  atproto_published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '12 hours'),
  check ((atproto_uri is null) = (atproto_cid is null) and (atproto_uri is null) = (atproto_published_at is null))
);

create index seminar_sessions_starts_idx on public.seminar_sessions (starts_at);

-- A speaker is kept as a person, so someone who speaks twice is one row with two sessions.
create table public.seminar_speakers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '' and char_length(name) <= 120),
  affiliation text check (char_length(affiliation) <= 200),
  link text check (char_length(link) <= 500
                   and link ~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Which speakers spoke at which session, in the order shown. A speaker who is on a session cannot be deleted.
create table public.seminar_session_speakers (
  session_id uuid not null references public.seminar_sessions (id) on delete cascade,
  speaker_id uuid not null references public.seminar_speakers (id) on delete restrict,
  sort_order smallint not null check (sort_order between 1 and 20),
  primary key (session_id, speaker_id),
  unique (session_id, sort_order)
);

create index seminar_session_speakers_speaker_idx on public.seminar_session_speakers (speaker_id);

-- Admins only: the calendar event and Meet link, and the registrations ----------------------------------------------

create table public.seminar_private (
  session_id uuid primary key references public.seminar_sessions (id) on delete cascade,
  calendar_event_id text check (btrim(calendar_event_id) <> '' and char_length(calendar_event_id) <= 1024),
  meet_link text check (char_length(meet_link) <= 500
                        and meet_link ~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'),
  updated_at timestamptz not null default now()
);

-- A registration. way is 'email' (a name and an email address) or 'atproto' (an email address and the visitor's
-- ATProto account: its DID; its handle, only when the DID document names that handle and the handle resolves back to
-- the same DID; and the address of the RSVP record). invited_at is when the address was added as a guest on the session's calendar event; it stays empty while
-- the calendar step is off. A session with registrations cannot be deleted; it can be cancelled.
create table public.seminar_registrations (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.seminar_sessions (id) on delete restrict,
  name text check (btrim(name) <> '' and char_length(name) <= 120),
  email text not null check (char_length(email) <= 254 and email = lower(email)
                             and email ~ ('^[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
                                          '@[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
                                          '\.[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$')),
  way text not null check (way in ('email', 'atproto')),
  did text check (did ~ '^did:(plc:[a-z2-7]{24}|web:[A-Za-z0-9.-]{1,253}(%3[Aa][0-9]{1,5})?)$'),
  handle text check (char_length(handle) <= 253 and handle ~ '^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$'),
  rsvp_uri text check (char_length(rsvp_uri) <= 1000
                       and rsvp_uri ~ '^at://did:(plc|web):[A-Za-z0-9._:%-]{1,200}/community\.lexicon\.calendar\.rsvp/[A-Za-z0-9._~:-]+$'),
  invited_at timestamptz,
  created_at timestamptz not null default now(),
  check ((way = 'email' and name is not null and did is null and handle is null and rsvp_uri is null)
      or (way = 'atproto' and did is not null and rsvp_uri is not null and left(rsvp_uri, 5 + char_length(did) + 1) = 'at://' || did || '/'))
);

create unique index seminar_registrations_email_idx on public.seminar_registrations (session_id, email);
create unique index seminar_registrations_did_idx on public.seminar_registrations (session_id, did) where did is not null;

-- Private: the attempt log and its salt -----------------------------------------------------------------------------

-- One row per registration attempt, holding a salted hash of the caller's network address, and whether the attempt
-- was accepted (saved new, or answered as a repeat); "saved" is true for both. Rows older than a day are deleted on
-- each attempt and every hour.
create table private.seminar_attempts (
  id bigint generated always as identity primary key,
  caller_hash text not null,
  saved boolean not null default false,
  created_at timestamptz not null default now()
);

create index seminar_attempts_caller_idx on private.seminar_attempts (caller_hash, created_at);
create index seminar_attempts_time_idx on private.seminar_attempts (created_at);
create index seminar_attempts_saved_idx on private.seminar_attempts (created_at) where saved;

-- The ids (jti) of the service-auth tokens already accepted, each with its issuer, so that a token works once. A
-- token lives at most five minutes; rows are deleted ten minutes after it expires.
create table private.seminar_used_tokens (
  token_key text primary key,
  expires_at timestamptz not null
);

-- The salt for those hashes, made once here and never shown.
create table private.seminar_salt (
  only_row boolean primary key default true check (only_row),
  salt text not null
);

insert into private.seminar_salt (salt)
values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- Who may read and write the tables ---------------------------------------------------------------------------------

alter table public.seminar_sessions enable row level security;
alter table public.seminar_speakers enable row level security;
alter table public.seminar_session_speakers enable row level security;
alter table public.seminar_private enable row level security;
alter table public.seminar_registrations enable row level security;
alter table private.seminar_attempts enable row level security;
alter table private.seminar_salt enable row level security;
alter table private.seminar_used_tokens enable row level security;

revoke all on public.seminar_sessions, public.seminar_speakers, public.seminar_session_speakers,
  public.seminar_private, public.seminar_registrations
  from public, anon, authenticated;
revoke all on private.seminar_attempts, private.seminar_salt, private.seminar_used_tokens from public, anon, authenticated;

grant select on public.seminar_sessions, public.seminar_speakers, public.seminar_session_speakers to anon, authenticated;
grant select on public.seminar_private, public.seminar_registrations to authenticated;

create policy "Everyone can read seminar sessions"
  on public.seminar_sessions for select to anon, authenticated using (true);

create policy "Everyone can read seminar speakers"
  on public.seminar_speakers for select to anon, authenticated using (true);

create policy "Everyone can read who spoke at each seminar"
  on public.seminar_session_speakers for select to anon, authenticated using (true);

create policy "Library admins can read seminar calendar events and Meet links"
  on public.seminar_private for select to authenticated using ((select private.is_library_admin()));

create policy "Library admins can read seminar registrations"
  on public.seminar_registrations for select to authenticated using ((select private.is_library_admin()));

-- Checks shared by the functions ------------------------------------------------------------------------------------
-- These run inside the functions below, as their owner. No visitor can call them.

-- A text field: trimmed, empty becomes null, required and length checked. The messages are shown to the person as
-- they are, so they name the field as the page's forms do.
create function private.seminar_text(p_value text, p_label text, p_max integer, p_required boolean)
  returns text
  language plpgsql stable set search_path = ''
as $$
declare
  v text := nullif(btrim(p_value, E' \t\r\n'), '');
begin
  if v is null then
    if p_required then
      raise exception '“%” is required.', p_label;
    end if;
    return null;
  end if;
  if char_length(v) > p_max then
    raise exception '“%” can be at most % characters. This one has %.',
      p_label, to_char(p_max, 'FM999,999,999'), to_char(char_length(v), 'FM999,999,999');
  end if;
  return v;
end;
$$;

-- A web address: https:// and no spaces, whatever the database's locale.
create function private.seminar_link(p_value text, p_label text, p_required boolean)
  returns text
  language plpgsql stable set search_path = ''
as $$
declare
  v text := private.seminar_text(p_value, p_label, 500, p_required);
begin
  if v is null then
    return null;
  end if;
  if left(v, 8) <> 'https://' then
    raise exception '“%” must start with https://.', p_label;
  end if;
  if v !~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$' then
    raise exception '“%” must be a single web address without spaces.', p_label;
  end if;
  return v;
end;
$$;

-- An email address, trimmed and lower-cased.
create function private.seminar_email(p_value text)
  returns text
  language plpgsql stable set search_path = ''
as $$
declare
  v text := lower(private.seminar_text(p_value, 'Email', 254, true));
begin
  if v !~ ('^[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
           '@[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
           '\.[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$') then
    raise exception 'That does not look like an email address.';
  end if;
  return v;
end;
$$;

-- Whether this account is a library admin, for the admin functions, which the service role calls on behalf of a
-- signed-in admin (so auth.uid() is not set inside them).
create function private.seminar_require_admin(p_admin uuid)
  returns void
  language plpgsql stable set search_path = ''
as $$
begin
  if p_admin is null or not exists (select 1 from public.members where user_id = p_admin and is_admin) then
    raise exception 'Only library admins can manage seminars.';
  end if;
end;
$$;

create function private.seminar_hash(p_value text)
  returns text
  language sql stable set search_path = ''
as $$
  select encode(sha256(convert_to(p_value, 'UTF8')), 'hex');
$$;

-- Forgets attempt rows older than a day, and accepted tokens ten minutes after they expired. Called on each attempt
-- and by the hourly pg_cron job scheduled at the end of this file, so an address is kept for about a day even when
-- nobody registers.
create function private.seminar_forget_attempts()
  returns void
  language sql volatile set search_path = ''
as $$
  delete from private.seminar_attempts where created_at < now() - interval '1 day';
  delete from private.seminar_used_tokens where expires_at < now() - interval '10 minutes';
$$;

revoke execute on function private.seminar_text, private.seminar_link, private.seminar_email,
  private.seminar_require_admin, private.seminar_hash, private.seminar_forget_attempts
  from public, anon, authenticated;

-- Registration ------------------------------------------------------------------------------------------------------

-- Counts one registration attempt from p_caller, the network address seminar-register read from the request
-- (Cloudflare's cf-connecting-ip only; x-forwarded-for is never read), and returns the attempt's id for
-- seminar_register. An IPv4 caller is counted by its address, an IPv6 caller by its /64 block, and
-- callers whose address cannot be read share one count. Only a salted hash is stored. The lock makes concurrent
-- attempts count one after another. Raises when the address has made 60 attempts in the last hour; the message is
-- shown to the visitor. Attempts are not counted for everyone together, so failed attempts cannot block the page.
create function public.seminar_note_attempt(p_caller text)
  returns bigint
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_address text := coalesce(nullif(btrim(p_caller), ''), 'unknown');
  v_inet inet;
  v_caller text;
  v_hash text;
  v_recent integer;
  v_id bigint;
begin
  begin
    v_inet := v_address::inet;
  exception when invalid_text_representation then
    v_inet := null;
  end;
  if v_inet is null then
    v_caller := lower(left(v_address, 100));
  elsif family(v_inet) = 6 and not (v_inet <<= '::ffff:0:0/96'::inet) then
    v_caller := network(set_masklen(v_inet, 64))::text;
  else
    v_caller := host(v_inet);
  end if;
  select private.seminar_hash(s.salt || v_caller) into v_hash from private.seminar_salt s;

  perform pg_advisory_xact_lock(hashtextextended('seminar_attempts', 0));
  perform private.seminar_forget_attempts();

  select count(*) into v_recent from private.seminar_attempts
   where caller_hash = v_hash and created_at > now() - interval '1 hour';
  if v_recent >= 60 then
    raise exception 'Too many registrations from your network in the last hour. Try again later.';
  end if;

  insert into private.seminar_attempts (caller_hash) values (v_hash) returning id into v_id;
  return v_id;
end;
$$;

-- Saves one registration. p_attempt_id is the attempt seminar_note_attempt counted for this request. Returns
-- {"new": true, "id", "calendar_event_id"} for a new registration, and {"new": false} for a repeat of the address or
-- of the ATProto account, which saves nothing; seminar-register gives both the same answer. Either way the attempt
-- counts toward the network's 30 accepted registrations an hour.
-- For p_way 'email', p_name is required and the ATProto arguments must be empty. For p_way 'atproto', seminar-register
-- has already checked the service-auth token whose id (its jti, with its issuer) is p_token_key and which expires at
-- p_token_expires, and read the RSVP record at p_rsvp_uri from p_did's own repository; p_handle is the handle that the
-- DID document names and that resolves back to p_did, or null. A token is accepted once: a second use is refused,
-- even when the first saved nothing new. Registration closes p_close_minutes before the session starts:
-- seminar-register passes 60 while the calendar step is off, since admins then add the registrants to the invite by hand
-- in that last hour, and 0 once the step adds each registrant as they register. Left out, it is 60.
create function public.seminar_register(
  p_session_id uuid,
  p_email text,
  p_way text,
  p_attempt_id bigint,
  p_name text default null,
  p_did text default null,
  p_handle text default null,
  p_rsvp_uri text default null,
  p_token_key text default null,
  p_token_expires timestamptz default null,
  p_close_minutes integer default 60
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_session public.seminar_sessions;
  v_email text;
  v_name text;
  v_caller text;
  v_recent integer;
  v_id uuid;
  v_event text;
begin
  select caller_hash into v_caller from private.seminar_attempts where id = p_attempt_id;
  if v_caller is null then
    raise exception 'The registration could not be saved. Try again.';
  end if;

  select * into v_session from public.seminar_sessions where id = p_session_id;
  if not found then
    raise exception 'That session is not on the page any more. Reload the page.';
  end if;
  if v_session.status <> 'scheduled' then
    raise exception 'That session has been cancelled.';
  end if;
  if v_session.starts_at <= now() then
    raise exception 'Registration closed when the session began.';
  end if;
  if p_close_minutes is null or p_close_minutes not in (0, 60) then
    raise exception 'The registration could not be saved. Try again.';
  end if;
  if v_session.starts_at - make_interval(mins => p_close_minutes) <= now() then
    raise exception 'Registration closes one hour before the session starts.';
  end if;

  v_email := private.seminar_email(p_email);
  if p_way = 'email' then
    v_name := private.seminar_text(p_name, 'Name', 120, true);
    if num_nonnulls(p_did, p_handle, p_rsvp_uri, p_token_key) > 0 then
      raise exception 'An email registration carries no ATProto account.';
    end if;
  elsif p_way = 'atproto' then
    v_name := private.seminar_text(p_name, 'Name', 120, false);
    if v_session.atproto_uri is null then
      raise exception 'This session is not on ATProto yet. Register with email instead.';
    end if;
    if p_did is null or p_rsvp_uri is null or p_token_key is null or p_token_expires is null then
      raise exception 'The RSVP could not be checked.';
    end if;
    if p_token_expires <= now() or p_token_expires > now() + interval '5 minutes' then
      raise exception 'The sign-in has expired. Sign in again.';
    end if;
    begin
      insert into private.seminar_used_tokens (token_key, expires_at) values (p_token_key, p_token_expires);
    exception when unique_violation then
      raise exception 'This sign-in was used already. Sign in again.';
    end;
  else
    raise exception 'Choose how to register.';
  end if;

  -- The limit, 30 accepted registrations an hour from one network. It runs before the check for a repeat, and the
  -- attempt counts as accepted before that check too, so a repeat and a new registration weigh the same: probing with
  -- junk addresses cannot tell them apart.
  perform pg_advisory_xact_lock(hashtextextended('seminar_attempts', 0));
  select count(*) into v_recent from private.seminar_attempts
   where caller_hash = v_caller and saved and created_at > now() - interval '1 hour';
  if v_recent >= 30 then
    raise exception 'Too many registrations from your network in the last hour. Try again later.';
  end if;
  update private.seminar_attempts set saved = true where id = p_attempt_id;

  -- One registration per ATProto account, and per address, for each session. A repeat saves nothing and gets the same
  -- answer as a new registration.
  if exists (select 1 from public.seminar_registrations
              where session_id = p_session_id and (email = v_email or (p_way = 'atproto' and did = p_did))) then
    return jsonb_build_object('new', false);
  end if;

  begin
    insert into public.seminar_registrations (session_id, name, email, way, did, handle, rsvp_uri)
    values (p_session_id, v_name, v_email, p_way,
            case when p_way = 'atproto' then p_did end,
            case when p_way = 'atproto' then p_handle end,
            case when p_way = 'atproto' then p_rsvp_uri end)
    returning id into v_id;
  exception
    when unique_violation then
      -- Two attempts at the same moment: the other one saved it.
      return jsonb_build_object('new', false);
    when check_violation then
      raise exception 'The registration could not be saved. Check the form and try again.';
  end;

  select calendar_event_id into v_event from public.seminar_private where session_id = p_session_id;
  return jsonb_build_object('new', true, 'id', v_id, 'calendar_event_id', v_event);
end;
$$;

-- Marks a registration as added to the session's calendar event.
create function public.seminar_mark_invited(p_id uuid)
  returns void
  language sql volatile security definer set search_path = ''
as $$
  update public.seminar_registrations set invited_at = now() where id = p_id;
$$;

-- Admins ------------------------------------------------------------------------------------------------------------
-- p_admin is the signed-in account seminar-admin has checked; each function checks it again.

-- Adds a session (p_id null) or replaces one's details. p_speaker_ids is the speakers in the order shown. The Meet
-- link is not set here: only the calendar step sets it (seminar_set_calendar), and no page shows it.
create function public.seminar_save_session(
  p_admin uuid,
  p_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_title text,
  p_abstract text default null,
  p_status text default 'scheduled',
  p_recording_url text default null,
  p_speaker_ids uuid[] default '{}'
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_title text;
  v_abstract text;
  v_recording text;
  v_speakers uuid[] := coalesce(p_speaker_ids, '{}');
  v_id uuid;
begin
  perform private.seminar_require_admin(p_admin);
  v_title := private.seminar_text(p_title, 'Title', 200, true);
  v_abstract := private.seminar_text(p_abstract, 'Abstract', 3000, false);
  v_recording := private.seminar_link(p_recording_url, 'Recording', false);
  if p_starts_at is null or p_ends_at is null then
    raise exception 'Give the date, the start time, and the end time.';
  end if;
  if p_ends_at <= p_starts_at then
    raise exception 'The end time must be after the start time.';
  end if;
  if p_ends_at > p_starts_at + interval '12 hours' then
    raise exception 'A session can last at most 12 hours.';
  end if;
  if coalesce(p_status, '') not in ('scheduled', 'cancelled') then
    raise exception 'The status must be Scheduled or Cancelled.';
  end if;
  if cardinality(v_speakers) > 20 then
    raise exception 'A session can have at most 20 speakers.';
  end if;
  if cardinality(v_speakers) <> (select count(distinct s) from unnest(v_speakers) s) then
    raise exception 'A speaker is listed twice.';
  end if;
  if exists (select 1 from unnest(v_speakers) s where s is null or not exists (select 1 from public.seminar_speakers where id = s)) then
    raise exception 'One of the speakers is not on the list any more. Reload the page.';
  end if;

  if p_id is null then
    insert into public.seminar_sessions (starts_at, ends_at, title, abstract, status, recording_url)
    values (p_starts_at, p_ends_at, v_title, v_abstract, p_status, v_recording)
    returning id into v_id;
  else
    update public.seminar_sessions
       set starts_at = p_starts_at, ends_at = p_ends_at, title = v_title, abstract = v_abstract,
           status = p_status, recording_url = v_recording, updated_at = now()
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'That session is not on the page any more. Reload the page.';
    end if;
  end if;

  delete from public.seminar_session_speakers where session_id = v_id;
  insert into public.seminar_session_speakers (session_id, speaker_id, sort_order)
  select v_id, s.speaker_id, s.n from unnest(v_speakers) with ordinality as s(speaker_id, n);

  return jsonb_build_object('id', v_id);
end;
$$;

-- The calendar event and Meet link the calendar step made for a session.
create function public.seminar_set_calendar(p_id uuid, p_event_id text, p_meet_link text)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  insert into public.seminar_private (session_id, calendar_event_id, meet_link)
  values (p_id, private.seminar_text(p_event_id, 'Calendar event', 1024, true), private.seminar_link(p_meet_link, 'Meet link', false))
  on conflict (session_id) do update
    set calendar_event_id = excluded.calendar_event_id,
        meet_link = coalesce(excluded.meet_link, public.seminar_private.meet_link),
        updated_at = now();
end;
$$;

-- Deletes a session that nobody registered for. One with registrations is cancelled instead.
create function public.seminar_delete_session(p_admin uuid, p_id uuid)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.seminar_require_admin(p_admin);
  if exists (select 1 from public.seminar_registrations where session_id = p_id) then
    raise exception 'People have registered for this session. Mark it cancelled instead.';
  end if;
  delete from public.seminar_sessions where id = p_id;
  if not found then
    raise exception 'That session is not on the page any more. Reload the page.';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;

-- Records the community.lexicon.calendar.event record MIRA's account published for a session. seminar-admin has
-- read the record from its repository and passes the URI and CID it read there.
create function public.seminar_set_atproto(p_admin uuid, p_id uuid, p_uri text, p_cid text)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.seminar_require_admin(p_admin);
  update public.seminar_sessions
     set atproto_uri = p_uri, atproto_cid = p_cid, atproto_published_at = now()
   where id = p_id;
  if not found then
    raise exception 'That session is not on the page any more. Reload the page.';
  end if;
  return jsonb_build_object('id', p_id, 'uri', p_uri, 'cid', p_cid);
exception when check_violation then
  raise exception 'That is not the address of a calendar event record.';
end;
$$;

-- Adds a speaker (p_id null) or changes one.
create function public.seminar_save_speaker(p_admin uuid, p_id uuid, p_name text, p_affiliation text default null,
                                            p_link text default null)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_name text;
  v_affiliation text;
  v_link text;
  v_id uuid;
begin
  perform private.seminar_require_admin(p_admin);
  v_name := private.seminar_text(p_name, 'Name', 120, true);
  v_affiliation := private.seminar_text(p_affiliation, 'Affiliation', 200, false);
  v_link := private.seminar_link(p_link, 'Link', false);
  if p_id is null then
    insert into public.seminar_speakers (name, affiliation, link) values (v_name, v_affiliation, v_link)
    returning id into v_id;
  else
    update public.seminar_speakers
       set name = v_name, affiliation = v_affiliation, link = v_link, updated_at = now()
     where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'That speaker is not on the list any more. Reload the page.';
    end if;
    -- A published event record names its speakers, so the speaker's published sessions now differ from their records.
    update public.seminar_sessions set updated_at = now()
     where atproto_uri is not null
       and id in (select session_id from public.seminar_session_speakers where speaker_id = v_id);
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

-- Deletes a speaker who is on no session.
create function public.seminar_delete_speaker(p_admin uuid, p_id uuid)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.seminar_require_admin(p_admin);
  if exists (select 1 from public.seminar_session_speakers where speaker_id = p_id) then
    raise exception 'This speaker is on a session. Take them off it first.';
  end if;
  delete from public.seminar_speakers where id = p_id;
  if not found then
    raise exception 'That speaker is not on the list any more. Reload the page.';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;

-- Marks registrations as invited, after an admin added them to the session's calendar invite by hand. p_ids are the
-- registrations the admin was shown, so one that arrived since is not marked. Returns how many were marked.
create function public.seminar_admin_mark_invited(p_admin uuid, p_ids uuid[])
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.seminar_require_admin(p_admin);
  if p_ids is null or cardinality(p_ids) = 0 then
    raise exception 'Choose the registrations to mark.';
  end if;
  if cardinality(p_ids) > 2000 then
    raise exception 'Mark at most 2,000 registrations at a time.';
  end if;
  update public.seminar_registrations set invited_at = now() where id = any (p_ids) and invited_at is null;
  get diagnostics v_count = row_count;
  return jsonb_build_object('marked', v_count);
end;
$$;

-- Deletes several registrations at once, for example junk from one network. Returns how many were deleted.
create function public.seminar_admin_delete_registrations(p_admin uuid, p_ids uuid[])
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.seminar_require_admin(p_admin);
  if p_ids is null or cardinality(p_ids) = 0 then
    raise exception 'Choose the registrations to delete.';
  end if;
  if cardinality(p_ids) > 2000 then
    raise exception 'Delete at most 2,000 registrations at a time.';
  end if;
  delete from public.seminar_registrations where id = any (p_ids);
  get diagnostics v_count = row_count;
  return jsonb_build_object('deleted', v_count);
end;
$$;

-- Deletes one registration, for example when its person asks.
create function public.seminar_delete_registration(p_admin uuid, p_id uuid)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.seminar_require_admin(p_admin);
  delete from public.seminar_registrations where id = p_id;
  if not found then
    raise exception 'That registration is not there any more. Reload the page.';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;

-- Only the service role, that is the two Edge Functions, may call these.
revoke execute on function public.seminar_note_attempt, public.seminar_register, public.seminar_mark_invited,
  public.seminar_save_session, public.seminar_set_calendar, public.seminar_delete_session, public.seminar_set_atproto,
  public.seminar_save_speaker, public.seminar_delete_speaker, public.seminar_delete_registration,
  public.seminar_admin_mark_invited, public.seminar_admin_delete_registrations
  from public, anon, authenticated;
grant execute on function public.seminar_note_attempt, public.seminar_register, public.seminar_mark_invited,
  public.seminar_save_session, public.seminar_set_calendar, public.seminar_delete_session, public.seminar_set_atproto,
  public.seminar_save_speaker, public.seminar_delete_speaker, public.seminar_delete_registration,
  public.seminar_admin_mark_invited, public.seminar_admin_delete_registrations
  to service_role;

-- The hourly clean-up -----------------------------------------------------------------------------------------------
-- The job deletes attempt rows older than a day, and expired token ids, so an address is kept for about a day even
-- when nobody registers.
-- If the job is not there afterwards, this migration fails instead of keeping addresses longer than the privacy page
-- says.

select cron.schedule('seminars-forget-attempts', '0 * * * *', 'select private.seminar_forget_attempts()');

do $$
begin
  if not exists (select 1 from cron.job
                  where jobname = 'seminars-forget-attempts'
                    and schedule = '0 * * * *'
                    and command = 'select private.seminar_forget_attempts()'
                    and active) then
    raise exception 'The hourly job that forgets old registration attempts was not scheduled.';
  end if;
end;
$$;
