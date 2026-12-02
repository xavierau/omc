#!/bin/sh
# BOOK-019 walk: create (or reset) the fake owner walk-book019@example.test through the isolated local GoTrue, then
# run seed-walk.sql. $1 = env file (supabase status -o env), $2 = password file.
set -eu
. "$1"
PW=$(cat "$2")
DIR=$(cd "$(dirname "$0")" && pwd)
export PGPASSWORD=postgres
Q() { psql -X -h 127.0.0.1 -p 55722 -U postgres -d postgres -Atc "$1"; }
OWNER=$(Q "select id from auth.users where email='walk-book019@example.test'")
if [ -z "$OWNER" ]; then
  curl -s -o /dev/null -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
    -H 'content-type: application/json' --data "{\"email\":\"walk-book019@example.test\",\"password\":\"$PW\",\"email_confirm\":true,\"user_metadata\":{\"full_name\":\"Walk Owner\"}}"
  OWNER=$(Q "select id from auth.users where email='walk-book019@example.test'")
fi
[ -n "$OWNER" ] || { echo "no owner user"; exit 1; }
psql -X -h 127.0.0.1 -p 55722 -U postgres -d postgres -q -v owner_id="$OWNER" -f "$DIR/seed-walk.sql"
echo "seeded (owner $OWNER)"
