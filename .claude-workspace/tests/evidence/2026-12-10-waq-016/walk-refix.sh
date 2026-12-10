#!/bin/sh
. /private/tmp/claude-501/s/926454352368/scratchpad/waq016/walk-lib.sh
echo "WAQ-016 fix restored  $(date -u +%FT%TZ)  gate files = working tree fix"
echo "-- remove the pending row the base-code control (B2) created, so the latest marketing record is the STOP (opted_out) again:"
psql "$DB" -q -c "delete from consent_records where source='inbound_first_wamid.walk016.b2' returning phone_e164, status, source;"
step R1 '你好' wamid.walk016.r1 $SUBJ
step R2 '早晨' wamid.walk016.r2 $SUBJ
