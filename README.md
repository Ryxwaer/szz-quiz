# SZZ Quiz

Practice the oral state exam (SZZ) over Telegram. A Claude examiner asks you one of the
committee's questions on a topic, follows up, hints and corrects, and an independent Claude
committee then grades the transcript (A–F, what you knew, what you didn't). Every exam is saved
to your notes, and the next topic is picked from how often committees ask it, how well
you did on it, and how recently you practised it.

It runs as one Docker container on your own computer (or a Raspberry Pi / VPS) with **your own
Claude subscription** (Pro or Max) via Claude Code, so there's no API bill. Everything is a
normal n8n workflow, so you can open it and change anything.

Ships with the topics of **VUT FIT, NISD specialization, 2026** (62 okruhy with their official
wording). The committee questions the examiner asks from are in your notes, where you can see
and edit them (one question bank per topic).

## What you need

- Docker (Docker Desktop on macOS/Windows)
- A Claude Pro or Max subscription
- A Telegram account
- Your notes, either as Markdown files (an Obsidian vault works as is) or in **Notion**.
  Optional, but the examiner is much better with them.
- Question banks in your notes: a note per topic (frontmatter `type: szz-questions`, `qid`,
  `questions:` list), as in `SZZ/Exams/Questions/Q1.md`; in Notion, a questions database.
- Optional: `komise-all.csv` (records of what committees asked) somewhere in your notes, and a
  free [Groq](https://console.groq.com) API key if you want to answer with voice notes.

## Setup

1. **Start it**, mounting your notes folder (your Obsidian vault) at `/notes` (with Notion, leave
   out the `-v …:/notes` line):

   ```sh
   docker run -d --name szz --restart unless-stopped -p 5678:5678 \
     -v szz-data:/home/node/.n8n \
     -v "/path/to/your/vault:/notes" \
     ghcr.io/ryxwaer/szz-quiz:latest
   ```

2. **Open n8n** at <http://localhost:5678> and create your account.

3. **Fill in the credentials** (Overview → Credentials). They already exist, empty:
   - **Telegram bot**: talk to [@BotFather](https://t.me/BotFather), `/newbot`, paste the token.
   - **Claude subscription**: run `docker exec -it szz claude setup-token`, log in with your
     Claude account in the browser, paste the printed token.
   - **Groq** (optional, voice notes): paste an API key.
   - **Notion** (only for notes in Notion): see [Notes in Notion](#notes-in-notion).

4. **Your notes:** open the workflow **SZZ Notes**. Its **Notes Adapter** node says where your
   notes are: **SZZ Notes · Markdown** (default, the folder mounted at `/notes`) or **SZZ Notes ·
   Notion**. Open the adapter you use and check its **Settings** node, then publish SZZ Notes:
   - Markdown: `TOPICS_FOLDER` is the folder with the topic notes (default `SZZ`). A topic note
     is any Markdown file with `qid: <number>` in its frontmatter; `status: ready` marks topics
     you have prepared. `QUESTIONS_FOLDER` holds the question banks (default
     `SZZ/Exams/Questions`), `COMMITTEE_FILE` is where `komise-all.csv` is, `EXAM_LOG_FOLDER`
     where exams are saved.
   - Notion: see [Notes in Notion](#notes-in-notion).

5. **Open the workflow "SZZ Quiz"** and edit the **Config** node. Each setting is explained in
   the yellow note next to it. The important ones:
   - `COMMITTEE_MEMBERS`: the surnames of your committee.
   - `VOICE_TRANSCRIPTION`: `true` if you added the Groq key.

6. **Publish** the workflow, then send your bot any message. It answers with your chat ID: put
   it into `ALLOWED_CHAT_IDS` in Config and publish again. Only chats on that list can use the
   bot.

7. Send **/quiz**.

## Using it

| You send | It does |
|---|---|
| `/quiz` | a new exam on a picked topic |
| `/quiz 22` | topic 22 |
| `/quiz TIN` | a topic from TIN (any text filters subjects and topic names) |
| `/dist` | how likely each topic is to be picked next |
| text, voice note, photo of a drawing | your answer |
| "koniec" | ends the exam and sends it to the committee |

After the verdict: **Nová otázka**, **Pokračovať v diskusii** (keep asking the examiner,
ungraded) and **Vypočuť hodnotenie** (the verdict as a voice note).

Exam logs go to `SZZ/Exams/Logs` in your vault (`EXAM_LOG_FOLDER`), with frontmatter `grade`,
`covered` and `weak`, so you can build Obsidian Bases/Dataview views on them. Past logs there
are used for topic selection too. With Notion they are rows in your exams database.

## Notes in Notion

The Notion adapter (**SZZ Notes · Notion**) uses four databases, set in its **Settings** node:

| Setting | Database | Needs |
|---|---|---|
| `TOPICS_DATABASE` | one page per topic | properties `qid` (number) and `status` (select, `ready` = prepared) |
| `QUESTIONS_DATABASE` | one row per committee question; add, edit or delete them there | title = the question, property `qid` (number) |
| `COMMITTEE_DATABASE` | `komise-all.csv` imported into Notion (⋯ → Import → CSV) | columns `Komisař`, `Číslo okruhu`, `Rok` |
| `EXAMS_DATABASE` | your exams, written by the quiz | properties `date`, `qid`, `subject`, `topic`, `grade`, `asked`, `covered`, `weak` (any you leave out are skipped) |

1. Create a Notion connection: <https://www.notion.so/profile/integrations> → New → Internal,
   with read, update and insert content. Copy its secret into the **Notion** credential.
2. Share the page with your databases with the connection (⋯ → Connections → your connection).
3. Put the database links (⋯ → Copy link) into the adapter's Settings, and pick
   **SZZ Notes · Notion** in **SZZ Notes** → Notes Adapter. Publish both.

Images on topic pages are downloaded for Claude on each exam (Notion's image links expire).

**Moving an Obsidian vault to Notion:** `tools/notion-import.mjs` creates all four databases
from the vault (topic notes with their images, question banks, `komise-all.csv`, your exam
logs) under a page
you choose, and prints the Settings values:

```sh
NOTION_TOKEN=ntn_... node tools/notion-import.mjs --vault /path/to/vault --parent <page link> --only PRL
```

`--only PRL` imports one subject first, to check the result; run it again without `--only` for
the rest (it resumes where it stopped). The committee records and your exams go to a separate
**SZZ súkromné** page: they name examiners, so keep that page private and share only the
**SZZ okruhy** and **SZZ otázky** databases. HTML files you embed (`![[playground.html]]`) become Notion HTML blocks,
interactive on the page.

**Excalidraw drawings:** Claude (and Notion) can't read `.excalidraw` files, so export them to
PNG once; both backends then use the PNG wherever the note embeds the drawing (also
`#^group=` embeds of one group):

```sh
cd tools && npm install && npx playwright install chromium && cd ..
node tools/excalidraw-to-png.mjs /path/to/vault
```

It writes `<drawing>.excalidraw.png` next to each drawing (run it again with `--force` after
you change a drawing). The Excalidraw plugin's own PNG auto-export works too.

## How it works

```
Telegram ─► SZZ Quiz ─► pick topic (catalog + your notes + komise-all.csv + past exams)
                      ─► Examiner: Claude Code session, resumed every turn, streamed to Telegram
                      ─► "VERDICT" ─► Committee: a fresh Claude call that only sees the transcript
                      ─► verdict + buttons, exam log note
```

- **SZZ Quiz**: the main workflow. Sticky notes explain each part.
- **SZZ Notes**: the only way SZZ Quiz reaches your notes (a port, in hexagonal terms). It
  forwards each call to the adapter picked in its Notes Adapter node.
- **SZZ Notes · Markdown** and **SZZ Notes · Notion**: the adapters. Each has its own settings
  and storage format and answers five calls: `index` (your topic notes), `topic` (one note as
  Markdown, its images copied to a folder SZZ Quiz gives), `committee` (committee records),
  `history` (past exams), `save_exam` (stores a finished exam). Another notes app plugs in as
  one more workflow that answers the same calls; SZZ Quiz doesn't change.
- **SZZ Voice Reply**: text → Telegram voice note (Edge TTS, no key).
- Custom nodes (`n8n-nodes/`): **Claude Code** (runs `claude -p` on your subscription and
  streams to Telegram), **Telegram Polling Trigger** (no public URL needed), typing indicator,
  Edge TTS, send voice.

Claude Code runs lean: no settings files, no MCP servers, only the Read tool for your notes
folder and the photos you send. Images in your notes are read by Claude straight from the files.

## Changing it

Edit the workflows in n8n as you like. Your changes and settings stay when the container
restarts. The workflows are imported only on the first start (delete
`/home/node/.n8n/.szz-installed` in the volume to import a newer version; that replaces your
edits).

For development of this repo, see [`dev/`](dev): the Code node sources live in
`workflows/src/` and `dev/build-workflows.mjs` assembles `workflows/*.json`.

## License

MIT
