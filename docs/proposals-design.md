# Use cases and proposals: design

What the use cases and proposals pages do, the decisions behind them, and what is still open. Status as of
2026-12-17, branch `adoption-map-alt`.

## 1. Scope

The site describes MIRA in three tiers:

1. **The core**: the six record types, explained on one page (`/how-the-schema-works.html`).
2. **Endorsed use cases**: one hand-written page each, under `/use-cases/`.
3. **Proposals and use cases under discussion**: entries in the database, listed on `/use-cases/` and
   `/proposals/`. Anyone can add one.

This document covers tier 3 and how it meets tier 2.

## 2. Vocabulary

| Term | Meaning |
|---|---|
| Entry | A use case or a proposal. Most rules apply to both. |
| Use case | Something people or agents need to do, written from the actor's side ("Show exactly what was done in a study"). |
| Proposal | Something that would serve use cases: a **schema**, a **tool**, a **convention**, or several (its kinds). |
| Stage | Where an entry stands: draft, proposed, endorsed, rejected, duplicate. |
| Internal | Not published: seen by members, not by the public. |
| Published | One version of the entry pinned for everyone. |
| Owner | The member an entry belongs to. Members own what they add; admins can assign owners. |
| Edit key | The secret a browser gets when it adds an entry without an account. It lets that browser edit the entry. |
| Thumbs up | Anyone's anonymous "this would be useful", on the version they see. |
| Sponsor | A member's named backing of a proposed entry, toward endorsing it. |
| Coverage link | "This proposal covers this use case", optionally through some of the proposal's rows. |
| Gap | A use case nothing covers. |

## 3. Decisions

### 3.1 Site structure

- `/use-cases/` lists the hand-written pages as cards, each with a "Proposals:" line drawn from the
  database. Below them is an **Under discussion** list: use cases without a page, as a tree of parts.
- `/proposals/` is one list of all proposals.
- The hand-written pages themselves are unchanged and do not depend on the database.
- **The database is agnostic about pages.** Any entry, at any stage, may name a hand-written page
  (`page_url`). Only admins set it (`set_entry_page`). A use case and a proposal may share a page, as the
  pages under `/use-cases/` do, but nothing assumes it.
- Entries link both ways: a use case lists the proposals that cover it, and a proposal lists the use cases it
  covers. A link to an entry with a page goes to its page.
- Navigation: Proposals sits beside Use cases under "Why it matters".

### 3.2 Data model

- **Use cases** have a title, a goal, and an optional "What's missing today" (`gap`). There is no stored
  "relies on": what a use case needs follows from the proposals that cover it.
- **Use case structure**: a use case may be made of parts (`use_case_composed_of`). How the parts combine is
  its composition type: Aspects, Means, or Sequence. A **journey** is a use case whose parts form a
  Sequence. Levels are Goal and Use case; Step was dropped. Parts never loop; a trigger refuses a link that
  would close a loop.
- **Coverage rolls up**: a use case is covered when a proposal covers it, or when its parts are covered. For
  Aspects and Sequence that means all of its parts; for Means, any one of them. A gap is a use case that is
  not covered.
- **Proposals** carry kind flags (`has_schema`, `has_tool`, `has_convention`). Every proposal except a draft
  holds at least one kind. A proposal that holds a schema has a schema side (`proposal_schema`: written as,
  repository, branch, an optional pull request, commit) and rows (the terms it uses, adds, or changes). A
  pull request is optional, so that people who don't use GitHub can propose.
- **Tools are proposals that hold a tool.** The adoption map's tool coverage was merged into them.
- The adoption map's own columns (level, narrative, personas, processes, …) are set by members directly
  and are not versioned.
- Postgres `INHERITS` was not used, because foreign keys, unique constraints and row-level security don't
  span child tables.

### 3.3 Lifecycle

| Stage | Meaning |
|---|---|
| draft | Still being written. Seen by its owner and admins only. |
| proposed | Submitted for the group to consider. What the forms create. |
| endorsed | The group endorses it. An endorsed schema says whether it goes into the core or stays an extension (`in_core`). |
| rejected | Considered and declined, with a reason. |
| duplicate | The same as another entry of its kind, which it names. |

