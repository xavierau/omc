#!/bin/sh
# EATS-001 P1: run the Cloudflare Tunnel `omc-eats365-dev` from this Mac.
# Remotely managed: the ingress lives in Cloudflare and sends only the Eats365
# CRM paths on https://omc-eats365-dev.activedevelopment.cloud to
# http://localhost:3130 (the app from scripts/eats365-dev-app.sh); every other
# path gets 404 at the tunnel (threat R6). No Cloudflare Access (owner, OR-2).
# Record, ids and rollback: ~/Code/.claude/rules/cloudflare.md (Change log, 2026-12-03).
set -eu
TOKEN_FILE="${EATS365_TUNNEL_TOKEN_FILE:-$HOME/.config/omc-eats365-tunnel/token}"
if [ ! -r "$TOKEN_FILE" ]; then
  echo "eats365-dev-tunnel: no token file at $TOKEN_FILE" >&2
  exit 1
fi
if [ "$(stat -f %Lp "$TOKEN_FILE" 2>/dev/null || stat -c %a "$TOKEN_FILE")" != "600" ]; then
  echo "eats365-dev-tunnel: $TOKEN_FILE must be mode 600" >&2
  exit 1
fi
exec cloudflared tunnel --no-autoupdate run --token-file "$TOKEN_FILE"
