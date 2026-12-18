#!/usr/bin/env python3
"""Generate the Supabase migrations that add the MIRA Adoption Map to the landing-page project.

Usage:
  python3 create_supabase.py schema [-o FILE]                  # tables, links, access rules, views
  python3 create_supabase.py data [-o FILE]                    # rows of seed.json
  python3 create_supabase.py votes [-o FILE]                   # member votes on use cases (kept separate)

The migrations run on top of the landing-page migrations (library, proposals page, entry versions)
and follow their conventions: tables in public, choices as text with check constraints, length limits,
row-level security, and private.* helpers.

How schema.json maps to the project:
  - Use Cases are the proposals page's public.use_cases: Name is its title, the other fields are
    added as columns, and goal and gap become optional.
  - Proposals are the proposals page's public.proposals: Name, Purpose and Status are its own columns,
    Kinds sets has_schema, has_tool and has_convention, Use cases fills public.proposal_use_cases, and
    the other fields are added as columns (helps_role, tool_id) and a link table (proposal_processes).
  - Members are the library's public.members; their other fields go in public.member_profiles.
  - Every other table becomes a table of its own, with a uuid id, created_at, updated_at, created_by.
  - A link with "cardinality": "one" becomes a column <field>_id; any other link a link table
    <table>_<field> (with a position if "ordered"); a link to Members points to public.members (user_id).

Who can do what:
  - Anyone can read the map, except Leads (members only). Use cases are read through the view
    public.use_case_map, which leaves hidden ones out, as the proposals page's views do.
  - Members can add, change and remove rows of the map, add use cases, and change a use case's map
    columns. Its title, goal, gap, field and author stay with the author's edit key and the admins.
  - A member's change to a use case's texts makes a new version, as an edit on the page does.
  - Members read all profiles and change their own.
"""
import argparse
import json
import os
import re
import sys
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
LINK = "multipleRecordLinks"
SELECTS = ("singleSelect", "multipleSelects")


def load(name):
    with open(os.path.join(HERE, name), encoding="utf-8") as f:
        return json.load(f)


def primary(table):
    return table["fields"][0]["name"]


def coverage_label(row):
    tool = ", ".join(row.get("Tool", []))
    target = ", ".join(row.get("Use case") or row.get("Process") or [])
    return f"{tool} → {target}"


def validate(schema, seed):
    """Return a list of problems in schema.json / seed.json."""
    errors = []
    tables = {t["name"]: t for t in schema["tables"]}

    # Field names per table, including inverse link fields created on the target table.
    names = {t: [f["name"] for f in tables[t]["fields"]] for t in tables}
    for t in tables.values():
        if t["fields"][0]["type"] == LINK:
            errors.append(f"{t['name']}: primary field cannot be a link")
        for f in t["fields"]:
            if f["type"] != LINK:
                continue
            if f["linkedTable"] not in tables:
                errors.append(f"{t['name']}.{f['name']}: unknown linked table {f['linkedTable']}")
            elif f.get("inverseName"):
                names[f["linkedTable"]].append(f["inverseName"])
    for t, fields in names.items():
        lowered = [n.lower() for n in fields]
        for n in sorted(set(n for n in lowered if lowered.count(n) > 1)):
            errors.append(f"{t}: duplicate field name {n!r} (field names are case-insensitive)")

    # Seed rows.
    keys = {}
    for tname, rows in seed.items():
        if tname not in tables:
            errors.append(f"seed: unknown table {tname}")
            continue
        pk = primary(tables[tname])
        seen = [r.get(pk) or (coverage_label(r) if tname == "Coverage" else None) for r in rows]
        for k in sorted(set(k for k in seen if k and seen.count(k) > 1)):
            errors.append(f"seed {tname}: duplicate {pk} {k!r}")
        if None in seen:
            errors.append(f"seed {tname}: a row has no {pk}")
        keys[tname] = set(seen)

    for tname, rows in seed.items():
        if tname not in tables:
            continue
        fields = {f["name"]: f for f in tables[tname]["fields"]}
        for r in rows:
            label = r.get(primary(tables[tname])) or coverage_label(r)
            for fname, value in r.items():
                f = fields.get(fname)
                if f is None:
                    errors.append(f"seed {tname} / {label}: unknown field {fname!r}")
                elif f["type"] == LINK:
                    if f.get("cardinality") == "one" and len(value) > 1:
                        errors.append(f"seed {tname} / {label}: {fname} takes one {f['linkedTable']} row, not {len(value)}")
                    for target in value:
                        if target not in keys.get(f["linkedTable"], ()):
                            errors.append(f"seed {tname} / {label}: {fname} → no {f['linkedTable']} row named {target!r}")
                elif f["type"] in SELECTS:
                    choices = {c["name"] for c in f["options"]["choices"]}
                    for v in value if isinstance(value, list) else [value]:
                        if v not in choices:
                            errors.append(f"seed {tname} / {label}: {fname} value {v!r} not in choices")
    return errors


