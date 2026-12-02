#!/usr/bin/env bash
# Runs a development n8n from npm (installed in ~/.local/share/n8n-dev) with this repo's
# custom nodes, hook and settings from .dev/env. Used by pm2 as "szz-n8n-dev".
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source .dev/env; set +a
exec ~/.local/share/n8n-dev/node_modules/.bin/n8n start
