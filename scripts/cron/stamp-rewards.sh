#!/usr/bin/env bash
set -euo pipefail

# Forge Scheduled Job entrypoint for GET /api/cron/stamp-rewards
# (EATS-005, spec AC-3). Runs every 5 minutes: a completed stamp card whose
# reward coupon was not minted (a failed mint, a restart after the till's
# answer) gets it, without a WhatsApp message. One coupon per card is a
# database constraint, so overlapping ticks cannot mint twice.
#
# Timeout is under the 5-minute tick: a run is one indexed SELECT plus one
# coupon insert per pending card, at most 50 cards.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec "${SCRIPT_DIR}/run-cron-endpoint.sh" \
  stamp-rewards /api/cron/stamp-rewards 240