USE_CASES = "Use Cases"
PROPOSALS = "Proposals"
MEMBERS = "Members"
VOTES = "Priority Votes"
PRIVATE_TABLES = {"Leads"}
TABLE_NAMES = {USE_CASES: "use_cases", PROPOSALS: "proposals", MEMBERS: "members", "Adoption Value": "adoption_values"}
USE_CASE_COLUMNS = {"Name": "title"}
# Proposals' fields that are the proposals page's own columns, and how their values map.
PROPOSAL_COLUMNS = {"Name": "name", "Purpose": "purpose", "Status": "status"}
PROPOSAL_STATUS = {"Idea": "idea", "Experimenting": "experimenting", "In use": "in_use"}
PROPOSAL_KINDS = {"Schema": "has_schema", "Tool": "has_tool", "Convention": "has_convention"}
PAGE_TABLES = (USE_CASES, PROPOSALS)       # tables the proposals page creates; the map adds columns
PAGE_LINKS = {"public.proposal_use_cases"}  # link tables the proposals page creates and writes
MEMBER_SKIP = {"Name", "Airtable user"}  # public.members already has display_name and email
AUTHOR = "MIRA adoption map"
ID_NAMESPACE = uuid.UUID("6f1d3c2e-8b1a-4d0e-9a51-2a7d0c1b9e44")
LIMITS = {"singleLineText": 200, "multilineText": 5000, "url": 500}
MEMBER = "(select private.is_member())"


def snake(name):
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


def singular(name):
    s = snake(name)
    if s.endswith("sses"):
        return s[:-2]
    return s[:-1] if s.endswith("s") and not s.endswith("ss") else s


def q(value):
    """A SQL string literal."""
    return "'" + str(value).replace("'", "''") + "'"


class Model:
    """Names of everything schema.json becomes in Postgres."""

    def __init__(self, schema):
        self.schema = schema
        self.tables = {t["name"]: t for t in schema["tables"]}
        self.computed = {(m["table"], m["name"]) for m in schema.get("manualFields", [])
                         if m["type"].startswith("Formula (convert existing primary")}

    def table(self, tname):
        return "public." + TABLE_NAMES.get(tname, snake(tname))

    def key(self, tname):
        return "user_id" if tname == MEMBERS else "id"

    def ref(self, tname):
        """The column naming a row of tname from another table."""
        return "user_id" if tname == MEMBERS else singular(tname) + "_id"

    def fields(self, tname):
        return [f for f in self.tables[tname]["fields"] if (tname, f["name"]) not in self.computed]

    def plain(self, tname):
        """Fields that are columns of the table itself (not links, not skipped)."""
        return [f for f in self.fields(tname)
                if f["type"] not in (LINK, "singleCollaborator")
                and not (tname == MEMBERS and f["name"] in MEMBER_SKIP)]

    def column(self, tname, f):
        if tname == USE_CASES and f["name"] in USE_CASE_COLUMNS:
            return USE_CASE_COLUMNS[f["name"]]
        if tname == PROPOSALS and f["name"] in PROPOSAL_COLUMNS:
            return PROPOSAL_COLUMNS[f["name"]]
        if f["type"] == LINK and self.single(f):
            return "user_id" if f["linkedTable"] == MEMBERS else snake(f["name"]) + "_id"
        return snake(f["name"])

    @staticmethod
    def single(f):
        return f.get("cardinality") == "one"

    def junction(self, tname, f):
        """(table, source column, target column) of a link with several rows."""
        source, target = self.ref(tname), self.ref(f["linkedTable"])
        if target == source:
            target = snake(f["name"]) + "_id"
        return f"public.{singular(tname)}_{snake(f['name'])}", source, target

    def junctions(self, skip=(VOTES,)):
        for tname in self.tables:
            if tname in skip:
                continue
            for f in self.fields(tname):
                if f["type"] == LINK and not self.single(f):
                    yield tname, f

    def map_columns(self, tname):
        """Plain fields the map adds as columns to a table of the proposals page."""
        own = USE_CASE_COLUMNS if tname == USE_CASES else {**PROPOSAL_COLUMNS, "Kinds": None}
        return [f for f in self.plain(tname) if f["name"] not in own]

    def is_private(self, tname, f=None):
        return tname in PRIVATE_TABLES or (f is not None and f["linkedTable"] in PRIVATE_TABLES)

    def versioned(self):
        """The use case's added texts: changing them makes a new version."""
        return [self.column(USE_CASES, f) for f in self.plain(USE_CASES)
                if f["type"] == "multilineText" and f["name"] not in USE_CASE_COLUMNS]


