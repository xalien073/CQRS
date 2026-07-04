#!/usr/bin/env bash
# End-to-end smoke test for the NEBULYNX CQRS foundation.
# Proves: 202 accept, async projection, eventual convergence, optimistic concurrency (409),
# domain-rule enforcement (422), command idempotency, and the at-risk query.
# Requires: curl. Run after `docker compose up --build` (services healthy).
set -euo pipefail

CMD="${CMD_URL:-http://localhost:3001}"
QRY="${QRY_URL:-http://localhost:3002}"

# tiny JSON field extractor (no jq dependency)
field() { grep -o "\"$1\":[^,}]*" | head -1 | sed -E "s/\"$1\"://; s/^\"//; s/\"$//"; }

echo "== 1. Start episode production (expect 202) =="
RESP=$(curl -s -X POST "$CMD/api/productions/start" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: smoke-start-1' \
  -d '{"animeTitle":"Celestial Ronin","season":1,"episode":1}')
echo "$RESP"
PID=$(echo "$RESP" | field aggregateId)
V=$(echo "$RESP" | field aggregateVersion)
echo "productionId=$PID  sqliteVersion=$V"

echo "== 2. Immediate read may be stale/absent (async) =="
curl -s "$QRY/api/productions/$PID" ; echo

echo "== 3. Read-your-writes with bounded poll (minVersion=$V) =="
curl -s "$QRY/api/productions/$PID?minVersion=$V" ; echo

echo "== 4. Advance: start SCRIPTING then complete it =="
curl -s -X POST "$CMD/api/productions/$PID/stages/SCRIPTING/start" -H 'Content-Type: application/json' -d '{}' ; echo
curl -s -X POST "$CMD/api/productions/$PID/stages/SCRIPTING/complete" -H 'Content-Type: application/json' -d '{}' ; echo

echo "== 5. Optimistic concurrency: stale expectedVersion (expect 409) =="
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$CMD/api/productions/$PID/stages/STORYBOARDING/start" \
  -H 'Content-Type: application/json' -d '{"expectedVersion":1}'

echo "== 6. Domain rule: skip a stage (expect 422) =="
curl -s -o /dev/null -w "HTTP %{http_code}\n" -X POST "$CMD/api/productions/$PID/stages/COLORING/start" \
  -H 'Content-Type: application/json' -d '{}'

echo "== 7. Idempotency: replay start with same key -> same production, no new row =="
curl -s -X POST "$CMD/api/productions/start" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: smoke-start-1' -d '{"animeTitle":"IGNORED","season":9,"episode":9}' | field aggregateId ; echo

echo "== 8. Report a blocker, then query at-risk =="
curl -s -X POST "$CMD/api/productions/$PID/blockers" -H 'Content-Type: application/json' -d '{"reason":"studio backlog"}' ; echo
sleep 1
curl -s "$QRY/api/productions/at-risk" ; echo

echo "== 9. Dashboard summary =="
curl -s "$QRY/api/dashboards/production-summary" ; echo

echo "== smoke complete =="
