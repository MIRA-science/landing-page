#!/bin/sh
# Run the REST checks against the local stack. $1: the landing-page checkout (default: this one).
set -e
eval "$(SUPABASE_PROJECT_ID=mira supabase status -o env --workdir "${1:-$(dirname "$0")/../..}" 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL)=' | sed 's/^/export /')"
shift || true
for t in "${@:-lifecycle_test.py}"; do echo "== $t"; python3 "$(dirname "$0")/$t"; done
