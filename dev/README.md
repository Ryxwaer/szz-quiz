# Development

- `workflows/src/**.js`: the Code node sources. `node dev/build-workflows.mjs` assembles
  `workflows/*.json` from them (CI fails if the JSON is out of date).
- `tools/build-catalog.mjs <vault>/SZZ catalog/<id>.json`: builds a topic catalog from an
  Obsidian SZZ vault (topic notes with `qid` + `Exams/Questions/Q<n>.md` question banks).
- `dev/start.sh` + `dev/import.sh`: a local n8n from npm with this repo's nodes and workflows.
  Settings and credential IDs for it come from `.dev/dev-config.json`, n8n env from `.dev/env`
  (both git-ignored).
- `dev/mock-telegram.mjs`: a fake Telegram Bot API for testing without a phone. Point the
  Telegram credential's Base URL at it, `POST /inject` updates, `GET /log` to see what the bot
  sent. `tests/smoke.sh` uses it to test the Docker image in CI.
- Custom nodes: `cd n8n-nodes && npm ci && npm run build`.
