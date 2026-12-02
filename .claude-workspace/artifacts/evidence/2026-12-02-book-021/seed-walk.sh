#!/bin/sh
# BOOK-021 walk: create (or reuse) the fake admin walk-book021@example.test through the isolated local GoTrue,
# then run seed-walk.sql. $1 = env file (API_URL, SERVICE_ROLE_KEY), $2 = password file.
set -eu
. "$1"
PW=$(cat "$2")
DIR=$(cd "$(dirname "$0")" && pwd)
export PGPASSWORD=postgres
Q() { psql -X -h 127.0.0.1 -p 55822 -U postgres -d postgres -Atc "$1"; }
OWNER=$(Q "select id from auth.users where email='walk-book021@example.test'")
if [ -z "$OWNER" ]; then
  curl -s -o /dev/null -X POST "$API_URL/auth/v1/admin/users" -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" \
    -H 'content-type: application/json' --data "{\"email\":\"walk-book021@example.test\",\"password\":\"$PW\",\"email_confirm\":true,\"user_metadata\":{\"full_name\":\"Walk Admin\"}}"
  OWNER=$(Q "select id from auth.users where email='walk-book021@example.test'")
fi
[ -n "$OWNER" ] || { echo "no owner user"; exit 1; }
psql -X -h 127.0.0.1 -p 55822 -U postgres -d postgres -q -v owner_id="$OWNER" -f "$DIR/seed-walk.sql"
echo "seeded (owner $OWNER)"
