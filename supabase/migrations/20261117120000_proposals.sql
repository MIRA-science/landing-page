-- The proposals page (mira.science/proposals/): proposals that would serve MIRA's use cases, and the use
-- cases behind them. A proposal holds any mix of three kinds of thing, each a flag on the proposal:
-- - a schema (has_schema): one addition or a whole schema or lexicon. Its details sit in a side table,
--   proposal_schema (what it is written in, and where it lives: repository, branch, pull request,
--   commit), together with up to 100 rows, each row one thing it holds (a record type, a link, a field,
--   or something else) and how that thing stands against the core (it adds to it, pairs with a core
--   term, or differs from it);
-- - a tool (has_tool): software that has to exist or change;
-- - a convention (has_convention): guidance on how to use existing terms, with nothing new needed.
-- A proposal holds at least one of the three. Besides its texts it holds up to 8 links. A use case picks
-- the proposals that would cover it and may pick rows of their schemas. Anyone can add a proposal or a use case, give a thumbs up, and comment,
-- without an account. Entries and comments show at once; library admins can hide them.
--
-- How it is kept safe:
-- - Visitors read only through three views (proposals_shown, use_cases_shown, and comments_shown).
--   They leave out hidden rows and private columns, and carry each entry's thumbs-up and comment counts.
-- - Visitors write only through the functions below. The tables have row-level security on, no
--   policies, and no grants for signed-out or signed-in visitors, so a visitor can never read, add,
--   change, or delete a row directly.
-- - Each write function checks what it is given: required fields, length limits (the tables hold the
--   same limits), links that start with https:// and hold no spaces, every link and row of a
--   proposal, an empty spam-trap field, and how many writes the caller's network address made in the
--   last hour. The address is kept only as a salted hash, for about a day: rows older than a day are
--   deleted on each write and by an hourly pg_cron job, which this migration schedules (it fails if it
--   cannot).
-- - Email addresses and the hashes of the edit keys sit in a private table no visitor can read. The
--   browser that adds an entry is given its edit key once and keeps it; only that key, or a library
--   admin, can change the entry.
-- - Library admins (private.is_library_admin()) can edit, hide, and show again any entry or comment.
--
-- Write limits, counted per IPv4 address or per IPv6 /64 block, in write units. A save counts by its
-- size: one unit, plus one for every 10 rows a proposal carries and one for every 20 rows a use case
-- picks (rounded up), so the largest of either counts 11. Every other write counts one.
-- - 20 units of entries, comments, and edits an hour from one address, and 300 from all addresses;
-- - 120 thumbs-up changes an hour from one address, and 600 from all addresses together.
-- The site-wide limits hold even if an address can be faked, and keep the tables from growing faster
-- than that.
--
-- An edit of a proposal that leaves out its links or its rows (or sends JSON null) keeps them as
-- they are, and so does an edit of a use case that leaves out its row picks; an empty array removes
-- them all. The page sends them only when the visitor changed them, so such an edit counts one unit.

-- pg_cron, for the hourly clean-up of the write-limit log at the end of this file. It comes first so
-- that, where pg_cron cannot be enabled, the migration fails before it creates anything.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- Entries -------------------------------------------------------------------------------------------

create table public.proposals (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '' and char_length(name) <= 120),
  also_known_as text check (char_length(also_known_as) <= 200),             -- earlier or other names
  purpose text not null check (btrim(purpose) <> '' and char_length(purpose) <= 2000),  -- what it is for
  field text check (char_length(field) <= 120),
  status text not null check (status in ('idea', 'experimenting', 'in_use')),  -- how far along it is
  has_schema boolean not null default false,
  has_tool boolean not null default false,
  has_convention boolean not null default false,
  version text check (char_length(version) <= 200),                         -- the proposal's own version
  compared_against text check (char_length(compared_against) <= 300),       -- the core version compared with
  core_relation text check (char_length(core_relation) <= 2000),            -- an overall note on the core
  contact text check (char_length(contact) <= 300),
  author_name text not null check (btrim(author_name) <> '' and char_length(author_name) <= 120),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, has_schema)            -- the target of proposal_schema's foreign key
);

-- A proposal holds at least one kind of thing. A trigger rather than a check, so that the message can
-- say what to do; the page shows it as it is.
create function private.proposals_check_kinds() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if not (new.has_schema or new.has_tool or new.has_convention) then
    raise exception 'Say what the proposal holds: a schema, a tool, a convention, or several.';
  end if;
  return new;
end;
$$;
revoke execute on function private.proposals_check_kinds() from public, anon, authenticated;
create trigger proposals_check_kinds before insert or update of has_schema, has_tool, has_convention
  on public.proposals for each row execute function private.proposals_check_kinds();