def column_sql(model, tname, f, is_primary=False):
    """Type, default and checks of a plain field."""
    col = model.column(tname, f)
    t = f["type"]
    if t in LIMITS:
        checks = [f"char_length({col}) <= {LIMITS[t]}"]
        if t == "url":
            checks.append(f"{col} ~ '^https://[^[:space:]]+$'")
        if is_primary:
            return f"text not null unique check (btrim({col}) <> '' and {' and '.join(checks)})"
        return f"text check ({' and '.join(checks)})"
    if t == "checkbox":
        return "boolean not null default false"
    if t == "rating":
        return f"smallint check ({col} between 1 and {f['options'].get('max', 5)})"
    choices = ", ".join(q(c["name"]) for c in f["options"]["choices"])
    if t == "singleSelect":
        return f"text check ({col} in ({choices}))"
    if t == "multipleSelects":
        return f"text[] not null default '{{}}' check ({col} <@ array[{choices}])"
    raise ValueError(f"{tname}.{f['name']}: unsupported type {t}")


def comment(target, text):
    return f"comment on {target} is {q(text)};" if text else None


# Schema ------------------------------------------------------------------------------------------

def emit_schema(model):
    out = [f"""-- The MIRA Adoption Map: the processes of science, the personas in it, their use cases, the tools
-- that serve them, and the value of adopting MIRA. Generated by create_supabase.py from schema.json
-- (in supabase/adoption-map/); change those rather than this file.
--
-- Use cases are the proposals page's public.use_cases, so the page and the map share one list:
-- the map adds its columns there, and the use cases it brings show on the page like any other.
-- Proposals are the proposals page's public.proposals: the map's tool coverage is proposals holding a
-- tool. The map adds the tool, the roles it helps, and the processes it serves.
-- Members are the library's public.members; the map adds their profiles.
--
-- Who can do what:
-- - Anyone can read the map, except leads (members only). Use cases are read through
--   public.use_case_map, which leaves hidden ones out, as the proposals page's views do.
-- - Members can add, change and remove rows of the map, add use cases, and change the map's columns of
--   any use case. A use case's title, goal, gap, field and author stay as the proposals page has them:
--   only its edit key or an admin changes them, through edit_use_case.
-- - A member's change to a use case's texts (narrative, practices, benefit) makes a new version, kept
--   like the page's own versions; changing how a use case is classified or linked does not.
-- - Members read every profile and change their own.

-- Helpers -------------------------------------------------------------------------------------------

-- The member the signed-in account stands for: a second (alias) account counts as its member.
create function private.current_member_id() returns uuid
  language sql stable security definer set search_path = ''
as $$
  select coalesce(m.alias_of, m.user_id) from public.members m where m.user_id = (select auth.uid());
$$;

-- Keeps who made a row and when; moves updated_at.
create function private.adoption_before_update() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function private.current_member_id(), private.adoption_before_update()
  from public, anon, authenticated;
grant execute on function private.current_member_id() to authenticated;
"""]

    out.append("-- Tables --------------------------------------------------------------------------------------------\n")
    for tname, t in model.tables.items():
        if tname in (*PAGE_TABLES, MEMBERS, VOTES):
            continue
        out += emit_table(model, tname, t)

    out.append("-- Use cases: the map's columns on the proposals page's table ---------------------------------------\n")
    out.append("-- The map's use cases have no goal or gap of their own.")
    out.append("alter table public.use_cases alter column goal drop not null, alter column gap drop not null;")
    for f in model.plain(USE_CASES):
        if f["name"] in USE_CASE_COLUMNS:
            continue
        col = model.column(USE_CASES, f)
        out.append(f"alter table public.use_cases add column {col} {column_sql(model, USE_CASES, f)};")
        out.append(comment(f"column public.use_cases.{col}", f.get("description")))
    out.append("")

    out.append("-- Proposals: the map's columns on the proposals page's table ---------------------------------------\n")
    for f in model.map_columns(PROPOSALS):
        col = model.column(PROPOSALS, f)
        out.append(f"alter table public.proposals add column {col} {column_sql(model, PROPOSALS, f)};")
        out.append(comment(f"column public.proposals.{col}", f.get("description")))
    for f in model.fields(PROPOSALS):
        if f["type"] == LINK and model.single(f):
            col, target = model.column(PROPOSALS, f), f["linkedTable"]
            out.append(f"alter table public.proposals add column {col} uuid references {model.table(target)} "
                       f"({model.key(target)}) on delete set null;")
            out.append(comment(f"column public.proposals.{col}", f.get("description")))
            out.append(f"create index on public.proposals ({col});")
    out.append("")

    out.append("-- Member profiles -------------------------------------------------------------------------------------\n")
    cols = ["  user_id uuid primary key references public.members (user_id) on delete cascade"]
    cols += [f"  {model.column(MEMBERS, f)} {column_sql(model, MEMBERS, f)}" for f in model.plain(MEMBERS)]
    cols.append("  updated_at timestamptz not null default now()")
    out.append("create table public.member_profiles (\n" + ",\n".join(cols) + "\n);")
    out.append(comment("table public.member_profiles", "What members say about themselves, shown to other members."))
    for f in model.plain(MEMBERS):
        out.append(comment(f"column public.member_profiles.{model.column(MEMBERS, f)}", f.get("description")))
    out.append("")

    out.append("-- Links with more than one row: one link table each ---------------------------------------------\n")
    for tname, f in model.junctions():
        jt, source, target = model.junction(tname, f)
        if jt in PAGE_LINKS:
            continue
        linked = f["linkedTable"]
        cols = [f"  {source} uuid not null references {model.table(tname)} ({model.key(tname)}) on delete cascade",
                f"  {target} uuid not null references {model.table(linked)} ({model.key(linked)}) on delete cascade"]
        if f.get("ordered"):
            cols.append("  position integer not null default 0")
        cols.append(f"  primary key ({source}, {target})")
        out.append(f"create table {jt} (\n" + ",\n".join(cols) + "\n);")
        out.append(f"create index on {jt} ({target});")
        note = f"{tname}: {f['name']} → {linked}"
        if f.get("inverseName"):
            note += f" (seen from {linked}: {f['inverseName']})"
        if f.get("description"):
            note += ". " + f["description"]
        out.append(comment(f"table {jt}", note))
        out.append("")

    out.append(emit_use_case_versions(model))
    out.append(emit_views(model))
    out.append(emit_access(model))
    return "\n".join(x for x in out if x is not None)


