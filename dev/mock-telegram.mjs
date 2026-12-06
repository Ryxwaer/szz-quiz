#!/usr/bin/env node
// A fake Telegram Bot API for end-to-end tests of the workflow without a phone.
// Point a "Telegram bot" credential's Base URL at http://127.0.0.1:<port>.
//   POST /inject   {"message": {...}} or {"callback_query": {...}}  → delivered by getUpdates
//   GET  /log      → every bot call so far (method, body, message_id), newest last
//   POST /reset    → clear the log
// Usage: node dev/mock-telegram.mjs [port] [sample-photo.jpg] [sample-voice.ogg]
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.argv[2] || 5691);
const samples = { photo: process.argv[3], voice: process.argv[4] };
const queue = [];
const waiters = [];
const log = [];
let nextUpdateId = 1;
let nextMessageId = 1000;

const json = (res, body) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

function parseBody(req, raw, url) {
  const type = req.headers['content-type'] || '';
  if (type.includes('application/json')) return JSON.parse(raw.toString() || '{}');
  if (type.includes('x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw.toString()));
  if (type.includes('multipart')) return { multipart: true, bytes: raw.length, chat_id: raw.toString('latin1').match(/name="chat_id"\r\n\r\n([^\r]+)/)?.[1] };
  return Object.fromEntries(url.searchParams);
}

function deliver() {
  while (waiters.length && queue.length) {
    const { res, offset } = waiters.shift();
    json(res, { ok: true, result: queue.filter((u) => u.update_id >= offset) });
  }
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const raw = await readBody(req);

  if (url.pathname === '/inject') {
    const update = { update_id: nextUpdateId++, ...JSON.parse(raw.toString()) };
    queue.push(update);
    deliver();
    return json(res, { ok: true, update_id: update.update_id });
  }
  if (url.pathname === '/log') return json(res, log);
  if (url.pathname === '/reset') {
    log.length = 0;
    return json(res, { ok: true });
  }

  const file = url.pathname.match(/^\/file\/bot[^/]+\/(.+)$/);
  if (file) {
    const path = file[1].startsWith('voice') ? samples.voice : samples.photo;
    res.writeHead(200);
    return res.end(readFileSync(path));
  }

  const call = url.pathname.match(/^\/bot[^/]+\/(\w+)$/);
  if (!call) return json(res, { ok: false, description: 'not found' });
  const method = call[1];
  const body = parseBody(req, raw, url);

  if (method === 'getUpdates') {
    const offset = Number(body.offset || 0);
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].update_id < offset) queue.splice(i, 1);
    const ready = queue.filter((u) => u.update_id >= offset);
    if (ready.length) return json(res, { ok: true, result: ready });
    const waiter = { res, offset };
    waiters.push(waiter);
    setTimeout(() => {
      const i = waiters.indexOf(waiter);
      if (i !== -1) {
        waiters.splice(i, 1);
        json(res, { ok: true, result: [] });
      }
    }, Math.min(Number(body.timeout || 0), 25) * 1000);
    return;
  }

  const entry = { at: new Date().toISOString(), method, body };
  if (method !== 'sendChatAction') log.push(entry);
  if (method === 'getFile') {
    const kind = String(body.file_id).startsWith('voice') ? 'voice' : 'photos';
    return json(res, { ok: true, result: { file_id: body.file_id, file_path: `${kind}/${body.file_id}.${kind === 'voice' ? 'ogg' : 'jpg'}` } });
  }
  if (/^(send|edit)/.test(method)) {
    const message_id = method.startsWith('edit') ? Number(body.message_id) : nextMessageId++;
    entry.message_id = message_id;
    return json(res, { ok: true, result: { message_id, chat: { id: Number(body.chat_id) }, date: Date.now() / 1000, text: body.text } });
  }
  return json(res, { ok: true, result: true });
}).listen(port, '127.0.0.1', () => console.log(`mock Telegram on :${port}`));