-- A proposal's schema, when it has one: what it is written in and where it lives. The pull request is
-- optional, so that proposing does not take a GitHub account. The foreign key on (proposal_id,
-- has_schema) lets the row exist only while the proposal says it holds a schema: the write functions
-- delete it (with its rows) before they clear has_schema.
create table public.proposal_schema (
  proposal_id uuid primary key,
  has_schema boolean not null default true check (has_schema),
  written_as text check (char_length(written_as) <= 200),                   -- e.g. LinkML or JSON-LD
  repository text check (char_length(repository) <= 500 and repository ~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'),
  branch text check (char_length(branch) <= 200),
  pull_request text check (char_length(pull_request) <= 500 and pull_request ~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'),
  commit text check (commit ~ '^[0-9a-f]{7,64}$'),
  foreign key (proposal_id, has_schema) references public.proposals (id, has_schema) on delete cascade
);

-- A proposal's links, in the order given: a label and an https:// address each, at most 8.
create table public.proposal_links (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals (id) on delete cascade,
  sort_order smallint not null check (sort_order between 1 and 8),
  label text not null check (btrim(label) <> '' and char_length(label) <= 80),
  url text not null check (char_length(url) <= 500 and url ~ '^https://[^[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$'),
  unique (proposal_id, sort_order)
);

-- A proposal schema's rows, in the order given, at most 100: one thing the schema holds each, its kind,
-- how it stands against the core, the core's term for it when there is one, and a note. Editing keeps
-- the ids of rows that stay, so a use case's pick of a row survives an edit.
create table public.proposal_rows (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposal_schema (proposal_id) on delete cascade,
  sort_order smallint not null check (sort_order between 1 and 100),
  name text not null check (btrim(name) <> '' and char_length(name) <= 120),
  kind text not null check (kind in ('record_type', 'link', 'field', 'other')),
  standing text not null check (standing in ('adds', 'pairs', 'differs')),
  core_term text check (char_length(core_term) <= 200),
  note text check (char_length(note) <= 600),
  unique (proposal_id, id),
  unique (proposal_id, sort_order) deferrable initially deferred   -- rows may swap places in one edit
);

create table public.use_cases (
  id uuid primary key default gen_random_uuid(),
  title text not null check (btrim(title) <> '' and char_length(title) <= 200),
  goal text check (btrim(goal) <> '' and char_length(goal) <= 2000),            -- what the actor is trying to do
  gap text check (btrim(gap) <> '' and char_length(gap) <= 2000),               -- what is missing today, if anything
  field text check (char_length(field) <= 120),
  author_name text not null check (btrim(author_name) <> '' and char_length(author_name) <= 120),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Which proposals would cover which use case.
create table public.proposal_use_cases (
  use_case_id uuid not null references public.use_cases (id) on delete cascade,
  proposal_id uuid not null references public.proposals (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (use_case_id, proposal_id)
);

create index proposal_use_cases_proposal_idx on public.proposal_use_cases (proposal_id);

-- Which rows of a picked proposal a use case needs. The two foreign keys hold the rules: a row can be
-- picked only together with its proposal, and only a row of that proposal. Unpicking the proposal
-- or removing the row removes the pick.
create table public.use_case_rows (
  use_case_id uuid not null,
  proposal_id uuid not null,
  row_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (use_case_id, row_id),
  foreign key (use_case_id, proposal_id) references public.proposal_use_cases (use_case_id, proposal_id) on delete cascade,
  foreign key (proposal_id, row_id) references public.proposal_rows (proposal_id, id) on delete cascade
);

create index use_case_rows_row_idx on public.use_case_rows (proposal_id, row_id);
-- The rows a use case picked of one proposal, as use_cases_shown reads them (and for the cascade
-- from proposal_use_cases).
create index use_case_rows_use_case_proposal_idx on public.use_case_rows (use_case_id, proposal_id);

-- One row per thumbs up: the entry and a random id kept in the visitor's browser.
create table public.supports (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid references public.proposals (id) on delete cascade,
  use_case_id uuid references public.use_cases (id) on delete cascade,
  voter uuid not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(proposal_id, use_case_id) = 1),
  unique (proposal_id, voter),
  unique (use_case_id, voter)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid references public.proposals (id) on delete cascade,
  use_case_id uuid references public.use_cases (id) on delete cascade,
  body text not null check (btrim(body) <> '' and char_length(body) <= 2000),
  author_name text not null check (btrim(author_name) <> '' and char_length(author_name) <= 120),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(proposal_id, use_case_id) = 1)
);

create index comments_proposal_idx on public.comments (proposal_id, created_at);
create index comments_use_case_idx on public.comments (use_case_id, created_at);

-- Private: email addresses, edit keys, and the write-limit log ---------------------------------------

-- The email address a person gave with an entry (never shown) and the SHA-256 hash of the entry's
-- edit key (the key itself is never stored).
create table private.proposals_page_secrets (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid unique references public.proposals (id) on delete cascade,
  use_case_id uuid unique references public.use_cases (id) on delete cascade,
  email text check (char_length(email) <= 254 and email ~ ('^[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
                                                            '@[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
                                                            '\.[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$')),
  edit_key_hash text not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(proposal_id, use_case_id) = 1)
);

-- One row per write, holding a salted hash of the caller's network address and the write's weight in
-- units (see the limits above). Rows older than a day are deleted on each write.
create table private.proposals_page_writes (
  id bigint generated always as identity primary key,
  caller_hash text not null,
  kind text not null check (kind in ('content', 'support')),
  weight smallint not null default 1 check (weight between 1 and 11),
  created_at timestamptz not null default now()
);

create index proposals_page_writes_caller_idx on private.proposals_page_writes (caller_hash, kind, created_at);
create index proposals_page_writes_time_idx on private.proposals_page_writes (created_at);

-- The salt for those hashes, made once here and never shown.
create table private.proposals_page_salt (
  only_row boolean primary key default true check (only_row),
  salt text not null
);

insert into private.proposals_page_salt (salt)
values (replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));

-- No visitor touches a table directly.
alter table public.proposals enable row level security;
alter table public.proposal_schema enable row level security;
alter table public.proposal_links enable row level security;
alter table public.proposal_rows enable row level security;
alter table public.use_cases enable row level security;
alter table public.proposal_use_cases enable row level security;
alter table public.use_case_rows enable row level security;
alter table public.supports enable row level security;
alter table public.comments enable row level security;
alter table private.proposals_page_secrets enable row level security;
alter table private.proposals_page_writes enable row level security;
alter table private.proposals_page_salt enable row level security;

revoke all on public.proposals, public.proposal_schema, public.proposal_links, public.proposal_rows, public.use_cases,
  public.proposal_use_cases, public.use_case_rows, public.supports, public.comments
  from public, anon, authenticated;
revoke all on private.proposals_page_secrets, private.proposals_page_writes, private.proposals_page_salt
  from public, anon, authenticated;

-- Checks shared by the write functions -------------------------------------------------------------
-- These run inside the write functions, as their owner. No visitor can call them.

-- A text field: trimmed, empty becomes null, required and length checked. The messages are shown
-- to the visitor as they are, so they name the field as the form does.
create function private.proposals_page_text(p_value text, p_label text, p_max integer, p_required boolean)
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

-- A web address: https:// and no spaces. The spaces refused are the locale's own plus the Unicode ones
-- listed, such as the no-break space, so the check is the same whatever the database's locale. The
-- page refuses the same set.
create function private.proposals_page_link(p_value text, p_label text, p_required boolean)
  returns text
  language plpgsql stable set search_path = ''
as $$
declare
  v text := private.proposals_page_text(p_value, p_label, 500, p_required);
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

create function private.proposals_page_email(p_value text)
  returns text
  language plpgsql stable set search_path = ''
as $$
declare
  v text := private.proposals_page_text(p_value, 'Your email', 254, false);
begin
  if v is not null and v !~ ('^[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
                             '@[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
                             '\.[^@[:space:]\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$') then
    raise exception '“Your email” does not look like an email address.';
  end if;
  return v;
end;
$$;

create function private.proposals_page_status(p_value text)
  returns text
  language plpgsql immutable set search_path = ''
as $$
begin
  if p_value is null or p_value not in ('idea', 'experimenting', 'in_use') then
    raise exception 'Choose a status.';
  end if;
  return p_value;
end;
$$;

-- A commit: a git hash, full or abbreviated (7 to 64 hex digits), stored in lower case.
create function private.proposals_page_commit(p_value text)
  returns text
  language plpgsql immutable set search_path = ''