def emit_table(model, tname, t):
    name = model.table(tname)
    fields = model.fields(tname)
    cols = ["  id uuid primary key default gen_random_uuid()"]
    for i, f in enumerate(fields):
        if f["type"] == LINK:
            if model.single(f):
                target = f["linkedTable"]
                cols.append(f"  {model.column(tname, f)} uuid references {model.table(target)} ({model.key(target)}) "
                            "on delete set null")
            continue
        cols.append(f"  {model.column(tname, f)} {column_sql(model, tname, f, is_primary=i == 0)}")
    cols += ["  created_at timestamptz not null default now()",
             "  updated_at timestamptz not null default now()",
             "  created_by uuid default auth.uid() references auth.users (id) on delete set null"]
    out = [f"create table {name} (\n" + ",\n".join(cols) + "\n);",
           comment(f"table {name}", t["description"])]
    for f in fields:
        if f["type"] != LINK or model.single(f):
            out.append(comment(f"column {name}.{model.column(tname, f)}", f.get("description")))
        if f["type"] == LINK and model.single(f):
            out.append(f"create index on {name} ({model.column(tname, f)});")
    out.append(f"create trigger adoption_before_update before update on {name} "
               "for each row execute function private.adoption_before_update();")
    out.append("")
    return out


def emit_use_case_versions(model):
    texts = model.versioned()
    fields = ", ".join(f"'{c}', u.{c}" for c in texts)
    changed = " or ".join(f"new.{c} is distinct from old.{c}" for c in texts)
    return f"""-- Use case versions -----------------------------------------------------------------------------------
-- A use case's version holds what a visitor sees of it; the map's texts are part of that from now on.
-- (Versions kept before this migration simply lack them.)

create or replace function private.proposals_page_use_case_fields(p_id uuid)
  returns jsonb
  language sql stable set search_path = ''
as $$
  select jsonb_build_object('title', u.title, 'goal', u.goal, 'gap', u.gap, 'field', u.field,
                            'author_name', u.author_name, {fields})
    from public.use_cases u
   where u.id = p_id;
$$;

-- The proposals page's functions make their own versions. A member's direct change of these texts
-- makes one too: the version number moves before the change is written, and the version is kept
-- after. Changes made inside the page's functions (which run as their owner) are left to them.
create function private.use_cases_member_version() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated' and ({changed}) then
    new.version_no := old.version_no + 1;
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create function private.keep_member_use_case_version(p_id uuid, p_no integer, p_full boolean)
  returns void
  language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not coalesce(private.is_member(), false) then
    raise exception 'Only members can change the map.';
  end if;
  perform private.proposals_page_keep_version(null, p_id, p_no, p_full);
end;
$$;

create function private.use_cases_keep_member_version() returns trigger
  language plpgsql set search_path = ''
as $$
begin
  if current_user = 'authenticated'
     and (tg_op = 'INSERT' or new.version_no is distinct from old.version_no) then
    perform private.keep_member_use_case_version(new.id, new.version_no, tg_op = 'INSERT');
  end if;
  return null;
end;
$$;

revoke execute on function private.use_cases_member_version(), private.keep_member_use_case_version,
  private.use_cases_keep_member_version() from public, anon, authenticated;
grant execute on function private.keep_member_use_case_version to authenticated;

create trigger use_cases_member_version before update on public.use_cases
  for each row execute function private.use_cases_member_version();
create trigger use_cases_keep_member_version after insert or update on public.use_cases
  for each row execute function private.use_cases_keep_member_version();
"""