- draft → proposed: anyone who may edit the entry. proposed → draft: its owner or an admin.
- Every other move is made by admins (`set_entry_stage`). This is where a group decision, such as member
  votes, would come in later.
- Moves are logged (`entry_stage_changes`, readable by members). A move makes no new version.
- **Hidden** is separate from stage. It is admins' moderation flag: "does not belong here", as opposed to
  rejected, "considered and declined".

### 3.4 Who sees what: internal and published entries

**Anonymous proposals are reviewed first.** New entries are internal until an admin publishes them, so that
duplicates can be merged and spam kept out. The forms say so up front.

| Who | Sees |
|---|---|
| Admins | Everything, at the latest version. |
| The owner | Their entries at any stage, latest version. |
| Members | Everything except others' drafts, latest version. |
| The browser holding an edit key | That entry, latest version, unless it is a draft. |
| Everyone else | Published entries only, at the **published version**. |

- `published_version_no` pins the version the public sees. The public's view is rebuilt from the kept
  versions, so **edits after review reach the public only when an admin publishes them**. Otherwise an
  author with an edit key could replace a reviewed entry with spam.
- Endorsing publishes the current version, and an endorsed entry stays published.
- Rejected and duplicate entries stay public if they had been published. This helps people avoid proposing
  the same thing twice. An entry rejected before publishing, such as spam, stays hidden.
- An entry taken back to draft leaves public view. If proposed again, it is public again at its
  published version.
- Admins publish and unpublish with `set_entry_published`. When an admin edits an entry whose latest
  version is published, the new version is published with it.
- **Which other edits publish themselves is a single function, `private.edits_publish()`.** It returns
  true for admins only, pending the group's decision (§4.1).
- The 94 use cases imported from the adoption map are internal. Its 11 tools start published. The
  endorsed seed entries are published.

### 3.5 Versions, thumbs up, sponsors

- Every save that changes what a visitor sees makes a new version. Each version is kept privately, and
  each save pays for the version it keeps, under the write limits.
- A thumbs up is recorded against the version the visitor sees. The lists count the thumbs up on the
  version they show, and the earlier ones separately.
- **Thumbs up versus sponsor**:
  - Thumbs up: anyone, anonymous, a popularity hint.
  - Sponsor: members only, never the entry's owner, proposed entries only. Members see who sponsored.
    It is the signal admins use before publishing or endorsing.
  - Sponsoring changes no one's view of the entry.

### 3.6 Ownership and edit keys

- A member who adds an entry owns it and can edit it from any device. Admins can assign or change owners
  (`assign_entry_owner`).
- An entry added without an account gets an edit key, which is kept in that browser. A browser without a
  sign-in reads the lists through `*_shown_for(p_keys)`, which adds the entries its keys open.
- **Assigning use cases to curators** is the way, for now, to let members say which tools serve a use case:
  the owner picks them in the use case's form.

### 3.7 Coverage links with version ranges

The current links are in `proposal_use_cases` and `use_case_rows`. Those are what the forms write and
what coverage counts. `coverage_links` keeps their history, as periods:

- For each side, a period records the version the link holds from and the version it is confirmed up to,
  plus the rows it goes through.
- **States**:
  - *confirmed*: the current versions of both sides are within the period.
  - *unconfirmed*: one side changed since. It **still counts as coverage**, and is shown as needing
    confirmation.
  - *ended*: it no longer holds, from the versions it was closed at.
  - A change of rows closes the period as *superseded* and opens a new one.
- **An editor of either side may confirm** a link (`confirm_coverage`) or end it (`end_coverage`).
- Saving a use case confirms its links, because its form shows them. Saving a proposal doesn't, until its
  form shows them too.
- Everyone sees the links that hold for the versions they see, so the public sees links as they were
  published. A link a save adds starts at the version that save made.
- Coverage is never inferred from processes: a link is always someone's judgement.

### 3.8 The lists

- Filters:
  - by stage on both pages, defaulting to endorsed and proposed; rejected and duplicate are opt-in;
  - by kind on `/proposals/`, as checkboxes; a proposal shows if any of its kinds is ticked, and its kinds
    show as pills.
