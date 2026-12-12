#!/bin/sh
S=/private/tmp/claude-501/s/926454352368/scratchpad/waq016
DB="postgresql://postgres:postgres@127.0.0.1:56122/postgres"
export PORT=3150 KAPSO_WEBHOOK_SECRET=$(cat $S/secret)
SUBJ=85200000016; CTRL=85200000116
state() {
  psql "$DB" -q -P pager=off -c "select phone, status as member_status, points_balance from members where restaurant_id='11111111-1111-4111-8111-111111111016' order by phone;" \
    -c "select phone_e164, category, status, source, consent_grade, to_char(captured_at,'HH24:MI:SS.MS') captured, to_char(revoked_at,'HH24:MI:SS.MS') revoked from consent_records where restaurant_id='11111111-1111-4111-8111-111111111016' order by captured_at, phone_e164;" \
    -c "select count(*) as pending_marketing_rows from consent_records where restaurant_id='11111111-1111-4111-8111-111111111016' and category='marketing' and status='pending';"
}
step() {
  echo "================ STEP $1: +$4 sends \"$2\" (wamid $3)"
  before=$(wc -l < $S/kapso-trap.log)
  node $S/post.mjs "$2" "$3" "$4"
  sleep 2
  echo "-- outbound sends (trapped Kapso calls):"
  tail -n +$((before+1)) $S/kapso-trap.log | node -e '
    let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const l of s.split("\n").filter(Boolean)){const j=JSON.parse(l);const b=j.body||{};
    const what=b.type==="text"?"text: "+b.text?.body:b.type==="image"?"image: "+b.image?.link:b.type==="template"?"TEMPLATE "+b.template?.name:JSON.stringify(b).slice(0,200);
    console.log("   ["+j.method+" "+j.url.replace(/^https:\/\/api\.kapso\.ai/,"")+"] to="+b.to+" "+what)}; if(!s.trim())console.log("   (none)")})'
  echo "-- DB after:"; state
}