as $$
declare
  v text := lower(nullif(btrim(p_value, E' \t\r\n'), ''));
begin
  if v is not null and v !~ '^[0-9a-f]{7,64}$' then
    raise exception '“Commit” must be a commit hash: 7 to 64 letters a to f and digits.';
  end if;
  return v;
end;
$$;

-- Writes a proposal's schema details, adding its proposal_schema row when it has none. The values
-- come checked; the proposal already says it holds a schema.
create function private.proposals_page_put_schema(p_id uuid, p_written_as text, p_repository text,
                                                  p_branch text, p_pull_request text, p_commit text)
  returns void
  language sql volatile set search_path = ''
as $$
  insert into public.proposal_schema (proposal_id, written_as, repository, branch, pull_request, commit)
  values (p_id, p_written_as, p_repository, p_branch, p_pull_request, p_commit)
  on conflict (proposal_id) do update
    set written_as = excluded.written_as, repository = excluded.repository, branch = excluded.branch,
        pull_request = excluded.pull_request, commit = excluded.commit;
$$;

-- A text value inside a link or a row: a JSON string, or for an optional field a missing value or
-- JSON null. Anything else (a number, a list, an object, true or false) is refused, so it is never
-- stored as its JSON text.
create function private.proposals_page_json_text(p_item jsonb, p_key text, p_label text)
  returns text
  language plpgsql immutable set search_path = ''
as $$
declare
  v_type text := jsonb_typeof(p_item -> p_key);
begin
  if v_type is null or v_type = 'null' then
    return null;
  end if;
  if v_type <> 'string' then
    raise exception '“%” must be text.', p_label;
  end if;
  return p_item ->> p_key;
end;
$$;

-- A proposal's links as the form sends them: a JSON array of at most 8 objects, each with a label
-- and an address. Returns them checked, as {label, url, sort_order}. A message names the link by its
-- place in the list.
create function private.proposals_page_links(p_links jsonb)
  returns jsonb
  language plpgsql stable set search_path = ''
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_n integer;
  v_label text;
  v_url text;
begin
  if p_links is null or jsonb_typeof(p_links) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_links) <> 'array' then
    raise exception '“Links” could not be read.';
  end if;
  if jsonb_array_length(p_links) > 8 then
    raise exception 'A proposal can have at most 8 links. This one has %.', jsonb_array_length(p_links);
  end if;
  for v_item, v_n in select t.e, t.o from jsonb_array_elements(p_links) with ordinality as t(e, o) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Link % could not be read.', v_n;
    end if;
    begin
      v_label := private.proposals_page_text(private.proposals_page_json_text(v_item, 'label', 'Label'), 'Label', 80, true);
      v_url := private.proposals_page_link(private.proposals_page_json_text(v_item, 'url', 'Address'), 'Address', true);
    exception when raise_exception then
      raise exception 'Link %: %', v_n, sqlerrm;
    end;
    v_out := v_out || jsonb_build_array(jsonb_build_object('label', v_label, 'url', v_url, 'sort_order', v_n));
  end loop;
  return v_out;
end;
$$;

-- A proposal's rows as the form sends them: a JSON array of at most 100 objects, each with a name, a
-- kind, a standing, and optionally a core term, a note, and the id of a row it keeps. Returns them
-- checked, as {id, name, kind, standing, core_term, note, sort_order}. Whether a kept id belongs to the
-- proposal is checked by edit_proposal. A message names the row by its place in the list.
create function private.proposals_page_rows(p_rows jsonb)
  returns jsonb
  language plpgsql stable set search_path = ''
as $$
declare
  v_out jsonb := '[]'::jsonb;
  v_item jsonb;
  v_n integer;
  v_id text;
  v_seen text[] := '{}';
  v_name text;
  v_kind text;
  v_standing text;
  v_term text;
  v_note text;
begin
  if p_rows is null or jsonb_typeof(p_rows) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception '“Rows” could not be read.';
  end if;
  if jsonb_array_length(p_rows) > 100 then
    raise exception 'A proposal can hold at most 100 rows. This one has %.', jsonb_array_length(p_rows);
  end if;
  for v_item, v_n in select t.e, t.o from jsonb_array_elements(p_rows) with ordinality as t(e, o) loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Row % could not be read.', v_n;
    end if;
    if jsonb_typeof(v_item -> 'id') not in ('string', 'null') then
      raise exception 'Row % could not be read.', v_n;
    end if;
    v_id := nullif(v_item ->> 'id', '');
    if v_id is not null then
      if v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        raise exception 'Row % could not be read.', v_n;
      end if;
      v_id := lower(v_id);
      if v_id = any (v_seen) then
        raise exception 'Row % repeats an earlier row.', v_n;
      end if;
      v_seen := v_seen || v_id;
    end if;
    begin
      v_name := private.proposals_page_text(private.proposals_page_json_text(v_item, 'name', 'Name'), 'Name', 120, true);
      v_kind := case when jsonb_typeof(v_item -> 'kind') = 'string' then v_item ->> 'kind' end;
      if v_kind is null or v_kind not in ('record_type', 'link', 'field', 'other') then
        raise exception '“Kind” must be Record type, Link, Field, or Other.';
      end if;
      v_standing := case when jsonb_typeof(v_item -> 'standing') = 'string' then v_item ->> 'standing' end;
      if v_standing is null or v_standing not in ('adds', 'pairs', 'differs') then
        raise exception '“Against the core” must be Adds, Pairs with, or Differs from.';
      end if;
      v_term := private.proposals_page_text(private.proposals_page_json_text(v_item, 'core_term', 'Core term'), 'Core term', 200, false);
      v_note := private.proposals_page_text(private.proposals_page_json_text(v_item, 'note', 'Note'), 'Note', 600, false);
    exception when raise_exception then
      raise exception 'Row %: %', v_n, sqlerrm;
    end;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_name, 'kind', v_kind,
               'standing', v_standing, 'core_term', v_term, 'note', v_note, 'sort_order', v_n));
  end loop;
  return v_out;
end;
$$;

-- The rows a use case picks: each one shown, and each one of a proposal the use case also picks.
create function private.proposals_page_row_picks(p_row_ids uuid[], p_proposal_ids uuid[])
  returns uuid[]
  language plpgsql stable set search_path = ''
as $$
declare
  v_rows uuid[] := array(select distinct x from unnest(coalesce(p_row_ids, '{}'::uuid[])) as x where x is not null);
