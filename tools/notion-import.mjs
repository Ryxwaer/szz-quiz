#!/usr/bin/env node
// Imports an Obsidian SZZ vault into Notion, in the shape the Notion notes adapter reads:
//   <parent page>
//   ├── SZZ okruhy           database: one page per topic note (shareable)
//   ├── SZZ otázky           database: one row per committee question (shareable)
//   └── SZZ súkromné         page (keep private: examiner names, your exams)
//       ├── Komise           database: komise-all.csv
//       └── SZZ skúšky       database: your exam logs
//
//   NOTION_TOKEN=ntn_... node tools/notion-import.mjs --vault <path> --parent <page link>
//     [--topics SZZ] [--questions SZZ/Exams/Questions] [--committee Resources/komise-all.csv] [--logs SZZ/Exams/Logs]
//     [--only PRL]           only topics of this subject (try one first)
//     [--no-questions] [--no-committee] [--no-logs]
//     [--state <file>]       progress file (default notion-import.state.json); rerun to resume
//     [--preview <note.md>]  print what a note becomes, without calling Notion
//
// The token is an internal Notion connection's secret (notion.so/profile/integrations), and the
// parent page must be shared with that connection (••• → Connections). Needs Node 20+.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, basename, dirname, extname, relative } from 'node:path';

// ---------------------------------------------------------------- options
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const vault = opt('vault');
const parentLink = opt('parent');
const topicsDir = opt('topics', 'SZZ');
const committeeCsv = opt('committee', 'Resources/komise-all.csv');
const questionsDir = opt('questions', 'SZZ/Exams/Questions');
const logsDir = opt('logs', 'SZZ/Exams/Logs');
const only = opt('only');
const stateFile = opt('state', 'notion-import.state.json');
const API = opt('api', 'https://api.notion.com');
const token = process.env.NOTION_TOKEN;
const preview = opt('preview');
if (!vault || (!preview && (!parentLink || !token))) {
  console.error('usage: NOTION_TOKEN=... node tools/notion-import.mjs --vault <path> --parent <page link> [options]');
  process.exit(2);
}
const notionId = (link) => {
  const hex = String(link).replace(/-/g, '').match(/[0-9a-f]{32}(?![0-9a-f])/i)?.[0];
  if (!hex) throw new Error(`not a Notion link or ID: ${link}`);
  return hex;
};

const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : { databases: {}, pages: {}, done: {} };
const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 1));
const skipped = [];

// ---------------------------------------------------------------- Notion API (≈3 requests/s, retries)
let lastCall = 0;
async function notion(method, path, body, { form } = {}) {
  for (let attempt = 1; ; attempt++) {
    const wait = lastCall + 340 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const res = await fetch(`${API}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': '2026-03-11',
        ...(form ? {} : { 'Content-Type': 'application/json' }),
      },
      body: form ?? (body ? JSON.stringify(body) : undefined),
    });
    if (res.ok) return res.json();
    const text = await res.text();
    if ((res.status === 429 || res.status >= 500) && attempt < 6) {
      const after = Number(res.headers.get('retry-after')) || 2 ** attempt;
      await new Promise((r) => setTimeout(r, after * 1000));
      continue;
    }
    throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 500)}`);
  }
}

const richText = (s) => {
  const chunks = String(s ?? '').match(/[\s\S]{1,2000}/g) ?? [];
  return chunks.slice(0, 100).map((content) => ({ type: 'text', text: { content } }));
};
const select = (s) => (s ? { select: { name: String(s).replace(/,/g, ';').slice(0, 100) } } : { select: null });
const number = (n) => ({ number: n === '' || n == null || Number.isNaN(Number(n)) ? null : Number(n) });

async function database(key, parentId, title, properties, icon) {
  if (state.databases[key]) return state.databases[key];
  const db = await notion('POST', '/databases', {
    parent: { type: 'page_id', page_id: parentId },
    title: richText(title),
    icon: { type: 'emoji', emoji: icon },
    initial_data_source: { properties },
  });
  state.databases[key] = { id: db.id, dataSource: db.data_sources[0].id, url: db.url };
  save();
  return state.databases[key];
}