def emit_views(model):
    uc_cols = [model.column(USE_CASES, f) for f in model.plain(USE_CASES) if f["name"] not in USE_CASE_COLUMNS]
    links = []
    for f in model.fields(USE_CASES):
        if f["type"] == LINK and not model.single(f):
            jt, source, target = model.junction(USE_CASES, f)
            order = "j.position, " if f.get("ordered") else ""
            links.append(f"  coalesce((select jsonb_agg(j.{target} order by {order}j.{target}) from {jt} j\n"
                         f"             where j.{source} = u.id), '[]'::jsonb) as {snake(f['name'])}")
    proc_link, pp_src, pp_tgt = model.junction(PROPOSALS, next(f for f in model.fields(PROPOSALS) if f["name"] == "Processes"))
    in_use_tool = "p.has_tool and p.status = 'in_use' and not p.hidden"
    return f"""-- What visitors read -------------------------------------------------------------------------------
-- use_case_map reads with its owner's rights (security_invoker off), like the proposals page's views,
-- so that it can leave out hidden use cases while visitors have no rights on use_cases. Links name the
-- rows they point to by id; Composed of keeps its order. tools_now counts the proposals holding a tool
-- that is in use for the use case, and gap says that there is none.

create view public.use_case_map with (security_invoker = false, security_barrier = true) as
select
  u.id, u.title, {', '.join('u.' + c for c in uc_cols)},
{',\n'.join(links)},
  (select count(*) from public.proposal_use_cases l join public.proposals p on p.id = l.proposal_id
    where l.use_case_id = u.id and {in_use_tool})::integer as tools_now,
  not exists (select 1 from public.proposal_use_cases l join public.proposals p on p.id = l.proposal_id
               where l.use_case_id = u.id and {in_use_tool}) as gap
from public.use_cases u
where not u.hidden;

-- The same for processes. It reads proposals, which visitors cannot read, so it too reads with its
-- owner's rights.
create view public.process_status with (security_invoker = false, security_barrier = true) as
select pr.id, pr.name,
       count(p.id)::integer as tools_now,
       count(p.id) = 0 as gap
  from public.processes pr
  left join {proc_link} pp on pp.{pp_tgt} = pr.id
  left join public.proposals p on p.id = pp.{pp_src} and {in_use_tool}
 group by pr.id;
"""


