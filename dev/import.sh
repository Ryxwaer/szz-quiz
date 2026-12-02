#!/usr/bin/env bash
# Rebuilds the dev workflows and imports them into the dev n8n (then restarts it).
set -euo pipefail
cd "$(dirname "$0")/.."
node dev/build-workflows.mjs --dev .dev/dev-config.json
set -a; source .dev/env; set +a
N8N=~/.local/share/n8n-dev/node_modules/.bin/n8n
$N8N import:workflow --separate --input=.dev/workflows
for id in SzzVoiceReply001 SzzNotesMarkdown SzzQuizMain00001; do $N8N publish:workflow --id=$id; done
pm2 restart szz-n8n-dev --update-env >/dev/null