- Filters are kept in the browser and in the address. The address keeps only what differs from the
  defaults, so a filtered view can be shared, and following a shared link doesn't overwrite the
  visitor's own choice.
- Sort: highest stage first, then entries with a page, then most sponsors, then most thumbs up, then
  newest.
- Use cases' parts fold, folded by default. Fold state is kept in the browser, never in the address.
- Labels:
  - Gap is labelled "Gap" alone; the count of covered parts sits in the grey third line.
  - An entry with a page shows "Full description".
- Markers for those who see more than the public: **Members only**, or **Awaiting review** for the
  author's browser; **Changes not yet public**, or **Changes awaiting review**.
- Buttons: admins get **Publish**, **Publish changes**, **Unpublish** and **Hide**. Members get
  **Sponsor**. Editors get **Edit**.
- `entries_viewer()` tells the page whether the visitor is a member, an admin, or neither.

## 4. Pending

### 4.1 For the group

- **Members' own proposals**: published at once, reviewed like anonymous ones, or public once another
  member sponsors them. Whichever is chosen goes in `private.edits_publish()` and the publish rules.
- **Endorsement**: how the group decides (admins today; member votes later?), and whether sponsorship
  thresholds play a part.

### 4.2 Next batch

- **Coverage UX**:
  - an "unconfirmed" marker on links;
  - Confirm and End buttons for either side's editor;
  - the save form lists the entry's links, ticked "still holds" by default.
- **"Serves use cases" picker on the proposal form**, probably for tools only. Built on coverage links;
  tool-claimed links are shown apart from the use case's own "Covered by".
- **Owner assignment in the page** for admins. Today it is only available through the API.
- **Admin stage controls in the page**: endorse, reject, duplicate, set page.
- **Personas**:
  - Show a persona's name and a one-line description on use cases, and filter by persona.
  - Keep persona details (goals, pain points, reach) members-only.
  - Anonymous submitters don't choose personas; members assign them. The 5 endorsed use cases and the 19
    imported ones without a persona need one.
  - Later: which personas have no covered use case.
- **Processes as a layer**, shown as "related", not "covers":
  - a tool lists its processes, drawn from the links instead of the frozen sentence in its description;
  - a use case lists the tools serving the same process.
  - Members vet the 24 tool–use case pairs that processes suggest, and the true ones become coverage
    links.

### 4.3 Later, or out of scope

- **Adoption value**: later; personas and the processes layer feed into it.
- **Leads**: out of scope (CRM).

### 4.4 Known issues

- Coverage, gaps and `tools_now` count internal proposals. Visitors only get yes/no answers and counts,
  never names.
- A use case's kept versions still hold its picks, for the record. The lists read coverage links instead.
- The adoption map's columns are not versioned, and members edit them directly.
- Whether the Supabase–Vercel integration creates preview branches for this project is unknown. Merged
  PRs show no Supabase check, so migrations are probably applied by hand.

## 5. Where it lives

| Migration | What |
|---|---|
| `20261117120000_proposals.sql` | Use cases, proposals, rows, thumbs up, comments, edit keys, write limits |
| `20261119120000_entry_versions.sql` | Versions and thumbs up per version |
| `20261120120000_adoption_map.sql`, `…121000_adoption_map_data.sql` | The adoption map's tables and data (generated by `create_supabase.py` in the adoption repo) |
| `20261120123000_entry_owners.sql` | Owners |
| `20261214120000_entry_lifecycle.sql` | Stages, sponsors, stage log, visibility, `*_shown_for` |
| `20261216120000_endorsed_entries.sql` | The endorsed seed entries |
| `20261216130000_use_case_structure.sql` | Parts, the loop guard, coverage roll-up |
| `20261216140000_coverage_links.sql` | Coverage links with version ranges |
| `20261217120000_entry_publishing.sql` | Publishing pinned versions, what the lists read |

Pages: `/use-cases/`, `/proposals/`; shared code in `/entries/` (`entries.js`, `entries.css`).

Tests: REST checks in the adoption repo, `supabase_tests/` (lifecycle, owners, rest, publishing,
coverage). Run with `sh run.sh <landing-page checkout> <test>.py` after
`SUPABASE_PROJECT_ID=mira supabase db reset`.