def emit_access(model):
    out = ["-- Access ------------------------------------------------------------------------------------------\n"]
    tables = [(tname, model.table(tname), None) for tname in model.tables if tname not in (*PAGE_TABLES, MEMBERS, VOTES)]
    tables += [(tname, model.junction(tname, f)[0], f) for tname, f in model.junctions()
               if model.junction(tname, f)[0] not in PAGE_LINKS]
    for tname, name, f in tables:
        out.append(f"alter table {name} enable row level security;")
        out.append(f"revoke all on {name} from public, anon, authenticated;")
        out.append(f"grant select, insert, update, delete on {name} to authenticated;")
        if model.is_private(tname, f):
            out.append(f'create policy "Members can read" on {name} for select to authenticated using ({MEMBER});')
        elif tname in PAGE_TABLES:
            # Use cases and proposals may be hidden; visitors read their links through the views.
            out.append(f'create policy "Members can read" on {name} for select to authenticated using ({MEMBER});')
        else:
            out.append(f"grant select on {name} to anon;")
            out.append(f'create policy "Anyone can read" on {name} for select to anon, authenticated using (true);')
        if tname == MEMBERS:
            # What a member says about themselves: only they write it.
            own = f"{MEMBER} and user_id = (select private.current_member_id())"
            out.append(f'create policy "Members add their own" on {name} for insert to authenticated with check ({own});')
            out.append(f'create policy "Members change their own" on {name} for update to authenticated '
                       f'using ({own}) with check ({own});')
            out.append(f'create policy "Members remove their own" on {name} for delete to authenticated using ({own});')
        else:
            out.append(f'create policy "Members can add" on {name} for insert to authenticated with check ({MEMBER});')
            out.append(f'create policy "Members can change" on {name} for update to authenticated '
                       f'using ({MEMBER}) with check ({MEMBER});')
            out.append(f'create policy "Members can remove" on {name} for delete to authenticated using ({MEMBER});')
        out.append("")

    map_cols = [model.column(USE_CASES, f) for f in model.plain(USE_CASES) if f["name"] not in USE_CASE_COLUMNS]
    prop_cols = [model.column(PROPOSALS, f) for f in model.map_columns(PROPOSALS)]
    prop_cols += [model.column(PROPOSALS, f) for f in model.fields(PROPOSALS) if f["type"] == LINK and model.single(f)]
    admin = "(select private.is_library_admin())"
    out.append(f"""-- Use cases: members read them (admins also the hidden ones), add them, and change the map's columns.
-- Everything else stays as the proposals page set it: no grants to signed-out visitors, and the
-- title, goal, gap, field, author, hiding and version only through the page's functions.
grant select on public.use_cases to authenticated;
grant insert (title, goal, gap, field, author_name, {', '.join(map_cols)}) on public.use_cases to authenticated;
grant update ({', '.join(map_cols)}) on public.use_cases to authenticated;
create policy "Members can read" on public.use_cases for select to authenticated
  using ({MEMBER} and (not hidden or {admin}));
create policy "Members can add" on public.use_cases for insert to authenticated with check ({MEMBER});
create policy "Members can change the map" on public.use_cases for update to authenticated
  using ({MEMBER} and (not hidden or {admin})) with check ({MEMBER});

-- Proposals: members read them (admins also the hidden ones) and change the map's columns. Adding a
-- proposal, and its name, texts, kinds, rows, hiding and version, stay with the proposals page's functions.
grant select on public.proposals to authenticated;
grant update ({', '.join(prop_cols)}) on public.proposals to authenticated;
create policy "Members can read" on public.proposals for select to authenticated
  using ({MEMBER} and (not hidden or {admin}));
create policy "Members can change the map" on public.proposals for update to authenticated
  using ({MEMBER} and (not hidden or {admin})) with check ({MEMBER});

-- Profiles: members read them all and write their own.
alter table public.member_profiles enable row level security;
revoke all on public.member_profiles from public, anon, authenticated;
grant select, insert, update, delete on public.member_profiles to authenticated;
create policy "Members can read profiles" on public.member_profiles for select to authenticated using ({MEMBER});
create policy "Members write their own profile" on public.member_profiles for insert to authenticated
  with check ({MEMBER} and user_id = (select private.current_member_id()));
create policy "Members change their own profile" on public.member_profiles for update to authenticated
  using (user_id = (select private.current_member_id())) with check (user_id = (select private.current_member_id()));
create policy "Members remove their own profile" on public.member_profiles for delete to authenticated
  using (user_id = (select private.current_member_id()));

revoke all on public.use_case_map, public.process_status from public, anon, authenticated;
grant select on public.use_case_map, public.process_status to anon, authenticated;
""")
    return "\n".join(out)


# Votes -------------------------------------------------------------------------------------------

def emit_votes(model):
    t = model.tables[VOTES]
    ratings = [f for f in model.plain(VOTES) if f["type"] == "rating"]
    cols = ["  id uuid primary key default gen_random_uuid()",
            "  user_id uuid not null default private.current_member_id() references public.members (user_id) on delete cascade",
            "  use_case_id uuid not null references public.use_cases (id) on delete cascade",
            "  version_no integer not null check (version_no >= 1)"]
    cols += [f"  {model.column(VOTES, f)} {column_sql(model, VOTES, f)}" for f in model.plain(VOTES)]
    cols += ["  created_at timestamptz not null default now()",
             "  updated_at timestamptz not null default now()",
             "  unique (user_id, use_case_id)"]
    avgs = ",\n".join(f"       round(avg(v.{model.column(VOTES, f)}) filter (where v.version_no = u.version_no), 2) "
                      f"as avg_{model.column(VOTES, f)}" for f in ratings)
    own = f"{MEMBER} and user_id = (select private.current_member_id())"
    return f"""-- Member votes on use cases: one per member and use case, given to the use case's current version
-- (as a thumbs up is). Voting again after the use case changed moves the vote to the new version.
-- Generated by create_supabase.py from schema.json (in supabase/adoption-map/).

create table public.priority_votes (
{',\n'.join(cols)}
);
{comment("table public.priority_votes", t["description"]) or ""}
create index on public.priority_votes (use_case_id);

create function private.priority_votes_version() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  select u.version_no into new.version_no from public.use_cases u where u.id = new.use_case_id and not u.hidden;
  if not found then
    raise exception 'That use case is no longer listed. Reload the page.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke execute on function private.priority_votes_version() from public, anon, authenticated;
create trigger priority_votes_version before insert or update on public.priority_votes
  for each row execute function private.priority_votes_version();

alter table public.priority_votes enable row level security;
revoke all on public.priority_votes from public, anon, authenticated;
grant select, insert, update, delete on public.priority_votes to authenticated;
create policy "Members can read votes" on public.priority_votes for select to authenticated using ({MEMBER});
create policy "Members add their own votes" on public.priority_votes for insert to authenticated with check ({own});
create policy "Members change their own votes" on public.priority_votes for update to authenticated
  using ({own}) with check ({own});
create policy "Members remove their own votes" on public.priority_votes for delete to authenticated using ({own});

-- Totals for everyone, on each use case's current version; who voted what stays with members.
create view public.use_case_scores with (security_invoker = false, security_barrier = true) as
select u.id, u.title, u.version_no,
       count(v.id) filter (where v.version_no = u.version_no)::integer as votes,
       count(v.id) filter (where v.version_no <> u.version_no)::integer as earlier_votes,
{avgs},
       max(v.flywheel_contribution) filter (where v.version_no = u.version_no)
         - min(v.flywheel_contribution) filter (where v.version_no = u.version_no) as flywheel_spread,
       round(avg(v.flywheel_contribution) filter (where v.version_no = u.version_no)
             * avg(v.readiness) filter (where v.version_no = u.version_no), 2) as priority_score
  from public.use_cases u
  left join public.priority_votes v on v.use_case_id = u.id
 where not u.hidden
 group by u.id;
revoke all on public.use_case_scores from public, anon, authenticated;
grant select on public.use_case_scores to anon, authenticated;
"""


