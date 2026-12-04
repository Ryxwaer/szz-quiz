# SZZ Quiz: agent notes

## Planning and tickets

Tickets, open decisions and the review history live in the maintainer's Obsidian vault, not in this repo: `~/Obsidian/personal-vault/SZZ Quiz/` (agents-play stack). Start from the hub note `SZZ Quiz.md`; tickets are in `Tickets/`. Before working on a ticket, read it whole and check its "To decide" boxes are answered; record new decisions back in the ticket. Writing in the vault follows the vault's own `AGENTS.md`.

## The original pipeline is the reference

This rebuilds the maintainer's own n8n quiz ("SZZ Quiz (Telegram)", Kimi + Obsidian). Its behaviour is the spec: anything that behaves differently from it (prompts, picking, logs, buttons, what the student sees) is a decision for the maintainer. Propose it, get a yes, then build it.

## Architecture

- **SZZ Quiz** (core) reaches notes only through **SZZ Notes** (the port), which forwards to the adapter picked in its Notes Adapter node (**SZZ Notes · Markdown**, **SZZ Notes · Notion**). The port contract is in `buildNotesPort()` in `dev/build-workflows.mjs`.
- The core knows no backend: no paths, links or formats. Adapters own their Settings node, credentials and storage format.
- Everything the student sees or edits (topic notes, question banks, committee records, exam logs) lives in their notes. The image ships only the official topic catalog.

## Workflows are generated

`workflows/*.json` is built from `workflows/src/**` (Code node sources) and `dev/build-workflows.mjs`; edit those, then run `node dev/build-workflows.mjs`. CI fails when the JSON is out of date. Dev instance, mock Telegram/Notion and the grader parity script: `dev/README.md`.

## Boundaries

- Test on the mock instance or the dev instance (pm2 `szz-n8n-dev`, bot @szz_quiz_test_bot). The maintainer's production n8n and its live bots stay untouched.
- The Notion connection secret is in `/home/node/.t3/userdata/secrets/files/`; read it into an env var for a command, never into a file in the repo.