begin
  if cardinality(v_rows) > 200 then
    raise exception 'Pick at most 200 rows.';
  end if;
  if exists (select 1 from unnest(v_rows) as x
              where not exists (select 1 from public.proposal_rows r join public.proposals e on e.id = r.proposal_id
                                 where r.id = x and not e.hidden)) then
    raise exception 'One of the rows you picked is no longer listed. Reload the page. Then try again.';
  end if;
  if exists (select 1 from unnest(v_rows) as x join public.proposal_rows r on r.id = x
              where r.proposal_id <> all (coalesce(p_proposal_ids, '{}'::uuid[]))) then
    raise exception 'Tick a row''s proposal before picking the row.';
  end if;
  return v_rows;
end;
$$;

-- The spam trap: a field people never see, so only a program fills it in.
create function private.proposals_page_trap(p_trap text)
  returns void
  language plpgsql immutable set search_path = ''
as $$
begin
  if coalesce(p_trap, '') <> '' then
    raise exception 'This could not be saved.';
  end if;
end;
$$;

create function private.proposals_page_hash(p_value text)
  returns text
  language sql stable set search_path = ''
as $$
  select encode(sha256(convert_to(p_value, 'UTF8')), 'hex');
$$;

-- 64 hex characters from two random UUIDs (244 random bits).
create function private.proposals_page_new_key()
  returns text
  language sql volatile set search_path = ''
as $$
  select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;

-- The entry a thumbs up or a comment is for: exactly one, and shown.
create function private.proposals_page_target(p_proposal_id uuid, p_use_case_id uuid)
  returns void
  language plpgsql stable set search_path = ''
as $$
begin
  if num_nonnulls(p_proposal_id, p_use_case_id) <> 1 then
    raise exception 'Choose one entry.';
  end if;
  if p_proposal_id is not null
     and not exists (select 1 from public.proposals where id = p_proposal_id and not hidden) then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
  if p_use_case_id is not null
     and not exists (select 1 from public.use_cases where id = p_use_case_id and not hidden) then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
end;
$$;

-- Forgets write-limit rows older than a day. Called on each write and by the hourly pg_cron job
-- scheduled at the end of this file, so an address is kept for about a day even when nobody writes.
create function private.proposals_page_forget_writes()
  returns void
  language sql volatile set search_path = ''
as $$
  delete from private.proposals_page_writes where created_at < now() - interval '1 day';
$$;

-- The write limit. The caller's address is read from the request headers PostgREST passes in:
-- Cloudflare's cf-connecting-ip when present (Cloudflare sets it, so a caller cannot), otherwise the
-- first address in x-forwarded-for. An IPv4 caller is counted by its address; an IPv6 caller by its
-- /64 block, since one machine can take any address inside the block it is given. Only a salted hash
-- of that is stored. Callers whose address cannot be read share one count. The lock makes concurrent
-- writes count one after another. p_weight is the write's size in units (1 to 11); a write is refused
-- when it would take the hour's total past a limit.
create function private.proposals_page_limit(p_kind text, p_weight integer default 1)
  returns void
  language plpgsql volatile set search_path = ''
as $$
declare
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
  v_address text;
  v_inet inet;
  v_caller text;
  v_hash text;
  v_recent integer;
  v_weight integer := least(greatest(coalesce(p_weight, 1), 1), 11);
begin
  v_address := coalesce(
    nullif(btrim(v_headers ->> 'cf-connecting-ip'), ''),
    nullif(btrim(split_part(v_headers ->> 'x-forwarded-for', ',', 1)), ''),
    'unknown');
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
  select private.proposals_page_hash(s.salt || v_caller) into v_hash from private.proposals_page_salt s;

  perform pg_advisory_xact_lock(hashtextextended('proposals_page_writes', 0));
  perform private.proposals_page_forget_writes();

  select coalesce(sum(weight), 0) into v_recent from private.proposals_page_writes
   where caller_hash = v_hash and kind = p_kind and created_at > now() - interval '1 hour';
  if v_recent + v_weight > (case p_kind when 'support' then 120 else 20 end) then
    raise exception 'Too many changes from your network in the last hour. Try again later.';
  end if;

  select coalesce(sum(weight), 0) into v_recent from private.proposals_page_writes
   where kind = p_kind and created_at > now() - interval '1 hour';
  if p_kind = 'content' and v_recent + v_weight > 300 then
    raise exception 'This page has had too many additions in the last hour. Try again later.';
  end if;
  if p_kind = 'support' and v_recent + v_weight > 600 then
    raise exception 'This page has had too many thumbs up in the last hour. Try again later.';
  end if;

  insert into private.proposals_page_writes (caller_hash, kind, weight) values (v_hash, p_kind, v_weight);
end;
$$;

-- Whether this request may change the entry: a library admin, or the entry's edit key.
create function private.proposals_page_may_edit(p_proposal_id uuid, p_use_case_id uuid, p_edit_key text)
  returns boolean
  language sql stable set search_path = ''
as $$
  select coalesce(private.is_library_admin(), false)
      or (coalesce(p_edit_key, '') <> '' and exists (
            select 1 from private.proposals_page_secrets s
             where s.edit_key_hash = private.proposals_page_hash(p_edit_key)
               and (s.proposal_id = p_proposal_id or s.use_case_id = p_use_case_id)));
$$;

revoke execute on function private.proposals_page_text, private.proposals_page_link,
  private.proposals_page_email, private.proposals_page_status, private.proposals_page_commit,
  private.proposals_page_put_schema, private.proposals_page_json_text,
  private.proposals_page_links,
  private.proposals_page_rows, private.proposals_page_row_picks, private.proposals_page_trap,
  private.proposals_page_hash, private.proposals_page_new_key, private.proposals_page_target,
  private.proposals_page_forget_writes, private.proposals_page_limit, private.proposals_page_may_edit
  from public, anon, authenticated;

-- What visitors read --------------------------------------------------------------------------------
-- The three views are owner-rights views on purpose (security_invoker off): they read the tables with
-- their owner's rights, so they can leave out hidden rows and count the thumbs up without showing who
-- gave them, while visitors have no rights on the tables at all. Supabase's security advisor lists
-- them as "Security Definer View"; that is expected. Do not turn security_invoker on: the views would
-- then read the tables with the visitor's own rights, so the lists would fail to load, and even with
-- table grants added they would come back empty, since the tables have no row-level policies.
-- Visitors may only select from the views. security_barrier keeps a visitor's own filters from being
-- applied before the views leave out hidden rows.
--
-- A proposal's links and rows come with it, in their order; each row carries the shown use cases
-- that picked it. A use case's proposals carry the rows it picked of each. A hidden proposal's links
-- and rows are left out with it.
--
-- Every lookup inside the views goes through an index on the columns it filters by. Two of them look
-- an entry up by its id inside "cross join lateral (... offset 0)": the offset keeps the planner from
-- turning the lookup into a scan of the whole table for every entry, which on a large page made each
-- read about 13% slower.

