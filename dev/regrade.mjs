#!/usr/bin/env node
// Grader parity check: re-grades logged exams (Markdown exam logs) with the committee prompt
// from workflows/src/quiz/build-grading-prompt.js and compares with the grade in the log.
//   node dev/regrade.mjs --out results.jsonl [--model opus] [--effort high] [--jobs 3] log.md...
// Runs `claude` with the same flags as the Claude Code node (subscription login or
// CLAUDE_CODE_OAUTH_TOKEN). Prints one JSON line per log and a summary.
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  return argv.splice(i, 2)[1];
};
const out = opt('out', null);
const model = opt('model', 'opus');
const effort = opt('effort', 'high');
const jobs = Number(opt('jobs', 3));
const school = opt('school', 'VUT FIT, špecializácia NISD');
const logs = argv;

const GRADES = 'ABCDEF';
const promptSource = readFileSync(join(root, 'workflows/src/quiz/build-grading-prompt.js'), 'utf8');

// An exam log → what the "Parse Examiner Reply" node would hold for that exam.
function parseLog(file) {
  const text = readFileSync(file, 'utf8');
  const fm = text.match(/^---\n([\s\S]*?)\n---\n/);
  const field = (k) => fm[1].match(new RegExp(`^${k}:\\s*"?(.*?)"?\\s*$`, 'm'))?.[1] ?? '';
  const body = text.slice(fm[0].length).split(/^## Evaluation/m)[0];
  const transcript = [];
  for (const part of body.split(/^\*\*(Examiner|Me):\*\*\n/m).slice(1).reduce((acc, x, i, a) => (i % 2 ? acc : [...acc, [x, a[i + 1]]]), [])) {
    transcript.push({ role: part[0] === 'Examiner' ? 'examiner' : 'student', text: part[1].trim() });
  }
  return {
    file,
    grade: field('grade'),
    qid: field('qid'),
    subject: field('subject'),
    topicName: (field('topic').match(/\[\[Q\d+ - (.*)\]\]/) ?? [])[1] ?? '',
    transcript: JSON.stringify(transcript),
    modelAnswer: '',
  };
}

function buildPrompt(exam) {
  const $ = (name) => ({ first: () => ({ json: name === 'Config' ? { SCHOOL_LABEL: school } : exam }) });
  return new Function('$', promptSource)($)[0].json;
}

function runClaude({ systemPrompt, prompt, jsonSchema }) {
  const dir = mkdtempSync(join(tmpdir(), 'szz-regrade-'));
  const sp = join(dir, 'system.md');
  writeFileSync(sp, systemPrompt);
  const args = ['-p', '--output-format', 'json', '--setting-sources', '', '--strict-mcp-config', '--tools', '', '--no-session-persistence'];
  args.push('--model', model, '--effort', effort, '--json-schema', jsonSchema, '--system-prompt-file', sp);
  return new Promise((resolve, reject) => {
    const child = spawn('claude', args, { cwd: dir });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => {
      rmSync(dir, { recursive: true, force: true });
      try {
        const res = JSON.parse(stdout);
        if (!res.structured_output) throw new Error(res.result || 'no structured output');
        resolve({ ...res.structured_output, usage: res.usage, durationMs: res.duration_ms });
      } catch (e) {
        reject(new Error(`claude exited ${code}: ${e.message} ${stderr.slice(0, 300)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

const results = [];
let next = 0;
async function worker() {
  while (next < logs.length) {
    const exam = parseLog(logs[next++]);
    try {
      const verdict = await runClaude(buildPrompt(exam));
      const diff = GRADES.indexOf(verdict.grade) - GRADES.indexOf(exam.grade);
      const row = { log: basename(exam.file), qid: exam.qid, logged: exam.grade, regraded: verdict.grade, diff, evaluation: verdict.evaluation, weak: verdict.weak, ms: verdict.durationMs };
      results.push(row);
      console.log(JSON.stringify(row));
      if (out) appendFileSync(out, JSON.stringify(row) + '\n');
    } catch (e) {
      console.error(`${basename(exam.file)}: ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, logs.length) }, worker));

const n = results.length;
const within = (k) => results.filter((r) => Math.abs(r.diff) <= k).length;
console.log(
  `\n${n} graded: exact ${within(0)}/${n}, within one grade ${within(1)}/${n}, ` +
    `stricter ${results.filter((r) => r.diff > 0).length}, more lenient ${results.filter((r) => r.diff < 0).length}`,
);
