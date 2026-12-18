#!/bin/sh
# Serve the landing-page pages against the local Supabase stack, at http://127.0.0.1:3000/
# Usage: serve_local.sh [landing-page checkout, default: this checkout]
# Copies the pages into <checkout>/public (untracked) and points them at the local stack; the
# schema build (make) is skipped.
set -e
DIR=$(cd "${1:-$(dirname "$0")/../..}" && pwd)
cd "$DIR"
KEY=$(SUPABASE_PROJECT_ID=mira supabase status -o env 2>/dev/null | sed -nE 's/^PUBLISHABLE_KEY="?([^"]*)"?/\1/p')
[ -n "$KEY" ] || { echo "The local stack is not running (SUPABASE_PROJECT_ID=mira supabase start)."; exit 1; }
mkdir -p public
cp index.html how-the-schema-works.html site.css public/
rm -rf public/library public/privacy public/proposals public/extensions public/use-cases public/blog public/seminars public/entries
cp -r library privacy proposals use-cases blog seminars entries public/
sed -i.bak \
  -e 's#https://vcdkoqpvurrdheyxeduu.supabase.co#http://127.0.0.1:54321#g' \
  -e "s#const SUPABASE_URL='https://'+PROJECT_REF+'.supabase.co';#const SUPABASE_URL='http://127.0.0.1:54321';#" \
  -e "s#const LIBRARY_URL='https://mira.science/library/';#const LIBRARY_URL='http://127.0.0.1:3000/library/';#" \
  -e "s#sb-vcdkoqpvurrdheyxeduu-auth-token#sb-127-auth-token#g" \
  -e "s#sb_publishable_fYOCFVHuLxgQhh3YAOMTXA_HjA-0yjM#$KEY#g" \
  public/entries/entries.js public/proposals/index.html public/use-cases/index.html public/library/index.html
rm -f public/entries/entries.js.bak public/proposals/index.html.bak public/use-cases/index.html.bak public/library/index.html.bak
echo "Serving $DIR/public at http://127.0.0.1:3000/proposals/  (Ctrl-C to stop)"
cd public && exec python3 -m http.server 3000 --bind 127.0.0.1
