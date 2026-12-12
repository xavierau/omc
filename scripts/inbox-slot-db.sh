#!/bin/sh
# INBOX-002 W1: this tree's own throwaway Postgres for the real-SQL tests
# (memory: project_validate_migrations_on_scratch_db). A private
# supabase/postgres container (real roles anon/authenticated/service_role,
# auth.uid(), the supabase_realtime publication), a small storage stub, then
# every migration in filename order with ON_ERROR_STOP.
#
#   sh scripts/inbox-slot-db.sh up        # (re)create and migrate 001..latest
#   sh scripts/inbox-slot-db.sh up 114    # stop after 114 (to apply the next one by hand)
#   sh scripts/inbox-slot-db.sh down      # remove the container (all data)
#
# Port and name derive from WT_SLOT (.env.worktree), so two trees never share it.
# Then: INBOX_SLOT_PG_PORT=<port> RUN_SLOT_DB_TESTS=1 npx vitest run <file>
set -eu
SLOT="${WT_SLOT:-0}"
NAME="wt${SLOT}-inbox-slot-pg"
PORT="${INBOX_SLOT_PG_PORT:-$((55002 + SLOT * 10))}"
IMAGE="public.ecr.aws/supabase/postgres:17.6.1.143"
DIR="$(cd "$(dirname "$0")/.." && pwd)/supabase/migrations"
q() { PGPASSWORD=postgres psql -X -h 127.0.0.1 -p "$PORT" -U "${PGU:-postgres}" -d postgres -v ON_ERROR_STOP=1 -qtA "$@"; }

case "${1:-up}" in
  down)
    docker rm -f "$NAME" >/dev/null 2>&1 || true
    echo "removed $NAME"
    exit 0
    ;;
  up) ;;
  *) echo "usage: $0 up [last-migration-number] | down" >&2; exit 2 ;;
esac

LAST="${2:-999}"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=postgres -p "127.0.0.1:$PORT:5432" "$IMAGE" >/dev/null
i=0
until q -c 'select 1' >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -gt 60 ] && { echo "postgres did not start" >&2; exit 1; }
  sleep 1
done
# The image restarts once after its init scripts; wait for the final server.
sleep 3
until q -c "select 1 from pg_roles where rolname = 'service_role'" | grep -q 1; do sleep 1; done

# Storage stub (hosted Supabase provides these; migrations 032/034/055 use them). The image's
# storage schema belongs to supabase_admin.
PGU=supabase_admin q <<'SQL'
CREATE SCHEMA IF NOT EXISTS storage;
CREATE TABLE IF NOT EXISTS storage.buckets (id TEXT PRIMARY KEY, name TEXT, public BOOLEAN, owner UUID,
  file_size_limit BIGINT, allowed_mime_types TEXT[], created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT,
  owner UUID, metadata JSONB, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), last_accessed_at TIMESTAMPTZ);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/') $$;
GRANT USAGE ON SCHEMA storage TO postgres;
GRANT ALL ON storage.buckets, storage.objects TO postgres;
SQL

# Migrations run as supabase_admin: in this image the API-facing postgres role cannot ALTER tables
# (on hosted Supabase, postgres owns them). Grants and RLS are what the tests check, not ownership.
ERR=$(mktemp)
APPLIED=none
for f in $(ls "$DIR"/*.sql | sort); do
  n=$(expr "$(basename "$f" | cut -d_ -f1)" + 0)
  [ "$n" -gt "$LAST" ] && break
  PGU=supabase_admin q -f "$f" >/dev/null 2>"$ERR" || { echo "FAILED at $(basename "$f")" >&2; tail -5 "$ERR" >&2; rm -f "$ERR"; exit 1; }
  APPLIED=$(basename "$f")
done
rm -f "$ERR"
echo "ready: $NAME on 127.0.0.1:$PORT, migrations up to $APPLIED"
