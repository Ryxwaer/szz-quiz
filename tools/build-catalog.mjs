#!/usr/bin/env node
// Builds catalog/<id>.json from an Obsidian SZZ vault laid out like the original:
//   <vault>/<SUBJECT>/Q<nn> - <name>.md   topic notes, frontmatter qid, official wording as the leading "> ..." line
//   <vault>/Exams/Questions/Q<n>.md       question banks (type: szz-questions, questions: [...])
// Usage: node tools/build-catalog.mjs <vault-dir> <output.json>
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';

const [vaultDir, outFile] = process.argv.slice(2);
if (!vaultDir || !outFile) {
  console.error('usage: build-catalog.mjs <vault-dir> <output.json>');
  process.exit(1);
}

// Just enough YAML for frontmatter: scalars and lists of scalars.
function parseFrontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return {};
  const data = {};
  let listKey = null;
  for (const line of match[1].split('\n')) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      data[listKey].push(unquote(item[1]));
      continue;
    }
    const pair = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!pair) continue;
    const [, key, value] = pair;
    if (value === '') {
      data[key] = [];
      listKey = key;
    } else {
      data[key] = unquote(value);
      listKey = null;
    }
  }
  return data;
}

function unquote(value) {
  const v = value.trim();
  if (v.startsWith('"') && v.endsWith('"')) return JSON.parse(v);
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function bodyOf(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n?/, '');
}

// The official wording is the first blockquote line of the note body.
function officialWording(text) {
  const line = bodyOf(text)
    .split('\n')
    .find((l) => l.trim().startsWith('>'));
  return line ? line.trim().replace(/^>\s*/, '').trim() : '';
}

const topics = [];
for (const subject of readdirSync(vaultDir)) {
  const dir = join(vaultDir, subject);
  if (!statSync(dir).isDirectory() || subject === 'Exams') continue;
  for (const file of readdirSync(dir)) {
    const name = basename(file, '.md');
    if (!/^Q\d+ - /.test(name)) continue;
    const text = readFileSync(join(dir, file), 'utf8');
    const front = parseFrontmatter(text);
    if (!front.qid) continue;
    topics.push({
      qid: String(Number(front.qid)),
      subject,
      name: name.replace(/^Q\d+ - /, ''),
      wording: officialWording(text),
      questions: [],
    });
  }
}

const byQid = new Map(topics.map((t) => [t.qid, t]));
const bankDir = join(vaultDir, 'Exams', 'Questions');
for (const file of readdirSync(bankDir)) {
  const front = parseFrontmatter(readFileSync(join(bankDir, file), 'utf8'));
  if (front.type !== 'szz-questions') continue;
  const topic = byQid.get(String(Number(front.qid)));
  if (!topic) throw new Error(`Question bank ${file} has no topic note`);
  topic.questions = front.questions;
}

topics.sort((a, b) => Number(a.qid) - Number(b.qid));
for (const t of topics) {
  if (!t.wording) throw new Error(`Q${t.qid}: no official wording found`);
  if (!t.questions.length) throw new Error(`Q${t.qid}: no questions`);
}

const catalog = {
  id: 'vut-fit-nisd-2026',
  school: 'VUT FIT',
  specialization: 'Informační systémy a databáze (NISD)',
  year: 2026,
  language: 'sk',
  topics,
};
writeFileSync(outFile, JSON.stringify(catalog, null, 2) + '\n');
console.log(`${topics.length} topics, ${topics.reduce((n, t) => n + t.questions.length, 0)} questions -> ${outFile}`);