async function page(parentId, title, icon) {
  const p = await notion('POST', '/pages', { parent: { type: 'page_id', page_id: parentId }, icon: { type: 'emoji', emoji: icon }, properties: { title: { title: richText(title) } } });
  return p.id;
}

// ---------------------------------------------------------------- vault → Notion-flavored Markdown
function files(dir, test) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name.startsWith('.') ? [] : files(full, test);
    return test(e.name) ? [full] : [];
  });
}

function frontmatter(text) {
  const block = text.match(/^---\n([\s\S]*?)\n---\n?/);
  const fields = {};
  let list = null;
  for (const line of (block?.[1] ?? '').split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && list) {
      list.push(unquote(item[1]));
      continue;
    }
    const pair = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!pair) continue;
    if (pair[2] === '') fields[pair[1]] = list = [];
    else {
      fields[pair[1]] = unquote(pair[2]);
      list = null;
    }
  }
  return { fields, body: text.slice(block ? block[0].length : 0) };
}
function unquote(value) {
  const v = value.trim();
  if (v === '[]') return [];
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  return v;
}
const wikiTarget = (s) => String(s ?? '').replace(/^\[\[|\]\]$/g, '').split('|')[0];

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
const imagesByName = new Map(files(vault, (n) => IMAGE.test(n)).map((f) => [basename(f), f]));
const htmlByName = new Map(files(vault, (n) => /\.html?$/i.test(n)).map((f) => [basename(f), f]));
const ALLOWED_TAGS = /^<\/?(audio|callout|equation|span|br|b|i|s|u|mention|columns|column|toggle|table|tr|td|th|colgroup|col|image|file|video|pdf|embed|bookmark)\b/i;

