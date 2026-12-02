#!/bin/sh
# First boot: import the SZZ workflows and empty credentials, publish the sub-workflows.
# Later boots leave everything alone, so your Config and credentials stay as you set them.
set -e
MARKER=/home/node/.n8n/.szz-installed

if [ ! -f "$MARKER" ]; then
  echo "SZZ Quiz: first start, importing workflows and credentials"
  n8n import:credentials --input=/opt/szz/credentials.json
  n8n import:workflow --separate --input=/opt/szz/workflows
  n8n publish:workflow --id=SzzNotesMarkdown
  n8n publish:workflow --id=SzzVoiceReply001
  date -u +%FT%TZ > "$MARKER"
  echo "SZZ Quiz: done. Open n8n, fill in the credentials and the Config node, then publish 'SZZ Quiz'."
fi

exec /docker-entrypoint.sh "$@"
