#!/bin/sh
# First boot: import the SZZ workflows and empty credentials, publish the sub-workflows.
# Later boots leave everything alone, so your Config and credentials stay as you set them.
#
# The import needs the encryption key that n8n creates on its first start, so n8n runs
# once in the background for the import and is then restarted normally.
set -e
MARKER=/home/node/.n8n/.szz-installed

if [ ! -f "$MARKER" ]; then
  echo "SZZ Quiz: first start, preparing n8n"
  /docker-entrypoint.sh start &
  N8N_PID=$!
  until wget -q -O /dev/null "http://127.0.0.1:${N8N_PORT:-5678}/healthz/readiness" 2>/dev/null; do
    kill -0 $N8N_PID 2>/dev/null || { echo "SZZ Quiz: n8n failed to start"; exit 1; }
    sleep 2
  done

  echo "SZZ Quiz: importing workflows and credentials"
  n8n import:credentials --input=/opt/szz/credentials.json
  n8n import:workflow --separate --input=/opt/szz/workflows
  n8n publish:workflow --id=SzzNotesMarkdown
  n8n publish:workflow --id=SzzNotesNotion01
  n8n publish:workflow --id=SzzNotesPort0001
  n8n publish:workflow --id=SzzVoiceReply001
  date -u +%FT%TZ > "$MARKER"

  kill $N8N_PID
  wait $N8N_PID || true
  echo "SZZ Quiz: ready. Open n8n, fill in the credentials and the Config node, then publish 'SZZ Quiz'."
fi

exec /docker-entrypoint.sh "$@"
