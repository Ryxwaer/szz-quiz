#!/usr/bin/env bash
# Boots the image with a mock Telegram API and checks that /dist answers with the chart.
# Covers: first-boot import, custom nodes, polling trigger, notes adapter, data tables, picker.
# Claude itself is not called (no subscription in CI).
# Usage: tests/smoke.sh <image>
set -euo pipefail
IMAGE=$1
cd "$(dirname "$0")/.."
MOCK=http://127.0.0.1:5691

node dev/mock-telegram.mjs 5691 & MOCK_PID=$!
cleanup() { kill $MOCK_PID 2>/dev/null || true; docker logs szz-smoke 2>&1 | grep -v -E "Starting migration|Finished migration" | tail -80 || true; docker rm -f szz-smoke >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --name szz-smoke --network host -v "$PWD/tests/fixtures/notes:/notes:ro" "$IMAGE" >/dev/null
# first boot: wait until the entrypoint has imported everything and restarted n8n
for i in $(seq 1 90); do docker logs szz-smoke 2>&1 | grep -q 'SZZ Quiz: ready' && break; sleep 2; done
docker logs szz-smoke 2>&1 | grep -q 'SZZ Quiz: ready' || { echo "first boot did not finish"; exit 1; }
sleep 3
for i in $(seq 1 60); do curl -sf http://127.0.0.1:5678/healthz/readiness >/dev/null && break; sleep 2; done
docker exec szz-smoke claude --version

# Point the Telegram credential at the mock and apply the CI Config, then publish.
cat > /tmp/szz-creds.json <<JSON
[{ "id": "SzzCredTelegram1", "name": "Telegram bot", "type": "telegramApi", "data": { "accessToken": "1:ci", "baseUrl": "$MOCK" } }]
JSON
node dev/build-workflows.mjs --dev tests/ci-config.json
docker cp /tmp/szz-creds.json szz-smoke:/tmp/creds.json
docker cp .dev/workflows szz-smoke:/tmp/workflows
docker exec szz-smoke n8n import:credentials --input=/tmp/creds.json
docker exec szz-smoke n8n import:workflow --separate --input=/tmp/workflows
for id in SzzVoiceReply001 SzzNotesMarkdown SzzNotesNotion01 SzzNotesPort0001 SzzQuizMain00001; do docker exec szz-smoke n8n publish:workflow --id=$id; done
docker restart szz-smoke >/dev/null
for i in $(seq 1 60); do curl -sf http://127.0.0.1:5678/healthz/readiness >/dev/null && break; sleep 2; done
sleep 10

curl -s $MOCK/inject -d '{"message":{"message_id":1,"chat":{"id":42,"type":"private"},"from":{"id":42},"date":1,"text":"/dist"}}' >/dev/null
for i in $(seq 1 30); do
  if curl -s $MOCK/log | grep -q 'quickchart.io/chart'; then
    curl -s $MOCK/log
    echo; echo "smoke test passed"
    exit 0
  fi
  sleep 2
done
curl -s $MOCK/log
echo "smoke test failed: no /dist answer"
exit 1