create view public.proposals_shown with (security_invoker = false, security_barrier = true) as
select
  e.id, e.name, e.also_known_as, e.purpose, e.field, e.status, e.has_schema, e.has_tool, e.has_convention,
  ps.written_as, ps.repository, ps.branch, ps.pull_request, ps.commit, e.version,
  e.compared_against, e.core_relation, e.contact, e.author_name, e.created_at, e.updated_at,
  (select count(*) from public.supports s where s.proposal_id = e.id)::integer as support_count,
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
                  and not u.hidden), '[]'::jsonb))
           order by r.sort_order)
      from public.proposal_rows r
     where r.proposal_id = e.id
  ), '[]'::jsonb) as rows,
  coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title) order by u.created_at, u.id)
      from public.proposal_use_cases l
      cross join lateral (select u.id, u.title, u.created_at from public.use_cases u
                           where u.id = l.use_case_id and not u.hidden offset 0) u
     where l.proposal_id = e.id
  ), '[]'::jsonb) as use_cases
from public.proposals e
left join public.proposal_schema ps on ps.proposal_id = e.id
where not e.hidden;

create view public.use_cases_shown with (security_invoker = false, security_barrier = true) as
select
  u.id, u.title, u.goal, u.gap, u.field, u.author_name, u.created_at, u.updated_at,
  (select count(*) from public.supports s where s.use_case_id = u.id)::integer as support_count,
  (select count(*) from public.comments c where c.use_case_id = u.id and not c.hidden)::integer as comment_count,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', e.id, 'name', e.name,
             'rows', coalesce((
               select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.sort_order)
                 from public.use_case_rows p
                 join public.proposal_rows r on r.id = p.row_id
                where p.use_case_id = u.id and p.proposal_id = e.id), '[]'::jsonb))
           order by e.name, e.id)
      from public.proposal_use_cases l
      cross join lateral (select e.id, e.name from public.proposals e
                           where e.id = l.proposal_id and not e.hidden offset 0) e
     where l.use_case_id = u.id
  ), '[]'::jsonb) as proposals
from public.use_cases u
where not u.hidden;

create view public.comments_shown with (security_invoker = false, security_barrier = true) as
select c.id, c.proposal_id, c.use_case_id, c.body, c.author_name, c.created_at, c.updated_at
from public.comments c
where not c.hidden
  and (c.proposal_id is null or exists (select 1 from public.proposals e where e.id = c.proposal_id and not e.hidden))
  and (c.use_case_id is null or exists (select 1 from public.use_cases u where u.id = c.use_case_id and not u.hidden));

revoke all on public.proposals_shown, public.use_cases_shown, public.comments_shown from public, anon, authenticated;
grant select on public.proposals_shown, public.use_cases_shown, public.comments_shown to anon, authenticated;

-- What visitors write -------------------------------------------------------------------------------
-- Each returns JSON. A refused write raises an exception whose message is shown to the visitor.

