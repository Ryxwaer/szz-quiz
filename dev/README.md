# Development

- `workflows/src/**.js`: the Code node sources. `node dev/build-workflows.mjs` assembles
  `workflows/*.json` from them (CI fails if the JSON is out of date).
- `tools/build-catalog.mjs <vault>/SZZ catalog/<id>.json`: builds a topic catalog from an
  Obsidian SZZ vault (topic notes with `qid` + `Exams/Questions/Q<n>.md` question banks).
- `dev/start.sh [env]` + `dev/import.sh [env] [config] [pm2 app]`: a local n8n from npm with
  this repo's nodes and workflows. Settings and credential IDs for it come from a dev config
  (default `.dev/dev-config.json`: `config` for SZZ Quiz's Config, `notesAdapter` for the
  adapter SZZ Notes calls, `adapters.<name>` for each adapter's Settings, `credentials`), n8n
  env from `.dev/env` (both git-ignored).
- `dev/mock-notion.mjs <port> <notes folder>`: a fake Notion API serving a Markdown vault as the
  three databases of the Notion backend (`notionApiUrl` in a dev config points the workflows
  at it).
- `dev/regrade.mjs --out results.jsonl log.md…`: re-grades logged exams with the committee
  prompt and compares with the logged grade.
- `dev/mock-telegram.mjs`: a fake Telegram Bot API for testing without a phone. Point the
  Telegram credential's Base URL at it, `POST /inject` updates, `GET /log` to see what the bot
  sent. `tests/smoke.sh` uses it to test the Docker image in CI.
- Custom nodes: `cd n8n-nodes && npm ci && npm run build`.