// Returns [{ text } | { image: absolute path } | { html: absolute path }], in page order.
function convert(body, noteFile, note) {
  const out = [];
  let text = body.trim();

  // Code (fenced and inline) is masked so nothing inside it is converted; Obsidian comments go.
  const code = [];
  text = text.replace(/```[\s\S]*?```|`[^`\n]*`/g, (m) => `\u0001${code.push(m) - 1}\u0001`).replace(/%%[\s\S]*?%%/g, '');
  text = text
          // ![](youtube link) → video embed
          .replace(/!\[[^\]]*\]\((https?:\/\/(?:www\.)?(?:youtu\.be|youtube\.com)\/[^)\s]+)\)/g, '\n<video source="$1"></video>\n')
          // <iframe src=…> (e.g. a Google Drive video) → Notion embed
          .replace(/<iframe[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/iframe>/g, '\n<embed source="$1"></embed>\n')
          // audio players (R2 links) → Notion audio blocks
          .replace(/<audio[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/audio>/g, '\n<audio source="$1"></audio>\n')
          // single-line display math → bare $$ lines
          .replace(/^\s*\$\$(.+?)\$\$\s*$/gm, '$$$$\n$1\n$$$$')
          // Obsidian callouts → Notion callouts; foldable ones ("[!question]-") → toggles
          .replace(/^> \[!(\w+)\]([+-]?) ?(.*)\n((?:>.*(?:\n|$))*)/gm, (m, kind, fold, title, rest) => {
            const icon = { question: '❓', important: '❗', tip: '💡', example: '📝', warning: '⚠️', note: '📌' }[kind.toLowerCase()] ?? '💬';
            // images can't be inside a callout here (they are uploaded between Markdown parts),
            // so they follow it
            const all = rest.split('\n').map((l) => l.replace(/^> ?/, ''));
            // code blocks in the callout carry the "> " prefix on every line
            for (const [, i] of `${title}\n${rest}`.matchAll(/\u0001(\d+)\u0001/g)) code[i] = code[i].replace(/\n> ?/g, '\n');
            const embeds = all.filter((l) => /^\s*!\[/.test(l)).map((l) => l.trim());
            const lines = all.filter((l) => !/^\s*!\[/.test(l)).join('\n').trim();
            const head = title.trim() ? `**${title.trim()}**` : lines.split('\n')[0];
            const children = title.trim() ? lines : lines.split('\n').slice(1).join('\n').trim();
            const after = embeds.map((e) => `\n${e}\n`).join('');
            if (fold) return `<toggle>\n${icon} ${head}${children ? `\n\n${children}` : ''}\n</toggle>\n${after}`;
            return `<callout icon="${icon}">\n${head}${children ? `\n\n${children}` : ''}\n</callout>\n${after}`;
          })
          // image and HTML embeds → placeholders (uploaded separately)
          .replace(/!\[\[([^\]|#]+)(#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, (m, target, fragment) => {
            const name = target.trim();
            if (IMAGE.test(name)) {
              const file = imagesByName.get(basename(name));
              if (file) return `\n\u0000${file}\u0000\n`;
              skipped.push(`${note}: image not found ${name}`);
              return '';
            }
            // HTML playgrounds → Notion HTML blocks (rendered interactively)
            if (/\.html?$/i.test(name) && htmlByName.has(basename(name))) return `\n\u0000${htmlByName.get(basename(name))}\u0000\n`;
            // Excalidraw: its exported image (tools/excalidraw-to-png.mjs, or the plugin's auto-export);
            // "#^group=<id>" embeds only that group
            const drawing = basename(name).replace(/\.md$/, '');
            const group = fragment?.match(/\^group=([\w-]+)/)?.[1];
            const exported = [group && `${drawing}.${group}.png`, `${drawing}.png`, `${drawing}.svg`, drawing.replace(/\.excalidraw$/, '.png'), drawing.replace(/\.excalidraw$/, '.svg')]
              .filter(Boolean)
              .map((n) => imagesByName.get(n))
              .find(Boolean);
            if (/\.excalidraw$/.test(drawing) && exported) return `\n\u0000${exported}\u0000\n`;
            skipped.push(`${note}: embed not imported ${name}`);
            return '';
          })
          .replace(/!\[([^\]]*)\]\((?!https?:)([^)\s]+)\)/g, (m, alt, target) => {
            const file = join(dirname(noteFile), decodeURIComponent(target));
            if (IMAGE.test(target) && existsSync(file)) return `\n\u0000${file}\u0000\n`;
            skipped.push(`${note}: image not found ${target}`);
            return '';
          })
          // wikilinks → their label (pages are linked by name only)
          .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
          .replace(/\[\[([^\]#]+)(#[^\]]*)?\]\]/g, (m, t) => basename(t))
          // ==highlight==
          .replace(/==([^=\n]+)==/g, '<span color="yellow_bg">$1</span>')
          // any other HTML-looking tag is shown as text
          .replace(/<(?=\/?[A-Za-z])/g, (lt, offset, s) => (ALLOWED_TAGS.test(s.slice(offset)) ? lt : '\\<'));
  if (/\\<(iframe|div)\b/.test(text)) skipped.push(`${note}: HTML (iframe/div) kept as text`);
  text = text.replace(/\u0001(\d+)\u0001/g, (m, i) => code[Number(i)]);

  for (const [i, chunk] of text.split('\u0000').entries()) {
    if (i % 2) out.push(/\.html?$/i.test(chunk) ? { html: chunk } : { image: chunk });
    else if (chunk.trim()) out.push({ text: chunk.trim() });
  }
  return out;
}

const MIME = { html: 'text/html', htm: 'text/html', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };
async function upload(file) {
  const type = MIME[extname(file).slice(1).toLowerCase()];
  const created = await notion('POST', '/file_uploads', { filename: basename(file), content_type: type });
  const form = new FormData();
  form.append('file', new Blob([readFileSync(file)], { type }), basename(file));
  await notion('POST', `/file_uploads/${created.id}/send`, null, { form });
  return created.id;
}

// A page in a data source with content made of Markdown and uploaded images.
async function createPage(...args) {
  try {
    return await createPageOrThrow(...args);
  } catch (e) {
    skipped.push(`${args[3]}: page not imported (${e.message.slice(0, 300)})`);
    console.log(`FAILED ${args[3]}`);
    return null;
  }
}

async function createPageOrThrow(dataSource, properties, blocks, note) {
  const first = blocks[0]?.text ? blocks.shift().text : '';
  const p = await notion('POST', '/pages', { parent: { type: 'data_source_id', data_source_id: dataSource }, properties, ...(first ? { markdown: first, markdown_version: 'v2' } : {}) });
  try {
    await fillPage(p, blocks, note);
  } catch (e) {
    await notion('PATCH', `/pages/${p.id}`, { in_trash: true }); // a rerun starts this page again
    throw e;
  }
  return p;
}

async function fillPage(p, blocks, note) {
  for (const block of blocks) {
    if (block.text) {
      await notion('PATCH', `/pages/${p.id}/markdown`, { type: 'insert_content', insert_content: { content: block.text }, markdown_version: 'v2' });
      continue;
    }
    const file = block.image ?? block.html;
    try {
      const id = await upload(file);
      // an uploaded .html file in an embed block is an HTML block, rendered on the page
      const child = block.html
        ? { type: 'embed', embed: { type: 'file_upload', file_upload: { id } } }
        : { type: 'image', image: { type: 'file_upload', file_upload: { id } } };
      await notion('PATCH', `/blocks/${p.id}/children`, { children: [child] });
    } catch (e) {
      skipped.push(`${note}: ${relative(vault, file)} failed (${e.message.slice(0, 120)})`);
    }
  }
}

// ---------------------------------------------------------------- import
if (preview) {
  for (const block of convert(frontmatter(readFileSync(preview, 'utf8')).body, preview, basename(preview))) {
    console.log(block.text ?? (block.html ? `[html ${relative(vault, block.html)}]` : `[image ${relative(vault, block.image)}]`));
    for (const tag of ['callout', 'toggle']) {
      if (block.text && (block.text.match(new RegExp(`<${tag}\\b`, 'g')) ?? []).length !== (block.text.match(new RegExp(`</${tag}>`, 'g')) ?? []).length) console.log(`warning: unclosed <${tag}> in this part (Notion will reject it)`);
    }
  }
  if (skipped.length) console.log(`\nNot imported:\n- ${skipped.join('\n- ')}`);
  process.exit(0);
}
const parentId = notionId(parentLink);
state.privatePage ??= await page(parentId, 'SZZ súkromné', '🔒');
save();

// Topics
const topics = await database(
  'topics',
  parentId,
  'SZZ okruhy',
  {
    Name: { title: {} },
    qid: { number: {} },
    subject: { select: {} },
    status: { select: {} },
    block: { select: {} },
    asked: { number: {} },
    komise122: { number: {} },
  },
  '📚',
);
const topicFiles = files(join(vault, topicsDir), (n) => n.endsWith('.md'))
  .map((file) => ({ file, ...frontmatter(readFileSync(file, 'utf8')) }))
  .filter(({ fields }) => /^\d+$/.test(fields.qid ?? '') && !fields.type)
  .filter(({ fields }) => !only || wikiTarget(fields.subject) === only)
  .sort((a, b) => Number(a.fields.qid) - Number(b.fields.qid));
for (const { file, fields, body } of topicFiles) {
  const key = `topic:${relative(vault, file)}`;
  if (state.done[key]) continue;
  const name = basename(file, '.md');
  const p = await createPage(
    topics.dataSource,
    {
      Name: { title: richText(name) },
      qid: number(fields.qid),
      subject: select(wikiTarget(fields.subject)),
      status: select(fields.status),
      block: select(fields.block),
      asked: number(fields.asked),
      komise122: number(fields.komise122),
    },
    convert(body, file, name),
    name,
  );
  if (!p) continue;
  state.done[key] = p.id;
  save();
  console.log(`topic ${name}`);
}

// Question banks (one note per topic: type szz-questions, qid, questions list)
if (!flag('no-questions') && existsSync(join(vault, questionsDir))) {
  const questions = await database('questions', parentId, 'SZZ otázky', { 'Otázka': { title: {} }, qid: { number: {} }, subject: { select: {} } }, '❓');
  const banks = files(join(vault, questionsDir), (n) => n.endsWith('.md'))
    .map((file) => ({ file, fields: frontmatter(readFileSync(file, 'utf8')).fields }))
    .filter(({ fields }) => fields.type === 'szz-questions' && Array.isArray(fields.questions))
    .filter(({ fields }) => !only || wikiTarget(fields.subject) === only)
    .sort((a, b) => Number(a.fields.qid) - Number(b.fields.qid));
  for (const { file, fields } of banks) {
    for (const [i, question] of fields.questions.entries()) {
      const key = `question:${relative(vault, file)}:${i}`;
      if (state.done[key]) continue;
      await notion('POST', '/pages', {
        parent: { type: 'data_source_id', data_source_id: questions.dataSource },
        properties: { 'Otázka': { title: richText(question) }, qid: number(fields.qid), subject: select(wikiTarget(fields.subject)) },
      });
      state.done[key] = true;
    }
    save();
    console.log(`questions Q${fields.qid}`);
  }
}

// Committee records
if (!flag('no-committee') && existsSync(join(vault, committeeCsv))) {
  const committee = await database(
    'committee',
    state.privatePage,
    'Komise',
    {
      'Komisař': { title: {} },
      'Předmět': { select: {} },
      Okruh: { rich_text: {} },
      'Číslo okruhu': { number: {} },
      Spolehlivost: { select: {} },
      Rok: { number: {} },
      'Na co se ptal': { rich_text: {} },
    },
    '🎓',
  );
  const rows = parseCsv(readFileSync(join(vault, committeeCsv), 'utf8'));
  const header = rows.shift().map((h) => h.trim());
  const col = (row, name) => row[header.indexOf(name)] ?? '';
  for (const [i, row] of rows.entries()) {
    const key = `committee:${i}`;
    if (state.done[key] || row.length < 2) continue;
    await notion('POST', '/pages', {
      parent: { type: 'data_source_id', data_source_id: committee.dataSource },
      properties: {
        'Komisař': { title: richText(col(row, 'Komisař')) },
        'Předmět': select(col(row, 'Předmět')),
        Okruh: { rich_text: richText(col(row, 'Okruh')) },
        'Číslo okruhu': number(col(row, 'Číslo okruhu')),
        Spolehlivost: select(col(row, 'Spolehlivost')),
        Rok: number(col(row, 'Rok')),
        'Na co se ptal': { rich_text: richText(col(row, 'Na co se ptal')) },
      },
    });
    state.done[key] = true;
    if (i % 50 === 0) {
      save();
      console.log(`committee ${i}/${rows.length}`);
    }
  }
  save();
}

// Exam logs
if (!flag('no-logs')) {
  const exams = await database(
    'exams',
    state.privatePage,
    'SZZ skúšky',
    {
      Name: { title: {} },
      date: { date: {} },
      qid: { number: {} },
      subject: { select: {} },
      topic: { rich_text: {} },
      grade: { select: {} },
      asked: { rich_text: {} },
      covered: { rich_text: {} },
      weak: { rich_text: {} },
    },
    '📝',
  );
  for (const file of files(join(vault, logsDir), (n) => n.endsWith('.md')).sort()) {
    const key = `log:${relative(vault, file)}`;
    if (state.done[key]) continue;
    const { fields, body } = frontmatter(readFileSync(file, 'utf8'));
    if (fields.type !== 'szz-exam') continue;
    const list = (v) => (Array.isArray(v) ? v.join('\n') : String(v ?? ''));
    const name = basename(file, '.md');
    const p = await createPage(
      exams.dataSource,
      {
        Name: { title: richText(name) },
        date: fields.date ? { date: { start: String(fields.date) } } : { date: null },
        qid: number(fields.qid),
        subject: select(fields.subject),
        topic: { rich_text: richText(wikiTarget(fields.topic)) },
        grade: select(fields.grade),
        asked: { rich_text: richText(fields.asked) },
        covered: { rich_text: richText(list(fields.covered)) },
        weak: { rich_text: richText(list(fields.weak)) },
      },
      convert(body, file, name),
      name,
    );
    if (!p) continue;
    state.done[key] = p.id;
    save();
    console.log(`exam ${name}`);
  }
}

// RFC 4180 CSV
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows;
}

// ---------------------------------------------------------------- report
console.log('\nDone. Settings for SZZ Notes · Notion:');
console.log(`  TOPICS_DATABASE     ${state.databases.topics?.url ?? ''}`);
console.log(`  COMMITTEE_DATABASE  ${state.databases.committee?.url ?? ''}`);
console.log(`  QUESTIONS_DATABASE  ${state.databases.questions?.url ?? ''}`);
console.log(`  EXAMS_DATABASE      ${state.databases.exams?.url ?? ''}`);
if (skipped.length) console.log(`\nNot imported (${skipped.length}):\n- ` + [...new Set(skipped)].join('\n- '));
