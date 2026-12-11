#!/usr/bin/env bash
# minute line marks of the app and worker daemon logs; stops after 120 samples (2 h)
cd /home/forge/backups/2026-12-11-waq-016 || exit 1
for i in $(seq 1 120); do
  printf "%s %s %s\n" "$(date -u +%FT%TZ)" "$(wc -l < /home/forge/.forge/daemon-746791.log)" "$(wc -l < /home/forge/.forge/daemon-801730.log)" >> marks.log
  sleep 60
done
