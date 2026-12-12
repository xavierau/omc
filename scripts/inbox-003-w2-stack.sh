#!/bin/sh
# INBOX-003 W2: this tree's LOCAL Supabase stack for the media UI walk (slot 18,
# ports 5618x, project_id whatsapp-crm-wt18), started from a scratch workdir
# holding a copy of supabase/config.toml and this tree's migrations, so the
# shared checkout's stack and ports are never touched. Storage stays on (the
# walk needs the real Storage API) and so does Realtime (the live thread update); studio etc. are excluded.
#
#   scripts/inbox-003-w2-stack.sh up     # start + local-only table GRANTs
#   scripts/inbox-003-w2-stack.sh down   # stop (keeps nothing: --no-backup)
#   scripts/inbox-003-w2-stack.sh env    # print the local URL/keys as KEY=VALUE (for the env file)
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="${INBOX_W2_STACK_DIR:-${TMPDIR:-/tmp}/inbox-003-w2-stack}"
SLOT="${WT_SLOT:-18}"
BASE=$((56000 + SLOT * 10))

prepare() {
  rm -rf "$WORK/supabase" && mkdir -p "$WORK/supabase/migrations"
  cp "$ROOT"/supabase/migrations/*.sql "$WORK/supabase/migrations/"
  sed -e "s/^project_id = .*/project_id = \"whatsapp-crm-wt$SLOT\"/" \
      -e "s/^port = 54321/port = $((BASE + 1))/" \
      -e "s/^port = 54322/port = $((BASE + 2))/" \
      -e "s/^shadow_port = 54320/shadow_port = $((BASE + 0))/" \
      -e "s/^port = 54329/port = $((BASE + 9))/" \
      -e "s/^port = 54323/port = $((BASE + 3))/" \
      -e "s/^port = 54324/port = $((BASE + 4))/" \
      -e "s/^port = 54327/port = $((BASE + 7))/" \
      -e "s/^inspector_port = 8083/inspector_port = $((BASE + 8))/" \
      -e 's#^sql_paths = \["./seed.sql"\]#sql_paths = []#' \
      "$ROOT/supabase/config.toml" > "$WORK/supabase/config.toml"
}

case "${1:-up}" in
  up)
    prepare
    cd "$WORK"
    supabase start -x studio,imgproxy,edge-runtime,logflare,vector,mailpit,postgres-meta,supavisor
    # Local only (never a migration): the CLI's fresh DB lacks the table grants prod has.
    PGPASSWORD=postgres psql -X -h 127.0.0.1 -p $((BASE + 2)) -U postgres -d postgres -v ON_ERROR_STOP=1 -qc \
      "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
       GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;"
    ;;
  down) cd "$WORK" && supabase stop --no-backup ;;
  env) cd "$WORK" && supabase status -o env ;;
  *) echo "inbox-003-w2-stack: unknown command $1" >&2; exit 64 ;;
esac
