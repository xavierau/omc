#!/bin/sh
S=/private/tmp/claude-501/s/926454352368/scratchpad/waq015
DB="postgresql://postgres:postgres@127.0.0.1:56152/postgres"
export PORT=3150 KAPSO_WEBHOOK_SECRET=$(cat $S/secret)
state() {
  psql "$DB" -q -P pager=off -c "select status as member_status, points_balance from members where id='22222222-2222-4222-8222-222222222215';" \
    -c "select category, status, source, source_reference, consent_grade, to_char(captured_at,'HH24:MI:SS.MS') captured, to_char(revoked_at,'HH24:MI:SS.MS') revoked from consent_records where member_id='22222222-2222-4222-8222-222222222215' order by captured_at, category;"
}
step() {
  echo "================ STEP $1: diner sends \"$2\" (wamid $3)"
  before=$(wc -l < $S/kapso-trap.log)
  node $S/post.mjs "$2" "$3"
  sleep 1
  echo "-- replies sent (trapped Kapso calls):"
  tail -n +$((before+1)) $S/kapso-trap.log | node -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const l of s.split("\n").filter(Boolean)){const j=JSON.parse(l);const b=j.body||{};
    const what=b.type==="text"?"text: "+b.text?.body:b.type==="image"?"image: "+b.image?.link+" caption="+JSON.stringify(b.image?.caption):b.type==="template"?"TEMPLATE "+b.template?.name:JSON.stringify(b).slice(0,200);
    console.log("   ["+j.method+" "+j.url.replace(/^https:\/\/api\.kapso\.ai/,"")+"] to="+b.to+" "+what)}; if(!s.trim())console.log("   (none)")})'
  echo "-- DB after:"; state
}
echo "WAQ-015 AC-6 walk  $(date -u +%FT%TZ)  tree $(git -C /Users/xavierau/Code/js/whatsapp-crm--waq-015 rev-parse --short HEAD)+working-tree"
echo "Local Supabase (project whatsapp-crm-wt15, 127.0.0.1:56151/56152, migrations 001-108), next dev :3150, Kapso sends trapped by a fetch preload (nothing left the machine). Fake tenant 'WAQ-015 Walk Kitchen', member 陳大文 +85291500015 (zh_hk, 120 pts)."
echo "================ SEED"; state
step 1 STOP wamid.walk.1
step 2 POINTS wamid.walk.2
step 3 CARD wamid.walk.3
step 4 START wamid.walk.4
step 5 START wamid.walk.5
step 6 START wamid.walk.5
step 7 STOP wamid.walk.7
step 8 重新訂閱 wamid.walk.8
step 9 退訂 wamid.walk.9
step 10 JOIN wamid.walk.10
