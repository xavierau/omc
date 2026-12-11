#!/usr/bin/env bash
# WAQ-017-REL (copy of the INBOX-001 backups.sh): newest managed backups. Token from the site .env, never printed.
set -euo pipefail; umask 077
cd /home/forge/backups/2026-12-11-waq-017
TOKEN=$(grep -E '^SUPABASE_ACCESS_TOKEN=' /home/forge/app.ohmyclient.io/.env | tail -1 | cut -d= -f2- | tr -d '"' | tr -d "'")
HDR=$(mktemp); trap 'rm -f "$HDR"' EXIT; printf 'Authorization: Bearer %s\n' "$TOKEN" > "$HDR"
curl -sS -H @"$HDR" https://api.supabase.com/v1/projects/uzimqndenngebzgndlhd/database/backups -o managed-backups.json -w 'http %{http_code}\n'
jq '{region, walg_enabled, pitr_enabled, backups: [.backups[] | {id, status, inserted_at, is_physical_backup}] | sort_by(.inserted_at) | reverse | .[0:3]}' managed-backups.json
date -u +%FT%TZ
