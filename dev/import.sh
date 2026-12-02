#!/usr/bin/env bash
# Rebuilds the dev workflows, imports them into a dev n8n and restarts it.
#   dev/import.sh [env file] [dev config] [pm2 app]
# Defaults: .dev/env .dev/dev-config.json szz-n8n-dev
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=${1:-.dev/env}
CONFIG=${2:-.dev/dev-config.json}
APP=${3:-szz-n8n-dev}
OUT=.dev/workflows-$(basename "$CONFIG" .json)
node dev/build-workflows.mjs --dev "$CONFIG" --out "$OUT"
set -a; source "$ENV_FILE"; set +a
N8N=~/.local/share/n8n-dev/node_modules/.bin/n8n
$N8N import:workflow --separate --input="$OUT"
for id in SzzVoiceReply001 SzzNotesMarkdown SzzNotesNotion01 SzzNotesPort0001 SzzQuizMain00001; do $N8N publish:workflow --id=$id; done
pm2 restart "$APP" --update-env >/dev/null
