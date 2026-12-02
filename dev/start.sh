#!/usr/bin/env bash
# Runs a development n8n from npm (installed in ~/.local/share/n8n-dev) with this repo's
# custom nodes, hook and settings from an env file (default .dev/env).
# pm2 runs it as "szz-n8n-dev"; the mock test instance (dev/README.md) uses .dev/mock/env.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source "${1:-.dev/env}"; set +a
exec ~/.local/share/n8n-dev/node_modules/.bin/n8n start