# Data --------------------------------------------------------------------------------------------
# Rows are {"key": ..., "values": {field: value}, "links": {field: [target keys]}}.
# A Members row's key is its email address, which is how it is matched to an account.

def seed_rows(model, seed):
    rows = {}
    for tname, records in seed.items():
        t = model.tables[tname]
        kinds = {f["name"]: f["type"] for f in t["fields"]}
        rows[tname] = []
        for r in records:
            key = email_of(r.get("Airtable user")) if tname == MEMBERS else (r.get(primary(t)) or coverage_label(r))
            rows[tname].append({"key": key,
                                "values": {k: v for k, v in r.items() if kinds[k] != LINK},
                                "links": {k: v for k, v in r.items() if kinds[k] == LINK}})
    names = {r["values"].get("Name"): r["key"] for r in rows.get(MEMBERS, [])}
    remap_member_links(model, rows, names)
    return rows


def remap_member_links(model, rows, keys):
    for tname, t in model.tables.items():
        for f in t["fields"]:
            if f["type"] == LINK and f["linkedTable"] == MEMBERS:
                for r in rows.get(tname, []):
                    if f["name"] in r["links"]:
                        r["links"][f["name"]] = [keys.get(k) for k in r["links"][f["name"]]]


def email_of(user):
    if isinstance(user, list):
        user = user[0] if user else None
    if isinstance(user, dict):
        user = user.get("email")
    return user.lower() if isinstance(user, str) and user else None



def row_id(tname, key):
    return str(uuid.uuid5(ID_NAMESPACE, f"{tname}/{key}"))


def literal(f, v):
    if f["type"] == "checkbox":
        return "true" if v else "false"
    if f["type"] == "rating":
        return str(int(v))
    if f["type"] == "multipleSelects":
        return "array[" + ", ".join(q(x) for x in v) + "]::text[]"
    return q(v)


def member_ref(email):
    return f"(select coalesce(m.alias_of, m.user_id) from public.members m where lower(m.email) = {q(email)})"


