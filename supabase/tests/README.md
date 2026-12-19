# REST checks for the proposals and use-case migrations

The checks run against a local Supabase stack through its REST API, as visitors, members and
admins would. Each one creates fresh accounts, named after the clock, so it can run on a stack that
already has data. The write limits are per network, though, so reset between full runs.

```sh
supabase init                                # once, if supabase/config.toml is missing
SUPABASE_PROJECT_ID=mira supabase start
SUPABASE_PROJECT_ID=mira supabase db reset
sh supabase/tests/run.sh . lifecycle_test.py owners_test.py rest_test.py publishing_test.py coverage_test.py
```

| File | What it checks |
|---|---|
| `lifecycle_test.py` | Stages, sponsors, edit keys, who sees what |
| `owners_test.py` | Entry owners and curators |
| `rest_test.py` | The adoption map's views and RPCs |
| `publishing_test.py` | Published versions, what visitors see, `set_entry_published` |
| `coverage_test.py` | Coverage periods: confirm, end, supersede |

To try the pages by hand:

- `seed_demo.py` (run through `run.sh`) creates demo accounts. The password is `demo-password`. The accounts are admin, curator, ann and bob (all members, admin is the library admin) and nora (signed in, not a member), all `@example.org`.
- `serve_local.sh` copies the pages into `public/`, points them at the local stack, and serves them on http://127.0.0.1:3000/. Restart it after editing a page.
