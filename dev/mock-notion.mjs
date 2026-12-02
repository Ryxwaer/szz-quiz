#!/usr/bin/env node
// A fake Notion API serving a Markdown notes folder, for testing the Notion adapter without a
// Notion workspace. Three databases (fixed IDs below):
//   topics    → topic notes in <notes>/<topics folder> (frontmatter qid, subject, status)
//   committee → <notes>/<committee csv>
//   exams     → exam logs in <notes>/<logs folder>, plus pages created through the API
//   questions → question banks in <notes>/<questions folder>, one row per question
// Implements: GET /v1/databases/:id, GET /v1/data_sources/:id, POST /v1/data_sources/:id/query
// (paged), GET /v1/pages/:id/markdown, POST /v1/pages; images are served from /files/...
// with an expiring-link-like query string. GET /log lists the requests; GET /created the pages.
// Usage: node dev/mock-notion.mjs <port> <notes> [topics=SZZ] [csv=Resources/komise-all.csv] [logs=SZZ/Exams/Logs]
import { createServer } from 'node:http';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, basename, relative } from 'node:path';
import { randomUUID } from 'node:crypto';

const [port = 5695, notes, topicsDir = 'SZZ', csvFile = 'Resources/komise-all.csv', logsDir = 'SZZ/Exams/Logs', questionsDir = 'SZZ/Exams/Questions'] = process.argv.slice(2);
export const DB = {
  topics: '1a000000000000000000000000000001',
  committee: '1a000000000000000000000000000002',
  exams: '1a000000000000000000000000000003',
  questions: '1a000000000000000000000000000004',
};
const dsId = (db) => db.replace(/^1a/, '2b');
const base = `http://127.0.0.1:${port}`;

// ---- notes → pages
function files(dir, test) {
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
      list.push(item[1].replace(/^"|"$/g, ''));
      continue;
    }
    const pair = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!pair) continue;
    if (pair[2] === '') fields[pair[1]] = list = [];
    else {
      fields[pair[1]] = pair[2].replace(/^"|"$/g, '');
      list = null;
    }
  }
  return { fields, body: text.slice(block ? block[0].length : 0) };
}
const rt = (s) => [{ type: 'text', plain_text: String(s), text: { content: String(s) } }];
const prop = {
  title: (s) => ({ type: 'title', title: rt(s) }),
  text: (s) => ({ type: 'rich_text', rich_text: s === '' ? [] : rt(s) }),
  number: (n) => ({ type: 'number', number: n === '' || n == null ? null : Number(n) }),
  select: (s) => ({ type: 'select', select: s ? { name: s } : null }),
  date: (s) => ({ type: 'date', date: s ? { start: s } : null }),
};
const page = (id, db, properties, markdown) => ({ object: 'page', id, in_trash: false, parent: { type: 'data_source_id', data_source_id: dsId(db) }, properties, markdown });