def emit_data(model, rows):
    warnings = []
    keys = {tname: {r["key"] for r in rs if r["key"]} for tname, rs in rows.items()}
    out = ["-- The MIRA Adoption Map's rows, from schema.json and seed.json (in supabase/adoption-map/).",
           "-- Generated by create_supabase.py. Ids are derived from the source rows, so running this twice",
           "-- fails on the first row instead of adding the rows again.",
           f"-- The use cases and proposals come in with \"{AUTHOR}\" as their author, and get their version 1.", ""]
    if rows.get(VOTES):
        warnings.append(f"{len(rows[VOTES])} votes left out: votes are a separate migration")
    no_email = sorted(r["values"].get("Name") or "(no name)" for r in rows.get(MEMBERS, []) if not r["key"])
    if no_email:
        warnings.append("members with no email, left out: " + ", ".join(no_email))

    def ok(tname, f, r, k):
        if k and k in keys.get(f["linkedTable"], ()):
            return True
        warnings.append(f"{tname} {r['key']}: {f['name']} → unknown {f['linkedTable']} {k!r}, left out")
        return False

    def ref(tname, key):
        return member_ref(key) if tname == MEMBERS else q(row_id(tname, key))

    # Profiles of members who have an account.
    for r in rows.get(MEMBERS, []):
        vals = [(model.column(MEMBERS, f), literal(f, r["values"][f["name"]]))
                for f in model.plain(MEMBERS) if f["name"] in r["values"]]
        if r["key"] and vals:
            cols = ", ".join(c for c, _ in vals)
            out.append(f"insert into public.member_profiles (user_id, {cols}) "
                       f"select {member_ref(r['key'])}, {', '.join(v for _, v in vals)} "
                       f"where {member_ref(r['key'])} is not null on conflict (user_id) do nothing;")

    # Rows with their own fields.
    for tname in model.tables:
        if tname in (MEMBERS, VOTES):
            continue
        for r in rows.get(tname, []):
            cols, vals = ["id"], [q(row_id(tname, r["key"]))]
            if tname in PAGE_TABLES:
                cols.append("author_name")
                vals.append(q(AUTHOR))
            if tname == PROPOSALS:
                v = r["values"]
                kinds = v.get("Kinds") or []
                if not kinds:
                    warnings.append(f"{tname} {r['key']}: no Kinds, left out (a proposal holds at least one)")
                    continue
                cols += [PROPOSAL_KINDS[k] for k in kinds]
                vals += ["true"] * len(kinds)
                cols += ["purpose", "status"]
                vals += [q(v.get("Purpose") or r["key"]), q(PROPOSAL_STATUS[v.get("Status") or "Idea"])]
            for f in model.plain(tname):
                if tname == PROPOSALS and f["name"] in ("Kinds", "Purpose", "Status"):
                    continue
                if f["name"] in r["values"]:
                    cols.append(model.column(tname, f))
                    vals.append(literal(f, r["values"][f["name"]]))
            out.append(f"insert into {model.table(tname)} ({', '.join(cols)}) values ({', '.join(vals)});")
        out.append("")

    # Links of one row: a column.
    for tname in model.tables:
        if tname == VOTES:
            continue
        for f in model.fields(tname):
            if f["type"] != LINK or not model.single(f):
                continue
            for r in rows.get(tname, []):
                targets = [k for k in r["links"].get(f["name"], []) if ok(tname, f, r, k)]
                if len(targets) > 1:
                    warnings.append(f"{tname} {r['key']}: {f['name']} has {len(targets)} rows, kept the first")
                if targets:
                    out.append(f"update {model.table(tname)} set {model.column(tname, f)} = "
                               f"{ref(f['linkedTable'], targets[0])} where id = {q(row_id(tname, r['key']))};")
    out.append("")

    # Links of several rows, in their order.
    for tname, f in model.junctions():
        jt, source, target = model.junction(tname, f)
        for r in rows.get(tname, []):
            if not r["key"]:
                continue
            src = ref(tname, r["key"])
            for pos, k in enumerate(r["links"].get(f["name"], []), 1):
                if not ok(tname, f, r, k):
                    continue
                tgt = ref(f["linkedTable"], k)
                cols, vals = [source, target], [src, tgt]
                if f.get("ordered"):
                    cols.append("position")
                    vals.append(str(pos))
                if MEMBERS in (tname, f["linkedTable"]):
                    out.append(f"insert into {jt} ({', '.join(cols)}) select {', '.join(vals)} "
                               f"where {src} is not null and {tgt} is not null;")
                else:
                    out.append(f"insert into {jt} ({', '.join(cols)}) values ({', '.join(vals)});")
    out.append("")

    # Version 1 of each use case and proposal, kept as the proposals page keeps it.
    ids = ", ".join(q(row_id(USE_CASES, r["key"])) for r in rows.get(USE_CASES, []))
    if ids:
        out.append("do $$\nbegin\n"
                   "  perform private.proposals_page_keep_version(null, u.id, 1, true)\n"
                   f"     from public.use_cases u where u.id = any (array[{ids}]::uuid[]);\n"
                   "end;\n$$;")
    ids = ", ".join(q(row_id(PROPOSALS, r["key"])) for r in rows.get(PROPOSALS, []) if r["values"].get("Kinds"))
    if ids:
        out.append("do $$\nbegin\n"
                   "  perform private.proposals_page_keep_version(p.id, null, 1, true)\n"
                   f"     from public.proposals p where p.id = any (array[{ids}]::uuid[]);\n"
                   "end;\n$$;")
    out.append("")
    return "\n".join(out), warnings


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("what", choices=("schema", "data", "votes"))
    parser.add_argument("-o", "--output", help="file to write (default: standard output)")
    args = parser.parse_args()

    schema, seed = load("schema.json"), load("seed.json")
    errors = validate(schema, seed)
    if errors:
        print("\n".join(errors), file=sys.stderr)
        sys.exit(f"{len(errors)} problem(s) in schema.json / seed.json")
    model = Model(schema)

    if args.what == "schema":
        text = emit_schema(model)
    elif args.what == "votes":
        text = emit_votes(model)
    else:
        rows = seed_rows(model, seed)
        text, warnings = emit_data(model, rows)
        for w in warnings:
            print("warning:", w, file=sys.stderr)
    if args.output:
        with open(args.output, "w", encoding="utf-8") as f:
            f.write(text)
        print(f"Wrote {args.output}", file=sys.stderr)
    else:
        sys.stdout.write(text)


if __name__ == "__main__":
    main()
