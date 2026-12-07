// Reads your past exams from the exam log notes (frontmatter type: szz-exam), so exams you
// took before - or edited by hand - count for topic selection.
// Without EXAM_LOG_FOLDER there is nowhere to keep exams: SZZ Quiz gets `setupHint` and
// refuses to start. A folder that doesn't exist yet just means no exams so far.
const fs = require('fs');
const path = require('path');

const { NOTES_ROOT, EXAM_LOG_FOLDER } = $input.first().json; // Settings
if (!String(EXAM_LOG_FOLDER ?? '').trim()) return [{ json: { setupHint: 'set `EXAM_LOG_FOLDER` in SZZ Notes · Markdown → Settings' } }];
const dir = path.join(NOTES_ROOT, EXAM_LOG_FOLDER);
if (!fs.existsSync(dir)) return [];

// Frontmatter with "key: value" lines and "  - item" lists.
function frontmatter(text) {
  const block = text.match(/^---\n([\s\S]*?)\n---/);
  if (!block) return {};
  const fields = {};
  let list = null;
  for (const line of block[1].split('\n')) {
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
  return fields;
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

return fs
  .readdirSync(dir)
  .filter((name) => name.endsWith('.md'))
  .map((name) => frontmatter(fs.readFileSync(path.join(dir, name), 'utf8')))
  .filter((exam) => exam.type === 'szz-exam' && exam.qid)
  .map((exam) => ({
    json: {
      date: String(exam.date ?? ''),
      qid: String(Number(exam.qid)),
      grade: String(exam.grade ?? ''),
      asked: String(exam.asked ?? ''),
      covered: JSON.stringify(Array.isArray(exam.covered) ? exam.covered : []),
      weak: JSON.stringify(Array.isArray(exam.weak) ? exam.weak : []),
    },
  }));