-- Links and rows arrive as JSON arrays: p_links as [{label, url}], p_rows as
-- [{name, kind, standing, core_term, note}] (and, when editing, the id of each row that stays).
create function public.add_proposal(
  p_name text,
  p_purpose text,
  p_status text,
  p_author_name text,
  p_has_schema boolean default false,
  p_has_tool boolean default false,
  p_has_convention boolean default false,
  p_also_known_as text default null,
  p_field text default null,
  p_written_as text default null,
  p_repository text default null,
  p_branch text default null,
  p_pull_request text default null,
  p_commit text default null,
  p_version text default null,
  p_compared_against text default null,
  p_core_relation text default null,
  p_contact text default null,
  p_links jsonb default '[]',
  p_rows jsonb default '[]',
  p_email text default null,
  p_trap text default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_name text;
  v_aka text;
  v_purpose text;
  v_field text;
  v_status text;
  v_schema boolean := coalesce(p_has_schema, false);
  v_tool boolean := coalesce(p_has_tool, false);
  v_convention boolean := coalesce(p_has_convention, false);
  v_written text;
  v_repo text;
  v_branch text;
  v_pr text;
  v_commit text;
  v_version text;
  v_compared text;
  v_relation text;
  v_contact text;
  v_links jsonb;
  v_rows jsonb;
  v_author text;
  v_email text;
  v_key text := private.proposals_page_new_key();
  v_id uuid;
begin
  perform private.proposals_page_trap(p_trap);
  v_name := private.proposals_page_text(p_name, 'Name', 120, true);
  v_aka := private.proposals_page_text(p_also_known_as, 'Also known as', 200, false);
  v_purpose := private.proposals_page_text(p_purpose, 'What it is for', 2000, true);
  v_field := private.proposals_page_text(p_field, 'Field or domain', 120, false);
  v_status := private.proposals_page_status(p_status);
  v_written := private.proposals_page_text(p_written_as, 'Written as', 200, false);
  v_repo := private.proposals_page_link(p_repository, 'Repository', false);
  v_branch := private.proposals_page_text(p_branch, 'Branch', 200, false);
  v_pr := private.proposals_page_link(p_pull_request, 'Pull request', false);
  v_commit := private.proposals_page_commit(p_commit);
  v_version := private.proposals_page_text(p_version, 'Version', 200, false);
  v_compared := private.proposals_page_text(p_compared_against, 'Compared against', 300, false);
  v_relation := private.proposals_page_text(p_core_relation, 'How it relates to the core', 2000, false);
  v_contact := private.proposals_page_text(p_contact, 'Who to talk to', 300, false);
  v_links := private.proposals_page_links(p_links);
  v_rows := private.proposals_page_rows(p_rows);
  if not v_schema and jsonb_array_length(v_rows) > 0 then
    raise exception 'Rows belong to a schema: tick “Schema” to keep them.';
  end if;
  v_author := private.proposals_page_text(p_author_name, 'Your name', 120, true);
  v_email := private.proposals_page_email(p_email);
  -- One unit, plus one for every 10 rows.
  perform private.proposals_page_limit('content', 1 + ceil(jsonb_array_length(v_rows) / 10.0)::integer);

  insert into public.proposals (name, also_known_as, purpose, field, status, has_schema, has_tool,
                                has_convention, version, compared_against, core_relation, contact, author_name)
  values (v_name, v_aka, v_purpose, v_field, v_status, v_schema, v_tool, v_convention, v_version, v_compared,
          v_relation, v_contact, v_author)
  returning id into v_id;
  if v_schema then
    perform private.proposals_page_put_schema(v_id, v_written, v_repo, v_branch, v_pr, v_commit);
  end if;

  insert into public.proposal_links (proposal_id, sort_order, label, url)
  select v_id, x.sort_order, x.label, x.url
    from jsonb_to_recordset(v_links) as x(label text, url text, sort_order smallint);

  insert into public.proposal_rows (proposal_id, sort_order, name, kind, standing, core_term, note)
  select v_id, x.sort_order, x.name, x.kind, x.standing, x.core_term, x.note
    from jsonb_to_recordset(v_rows) as x(name text, kind text, standing text, core_term text, note text,
                                         sort_order smallint);

  insert into private.proposals_page_secrets (proposal_id, email, edit_key_hash)
  values (v_id, v_email, private.proposals_page_hash(v_key));

  return jsonb_build_object('id', v_id, 'edit_key', v_key);
end;
$$;

-- p_row_ids: rows of the picked proposals that the use case needs.
create function public.add_use_case(
  p_title text,
  p_goal text,
  p_gap text,
  p_author_name text,
  p_field text default null,
  p_proposal_ids uuid[] default '{}',
  p_row_ids uuid[] default '{}',
  p_email text default null,
  p_trap text default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_title text;
  v_goal text;
  v_gap text;
  v_field text;
  v_author text;
  v_email text;
  v_ids uuid[];
  v_rows uuid[];
  v_key text := private.proposals_page_new_key();
  v_id uuid;
begin
  perform private.proposals_page_trap(p_trap);
  v_title := private.proposals_page_text(p_title, 'Title', 200, true);
  v_goal := private.proposals_page_text(p_goal, 'What you are trying to do', 2000, false);
  v_gap := private.proposals_page_text(p_gap, 'What is missing today', 2000, false);
  v_field := private.proposals_page_text(p_field, 'Field or domain', 120, false);
  v_ids := array(select distinct x from unnest(coalesce(p_proposal_ids, '{}'::uuid[])) as x where x is not null);
  if cardinality(v_ids) > 50 then
    raise exception 'Pick at most 50 proposals.';
  end if;
  if exists (select 1 from unnest(v_ids) as x
              where not exists (select 1 from public.proposals e where e.id = x and not e.hidden)) then
    raise exception 'One of the proposals you picked is no longer listed. Reload the page. Then try again.';
  end if;
  v_rows := private.proposals_page_row_picks(p_row_ids, v_ids);
  v_author := private.proposals_page_text(p_author_name, 'Your name', 120, true);
  v_email := private.proposals_page_email(p_email);
  -- One unit, plus one for every 20 row picks.
  perform private.proposals_page_limit('content', 1 + ceil(cardinality(v_rows) / 20.0)::integer);

  insert into public.use_cases (title, goal, gap, field, author_name)
  values (v_title, v_goal, v_gap, v_field, v_author)
  returning id into v_id;

  insert into public.proposal_use_cases (use_case_id, proposal_id)
  select v_id, x from unnest(v_ids) as x;

  insert into public.use_case_rows (use_case_id, proposal_id, row_id)
  select v_id, r.proposal_id, r.id from public.proposal_rows r where r.id = any (v_rows);

  insert into private.proposals_page_secrets (use_case_id, email, edit_key_hash)
  values (v_id, v_email, private.proposals_page_hash(v_key));

  return jsonb_build_object('id', v_id, 'edit_key', v_key);
end;
$$;

create function public.set_entry_support(
  p_voter uuid,
  p_on boolean,
  p_proposal_id uuid default null,
  p_use_case_id uuid default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_voter is null or p_on is null then
    raise exception 'This thumbs up could not be saved.';
  end if;
  perform private.proposals_page_target(p_proposal_id, p_use_case_id);
  perform private.proposals_page_limit('support');

  if p_proposal_id is not null then
    if p_on then
      insert into public.supports (proposal_id, voter) values (p_proposal_id, p_voter) on conflict do nothing;
    else
      delete from public.supports where proposal_id = p_proposal_id and voter = p_voter;
    end if;
    select count(*) into v_count from public.supports where proposal_id = p_proposal_id;
  else
    if p_on then
      insert into public.supports (use_case_id, voter) values (p_use_case_id, p_voter) on conflict do nothing;
    else
      delete from public.supports where use_case_id = p_use_case_id and voter = p_voter;
    end if;
    select count(*) into v_count from public.supports where use_case_id = p_use_case_id;
  end if;

  return jsonb_build_object('supported', p_on, 'support_count', v_count);
end;
$$;

create function public.add_entry_comment(
  p_body text,
  p_author_name text,
  p_proposal_id uuid default null,
  p_use_case_id uuid default null,
  p_trap text default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_body text;
  v_author text;
  v_id uuid;
begin
  perform private.proposals_page_trap(p_trap);
  perform private.proposals_page_target(p_proposal_id, p_use_case_id);
  v_author := private.proposals_page_text(p_author_name, 'Your name', 120, true);
  v_body := private.proposals_page_text(p_body, 'Comment', 2000, true);
  perform private.proposals_page_limit('content');

  insert into public.comments (proposal_id, use_case_id, body, author_name)
  values (p_proposal_id, p_use_case_id, v_body, v_author)
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end;
$$;

-- Editing: by the browser that holds the entry's edit key, or by a library admin. The email
-- address given with an entry is not changed here.

-- The links become the ones given. The rows become the ones given, in their order: a row sent with
-- its id keeps that id (so use cases that picked it keep their pick); a row sent without one is new;
-- a row not sent is removed, with every use case's pick of it. Leaving out p_links or p_rows, or
-- sending JSON null, keeps the links or rows as they are; an empty array removes them all.
create function public.edit_proposal(
  p_id uuid,
  p_name text,
  p_purpose text,
  p_status text,
  p_author_name text,
  p_has_schema boolean default false,
  p_has_tool boolean default false,
  p_has_convention boolean default false,
  p_also_known_as text default null,
  p_field text default null,
  p_written_as text default null,
  p_repository text default null,
  p_branch text default null,
  p_pull_request text default null,
  p_commit text default null,
  p_version text default null,
  p_compared_against text default null,
  p_core_relation text default null,
  p_contact text default null,
  p_links jsonb default null,
  p_rows jsonb default null,
  p_edit_key text default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin boolean := coalesce(private.is_library_admin(), false);
  v_hidden boolean;
  v_name text;
  v_aka text;
  v_purpose text;
  v_field text;
  v_status text;
  v_schema boolean := coalesce(p_has_schema, false);
  v_tool boolean := coalesce(p_has_tool, false);
  v_convention boolean := coalesce(p_has_convention, false);
  v_written text;
  v_repo text;
  v_branch text;
  v_pr text;
  v_commit text;
  v_version text;
  v_compared text;
  v_relation text;
  v_contact text;
  v_links jsonb;
  v_rows jsonb;
  v_author text;
  v_stray integer;
  v_keep_links boolean := p_links is null or jsonb_typeof(p_links) = 'null';
  v_keep_rows boolean := p_rows is null or jsonb_typeof(p_rows) = 'null';
begin
  -- The key comes first, so that without it a hidden entry and a missing one look the same.
  if not private.proposals_page_may_edit(p_id, null, p_edit_key) then
    raise exception 'This browser cannot edit that entry.';
  end if;
  select hidden into v_hidden from public.proposals where id = p_id;
  if not found then
    raise exception 'That entry does not exist.';
  end if;
  if v_hidden and not v_admin then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
  v_name := private.proposals_page_text(p_name, 'Name', 120, true);
  v_aka := private.proposals_page_text(p_also_known_as, 'Also known as', 200, false);
  v_purpose := private.proposals_page_text(p_purpose, 'What it is for', 2000, true);
  v_field := private.proposals_page_text(p_field, 'Field or domain', 120, false);
  v_status := private.proposals_page_status(p_status);
  v_written := private.proposals_page_text(p_written_as, 'Written as', 200, false);
  v_repo := private.proposals_page_link(p_repository, 'Repository', false);
  v_branch := private.proposals_page_text(p_branch, 'Branch', 200, false);
  v_pr := private.proposals_page_link(p_pull_request, 'Pull request', false);
  v_commit := private.proposals_page_commit(p_commit);
  v_version := private.proposals_page_text(p_version, 'Version', 200, false);
  v_compared := private.proposals_page_text(p_compared_against, 'Compared against', 300, false);
  v_relation := private.proposals_page_text(p_core_relation, 'How it relates to the core', 2000, false);
  v_contact := private.proposals_page_text(p_contact, 'Who to talk to', 300, false);
  if not v_keep_links then
    v_links := private.proposals_page_links(p_links);
  end if;
  if not v_keep_rows then
    v_rows := private.proposals_page_rows(p_rows);
    if not v_schema and jsonb_array_length(v_rows) > 0 then
      raise exception 'Rows belong to a schema: tick “Schema” to keep them.';
    end if;
    select min(t.o) into v_stray
      from jsonb_array_elements(v_rows) with ordinality as t(e, o)
     where t.e ->> 'id' is not null
       and not exists (select 1 from public.proposal_rows r
                        where r.id = (t.e ->> 'id')::uuid and r.proposal_id = p_id);
    if v_stray is not null then
      raise exception 'Row % is no longer part of this proposal. Reload the page. Then try again.', v_stray;
    end if;
  end if;
  v_author := private.proposals_page_text(p_author_name, 'Your name', 120, true);
  if not v_admin then
    -- One unit, plus one for every 10 rows sent.
    perform private.proposals_page_limit('content',
      1 + case when v_keep_rows then 0 else ceil(jsonb_array_length(v_rows) / 10.0)::integer end);
  end if;

  -- Unticking the schema removes it, with its rows and every use case's picks of them.
  if not v_schema then
    delete from public.proposal_schema where proposal_id = p_id;
  end if;
  update public.proposals
     set name = v_name, also_known_as = v_aka, purpose = v_purpose, field = v_field, status = v_status,
         has_schema = v_schema, has_tool = v_tool, has_convention = v_convention, version = v_version,
         compared_against = v_compared, core_relation = v_relation, contact = v_contact,
         author_name = v_author, updated_at = now()
   where id = p_id;
  if v_schema then
    perform private.proposals_page_put_schema(p_id, v_written, v_repo, v_branch, v_pr, v_commit);
  end if;

  if not v_keep_links then
    delete from public.proposal_links where proposal_id = p_id;
    insert into public.proposal_links (proposal_id, sort_order, label, url)
    select p_id, x.sort_order, x.label, x.url
      from jsonb_to_recordset(v_links) as x(label text, url text, sort_order smallint);
  end if;

  if v_keep_rows then
    return jsonb_build_object('id', p_id);
  end if;
  delete from public.proposal_rows r
   where r.proposal_id = p_id
     and not exists (select 1 from jsonb_array_elements(v_rows) as t(e)
                      where t.e ->> 'id' is not null and (t.e ->> 'id')::uuid = r.id);
  update public.proposal_rows r
     set sort_order = x.sort_order, name = x.name, kind = x.kind, standing = x.standing,
         core_term = x.core_term, note = x.note
    from jsonb_to_recordset(v_rows) as x(id uuid, name text, kind text, standing text, core_term text,
                                         note text, sort_order smallint)
   where x.id is not null and r.id = x.id and r.proposal_id = p_id;
  insert into public.proposal_rows (proposal_id, sort_order, name, kind, standing, core_term, note)
  select p_id, x.sort_order, x.name, x.kind, x.standing, x.core_term, x.note
    from jsonb_to_recordset(v_rows) as x(id uuid, name text, kind text, standing text, core_term text,
                                         note text, sort_order smallint)
   where x.id is null;

  return jsonb_build_object('id', p_id);
end;
$$;

-- The use case's proposal and row picks become the ones given; picks of hidden proposals are kept.
-- Leaving out p_row_ids (or sending null) keeps the row picks as they are, except those of an
-- proposal the edit unpicks; an empty array removes them all.
create function public.edit_use_case(
  p_id uuid,
  p_title text,
  p_goal text,
  p_gap text,
  p_author_name text,
  p_field text default null,
  p_proposal_ids uuid[] default '{}',
  p_row_ids uuid[] default null,
  p_edit_key text default null
) returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_admin boolean := coalesce(private.is_library_admin(), false);
  v_hidden boolean;
  v_title text;
  v_goal text;
  v_gap text;
  v_field text;
  v_author text;
  v_ids uuid[];
  v_rows uuid[];
  v_keep_picks boolean := p_row_ids is null;
begin
  -- The key comes first, so that without it a hidden entry and a missing one look the same.
  if not private.proposals_page_may_edit(null, p_id, p_edit_key) then
    raise exception 'This browser cannot edit that entry.';
  end if;
  select hidden into v_hidden from public.use_cases where id = p_id;
  if not found then
    raise exception 'That entry does not exist.';
  end if;
  if v_hidden and not v_admin then
    raise exception 'That entry is no longer listed. Reload the page.';
  end if;
  v_title := private.proposals_page_text(p_title, 'Title', 200, true);
  v_goal := private.proposals_page_text(p_goal, 'What you are trying to do', 2000, false);
  v_gap := private.proposals_page_text(p_gap, 'What is missing today', 2000, false);
  v_field := private.proposals_page_text(p_field, 'Field or domain', 120, false);
  v_ids := array(select distinct x from unnest(coalesce(p_proposal_ids, '{}'::uuid[])) as x where x is not null);
  if cardinality(v_ids) > 50 then
    raise exception 'Pick at most 50 proposals.';
  end if;
  if exists (select 1 from unnest(v_ids) as x
              where not exists (select 1 from public.proposals e where e.id = x and not e.hidden)) then
    raise exception 'One of the proposals you picked is no longer listed. Reload the page. Then try again.';
  end if;
  if not v_keep_picks then
    v_rows := private.proposals_page_row_picks(p_row_ids, v_ids);
  end if;
  v_author := private.proposals_page_text(p_author_name, 'Your name', 120, true);
  if not v_admin then
    -- One unit, plus one for every 20 row picks sent.
    perform private.proposals_page_limit('content',
      1 + case when v_keep_picks then 0 else ceil(cardinality(v_rows) / 20.0)::integer end);
  end if;

  update public.use_cases
     set title = v_title, goal = v_goal, gap = v_gap, field = v_field, author_name = v_author, updated_at = now()
   where id = p_id;

  -- Unpicking a proposal also drops the use case's picks of its rows (foreign key, on delete cascade).
  delete from public.proposal_use_cases l
   where l.use_case_id = p_id
     and l.proposal_id <> all (v_ids)
     and exists (select 1 from public.proposals e where e.id = l.proposal_id and not e.hidden);
  insert into public.proposal_use_cases (use_case_id, proposal_id)
  select p_id, x from unnest(v_ids) as x
  on conflict do nothing;

  if v_keep_picks then
    return jsonb_build_object('id', p_id);
  end if;
  delete from public.use_case_rows p
   where p.use_case_id = p_id
     and p.row_id <> all (v_rows)
     and exists (select 1 from public.proposals e where e.id = p.proposal_id and not e.hidden);
  insert into public.use_case_rows (use_case_id, proposal_id, row_id)
  select p_id, r.proposal_id, r.id from public.proposal_rows r where r.id = any (v_rows)
  on conflict do nothing;

  return jsonb_build_object('id', p_id);
end;
$$;

-- Admins only ---------------------------------------------------------------------------------------

-- Whether the signed-in account may moderate the page; false for everyone else.
create function public.can_moderate_entries()
  returns boolean
  language sql stable security definer set search_path = ''
as $$
  select coalesce(private.is_library_admin(), false);
$$;

create function public.edit_entry_comment(p_id uuid, p_body text, p_author_name text)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_body text;
  v_author text;
begin
  if not coalesce(private.is_library_admin(), false) then
    raise exception 'Only library admins can edit comments.';
  end if;
  v_author := private.proposals_page_text(p_author_name, 'Name', 120, true);
  v_body := private.proposals_page_text(p_body, 'Comment', 2000, true);
  update public.comments set body = v_body, author_name = v_author, updated_at = now() where id = p_id;
  if not found then
    raise exception 'That comment does not exist.';
  end if;
  return jsonb_build_object('id', p_id);
end;
$$;

-- Hide (p_hidden true) or show again (p_hidden false) a proposal, a use case, or a comment.
create function public.set_entry_hidden(p_kind text, p_id uuid, p_hidden boolean)
  returns jsonb
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not coalesce(private.is_library_admin(), false) then
    raise exception 'Only library admins can hide or show entries.';
  end if;
  if p_hidden is null then
    raise exception 'Say whether to hide or show.';
  end if;
  if p_kind = 'proposal' then
    update public.proposals set hidden = p_hidden where id = p_id;
  elsif p_kind = 'use_case' then
    update public.use_cases set hidden = p_hidden where id = p_id;
  elsif p_kind = 'comment' then
    update public.comments set hidden = p_hidden where id = p_id;
  else
    raise exception 'Unknown kind of entry.';
  end if;
  if not found then
    raise exception 'That entry does not exist.';
  end if;
  return jsonb_build_object('id', p_id, 'hidden', p_hidden);
end;
$$;

-- What admins have hidden, so they can show it again.
create function public.hidden_entries()
  returns jsonb
  language plpgsql stable security definer set search_path = ''
as $$
begin
  if not coalesce(private.is_library_admin(), false) then
    raise exception 'Only library admins can see hidden entries.';
  end if;
  return jsonb_build_object(
    'proposals', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'author_name', e.author_name,
                                          'created_at', e.created_at) order by e.created_at desc, e.id desc)
        from public.proposals e where e.hidden), '[]'::jsonb),
    'use_cases', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'author_name', u.author_name,
                                          'created_at', u.created_at) order by u.created_at desc, u.id desc)
        from public.use_cases u where u.hidden), '[]'::jsonb),
    'comments', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'author_name', c.author_name,
                                          'proposal_id', c.proposal_id, 'use_case_id', c.use_case_id,
                                          'created_at', c.created_at) order by c.created_at desc, c.id desc)
        from public.comments c where c.hidden), '[]'::jsonb)
  );
