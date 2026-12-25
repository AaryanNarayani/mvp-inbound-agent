#!/usr/bin/env bash
# Demo fleet for dashboard screenshots.
#   ./scripts/demo-fleet.sh        seed the primary DB with --demo, start two extra demo agents (:3002, :3003)
#   ./scripts/demo-fleet.sh stop   stop the demo agents
# The primary agent (:3000) is NOT started or restarted here; run it with `npm run dev`.
set -euo pipefail
cd "$(dirname "$0")/.."

NODE="node --disable-warning=ExperimentalWarning"
mkdir -p data

env_get() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- | tr -d '\r'; }

stop_agent() {
  local id=$1 pidfile="data/demo-$1.pid"
  if [ -f "$pidfile" ]; then
    local pid; pid=$(cat "$pidfile")
    if kill -0 "$pid" 2>/dev/null; then kill "$pid" && echo "stopped $id (pid $pid)"; else echo "$id not running"; fi
    rm -f "$pidfile"
  else
    echo "$id has no pid file"
  fi
}

if [ "${1:-start}" = "stop" ]; then
  stop_agent riverside-south
  stop_agent lakeside-kids
  exit 0
fi

PRIMARY_TOKEN=$(env_get ADMIN_API_TOKEN)
PRIMARY_DB=$(env_get DATABASE_PATH); PRIMARY_DB=${PRIMARY_DB:-./data/agent.db}
PRIMARY_PORT=$(env_get PORT); PRIMARY_PORT=${PRIMARY_PORT:-3000}
if [ -z "$PRIMARY_TOKEN" ]; then
  echo "warning: ADMIN_API_TOKEN is not set in .env; the primary agent will not appear in the dashboard" >&2
fi

echo "== seeding primary database ($PRIMARY_DB) with demo data (no reset) =="
DATABASE_PATH="$PRIMARY_DB" $NODE scripts/seed.ts --demo | tail -n 4

start_agent() { # id name port profile db token phone_number_id display_number
  local id=$1 name=$2 port=$3 profile=$4 db=$5 token=$6 pnid=$7 display=$8
  stop_agent "$id" >/dev/null 2>&1 || true
  echo "== $name: seeding $db and starting on :$port =="
  (
    export DRY_RUN=1 PORT="$port" AGENT_ID="$id" AGENT_NAME="$name" CLINIC_PROFILE_PATH="$profile" DATABASE_PATH="$db"
    export ADMIN_API_TOKEN="$token" WHATSAPP_PHONE_NUMBER_ID="$pnid" WHATSAPP_DISPLAY_PHONE_NUMBER="$display" WHATSAPP_ACCESS_TOKEN=demo WHATSAPP_VERIFY_TOKEN=demo META_APP_SECRET=demo
    export LLM_PROVIDER=none ANTHROPIC_API_KEY=sk-dummy LOG_LEVEL=info ADMIN_CORS_ORIGINS= STAFF_WHATSAPP_NUMBERS= STAFF_NOTIFY_WEBHOOK_URL=
    $NODE scripts/seed.ts --demo --reset | tail -n 3
    nohup $NODE src/index.ts > "data/demo-$id.log" 2>&1 &
    echo $! > "data/demo-$id.pid"
  )
  for _ in $(seq 1 40); do
    if curl -sf "http://localhost:$port/health" >/dev/null 2>&1; then echo "   up: http://localhost:$port (log data/demo-$id.log)"; return 0; fi
    sleep 0.25
  done
  echo "   failed to start $id; see data/demo-$id.log" >&2
  return 1
}

start_agent riverside-south "Riverside South" 3002 ./config/clinic-south.json ./data/demo-south.db demo-south-token 200000000000002 "+1 555-020-0002"
start_agent lakeside-kids "Lakeside Kids" 3003 ./config/clinic-lakeside.json ./data/demo-lakeside.db demo-lakeside-token 200000000000003 "+1 555-020-0003"

FLEET=$(printf '[{"id":"riverside-main","name":"Riverside Main","baseUrl":"http://localhost:%s","token":"%s"},{"id":"riverside-south","name":"Riverside South","baseUrl":"http://localhost:3002","token":"demo-south-token"},{"id":"lakeside-kids","name":"Lakeside Kids","baseUrl":"http://localhost:3003","token":"demo-lakeside-token"}]' "$PRIMARY_PORT" "$PRIMARY_TOKEN")
printf '%s\n' "$FLEET" > data/fleet.demo.json
echo
echo "FLEET_JSON for dashboard/.env (also saved to wa_agent/data/fleet.demo.json):"
echo "FLEET_JSON=$FLEET"
echo
echo "Stop the demo agents with: ./scripts/demo-fleet.sh stop"