const images = new Map(files(notes, (n) => /\.(png|jpe?g|gif|webp|svg)$/i.test(n)).map((f) => [basename(f), f]));
const toNotionMarkdown = (body) =>
  body
    .replace(/!\[\[([^\]|#]+)[^\]]*\]\]/g, (m, name) => (images.has(basename(name.trim())) ? `![](${base}/files/${encodeURIComponent(basename(name.trim()))}?X-Amz-Signature=abc&X-Amz-Expires=3600)` : m))
    .trim();

const pages = { topics: [], committee: [], exams: [], questions: [] };
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
for (const file of files(join(notes, topicsDir), (x) => x.endsWith('.md'))) {
  const { fields, body } = frontmatter(readFileSync(file, 'utf8'));
  if (!/^\d+$/.test(fields.qid ?? '') || fields.type) continue;
  pages.topics.push(page(uuid(), DB.topics, { Name: prop.title(basename(file, '.md')), qid: prop.number(fields.qid), subject: prop.select(fields.subject), status: prop.select(fields.status) }, toNotionMarkdown(body)));
}
if (existsSync(join(notes, csvFile))) {
  const lines = readFileSync(join(notes, csvFile), 'utf8').split('\n').slice(1);
  for (const line of lines) {
    const cells = [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]);
    if (cells.length < 6) continue;
    pages.committee.push(page(uuid(), DB.committee, { 'Komisař': prop.title(cells[0]), 'Číslo okruhu': prop.text(cells[3]), Rok: prop.number(cells[5]) }, ''));
  }
}
if (existsSync(join(notes, logsDir))) {
  for (const file of files(join(notes, logsDir), (x) => x.endsWith('.md'))) {
    const { fields, body } = frontmatter(readFileSync(file, 'utf8'));
    if (fields.type !== 'szz-exam') continue;
    const list = (v) => (Array.isArray(v) ? v.join('\n') : '');
    pages.exams.push(page(uuid(), DB.exams, { Name: prop.title(basename(file, '.md')), date: prop.date(fields.date), qid: prop.number(fields.qid), subject: prop.select(fields.subject), grade: prop.select(fields.grade), asked: prop.text(fields.asked ?? ''), covered: prop.text(list(fields.covered)), weak: prop.text(list(fields.weak)) }, body.trim()));
  }
}
if (existsSync(join(notes, questionsDir))) {
  for (const file of files(join(notes, questionsDir), (x) => x.endsWith('.md'))) {
    const { fields } = frontmatter(readFileSync(file, 'utf8'));
    if (fields.type !== 'szz-questions' || !Array.isArray(fields.questions)) continue;
    for (const q of fields.questions) pages.questions.push(page(uuid(), DB.questions, { 'Otázka': prop.title(q), qid: prop.number(fields.qid), subject: prop.select(fields.subject) }, ''));
  }
}
const schema = {
  exams: { Name: 'title', date: 'date', qid: 'number', subject: 'select', topic: 'rich_text', grade: 'select', asked: 'rich_text', covered: 'rich_text', weak: 'rich_text' },
};
const dbName = Object.fromEntries(Object.entries(DB).map(([k, v]) => [v, k]));
const dsName = Object.fromEntries(Object.entries(DB).map(([k, v]) => [dsId(v), k]));
const strip = (id) => id.replace(/-/g, '');

// Request property values → response property values (rich text gets plain_text).
function withPlainText(value) {
  const type = Object.keys(value)[0];
  const v = value[type];
  const fill = (list) => list.map((t) => ({ ...t, plain_text: t.text?.content ?? '' }));
  return { type, [type]: ['title', 'rich_text'].includes(type) ? fill(v) : v };
}

// ---- server
const log = [];
const created = [];
const send = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};
const notFound = (res) => send(res, 404, { object: 'error', status: 404, code: 'object_not_found', message: 'Could not find object.' });

createServer(async (req, res) => {
  const url = new URL(req.url, base);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  const path = url.pathname;

  if (path === '/log') return send(res, 200, log);
  if (path === '/created') return send(res, 200, created);
  if (path.startsWith('/files/')) {
    const file = images.get(decodeURIComponent(path.slice(7)));
    if (!file) return notFound(res);
    res.writeHead(200, { 'Content-Type': file.endsWith('.svg') ? 'image/svg+xml' : 'image/png' });
    return res.end(readFileSync(file));
  }

  log.push({ method: req.method, path: path + url.search, version: req.headers['notion-version'], body });
  if (!/^Bearer \S+/.test(req.headers.authorization ?? '')) return send(res, 401, { object: 'error', status: 401, code: 'unauthorized', message: 'API token is invalid.' });
  if (!req.headers['notion-version']) return send(res, 400, { object: 'error', status: 400, code: 'missing_version', message: 'Notion-Version header missing' });

  let m;
  if ((m = path.match(/^\/v1\/databases\/([\w-]+)$/)) && req.method === 'GET') {
    const name = dbName[strip(m[1])];
    if (!name) return notFound(res);
    return send(res, 200, { object: 'database', id: m[1], data_sources: [{ id: dsId(strip(m[1])), name }] });
  }
  if ((m = path.match(/^\/v1\/data_sources\/([\w-]+)$/)) && req.method === 'GET') {
    const name = dsName[strip(m[1])];
    if (!name) return notFound(res);
    const props = Object.fromEntries(Object.entries(schema[name] ?? {}).map(([k, type]) => [k, { id: k, name: k, type, [type]: {} }]));
    return send(res, 200, { object: 'data_source', id: m[1], properties: props });
  }
  if ((m = path.match(/^\/v1\/data_sources\/([\w-]+)\/query$/)) && req.method === 'POST') {
    const name = dsName[strip(m[1])];
    if (!name) return notFound(res);
    const size = Math.min(body?.page_size ?? 100, 100);
    const start = Number(body?.start_cursor ?? 0);
    const all = pages[name];
    const results = all.slice(start, start + size).map(({ markdown, ...p }) => p);
    const more = start + size < all.length;
    return send(res, 200, { object: 'list', results, has_more: more, next_cursor: more ? String(start + size) : null });
  }
  if ((m = path.match(/^\/v1\/pages\/([\w-]+)\/markdown$/)) && req.method === 'GET') {
    const p = Object.values(pages).flat().find((x) => strip(x.id) === strip(m[1]));
    if (!p) return notFound(res);
    if (url.searchParams.get('markdown_version') !== 'v2') return send(res, 400, { object: 'error', status: 400, code: 'validation_error', message: 'test mock expects markdown_version=v2' });
    return send(res, 200, { object: 'page_markdown', id: p.id, markdown: p.markdown, truncated: false, unknown_block_ids: [] });
  }
  if (path === '/v1/pages' && req.method === 'POST') {
    const name = dsName[strip(body?.parent?.data_source_id ?? '')];
    if (!name) return notFound(res);
    for (const [k, v] of Object.entries(body.properties ?? {})) {
      const type = schema[name]?.[k];
      if (!type || !(type in v)) return send(res, 400, { object: 'error', status: 400, code: 'validation_error', message: `${k} is not a property that exists or has the wrong type.` });
    }
    const p = { object: 'page', id: randomUUID(), in_trash: false, parent: body.parent, properties: Object.fromEntries(Object.entries(body.properties).map(([k, v]) => [k, withPlainText(v)])), markdown: body.markdown ?? '' };
    pages[name].push(p);
    created.push(body);
    return send(res, 200, p);
  }
  return send(res, 400, { object: 'error', status: 400, code: 'invalid_request_url', message: `mock: ${req.method} ${path} not implemented` });
}).listen(port, () => console.log(`mock Notion API on ${base}: ${pages.topics.length} topics, ${pages.committee.length} committee records, ${pages.exams.length} exams, ${pages.questions.length} questions`));