end;
$$;

-- Who may call what: every visitor may call these functions; each one checks the rest itself.
revoke execute on function public.add_proposal, public.add_use_case, public.set_entry_support,
  public.add_entry_comment, public.edit_proposal, public.edit_use_case, public.can_moderate_entries,
  public.edit_entry_comment, public.set_entry_hidden, public.hidden_entries
  from public, anon, authenticated;
grant execute on function public.add_proposal, public.add_use_case, public.set_entry_support,
  public.add_entry_comment, public.edit_proposal, public.edit_use_case, public.can_moderate_entries,
  public.edit_entry_comment, public.set_entry_hidden, public.hidden_entries
  to anon, authenticated;

-- The hourly clean-up --------------------------------------------------------------------------------
-- The job deletes write-limit rows older than a day, so an address is kept for about a day even when
-- nobody writes. If the job is not there afterwards, this migration fails instead of leaving the
-- addresses kept for longer than the privacy page says.

select cron.schedule('proposals-page-forget-writes', '0 * * * *',
                     'select private.proposals_page_forget_writes()');

do $$
begin
  if not exists (select 1 from cron.job
                  where jobname = 'proposals-page-forget-writes'
                    and schedule = '0 * * * *'
                    and command = 'select private.proposals_page_forget_writes()'
                    and active) then
    raise exception 'The hourly job that forgets old write-limit rows was not scheduled.';
  end if;
end;
$$;
