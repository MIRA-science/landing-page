# The MIRA Adoption Map: where its migrations come from

The map started as a shared document. It answers three questions:

- What are the processes of science, both as they are and as MIRA would change them?
- Who takes part (personas)? What would each persona use MIRA for (use cases), and what does MIRA gain when they adopt it?
- Which tools serve which processes and use cases, and what is missing?

`schema.json` describes its tables, fields and links. `seed.json` holds the first rows, taken from the document. `create_supabase.py` turns both into two migrations:

```sh
python3 supabase/adoption-map/create_supabase.py schema -o supabase/migrations/20261120120000_adoption_map.sql
python3 supabase/adoption-map/create_supabase.py data   -o supabase/migrations/20261120121000_adoption_map_data.sql
```

`python3 create_supabase.py -h` explains how the tables map onto the proposals and library tables, and who can do what.

**Only until production.** Once these migrations are applied in production they cannot be rewritten. From then on, the database is the source and is edited through the site. Changes go in new migrations, and `seed.json` is history.
