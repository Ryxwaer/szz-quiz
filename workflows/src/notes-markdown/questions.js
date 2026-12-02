// Reads the question banks: one note per topic in QUESTIONS_FOLDER (frontmatter type:
// szz-questions, qid, and a "questions" list). One item per question: qid, question.
const fs = require('fs');
const path = require('path');

const { NOTES_ROOT, QUESTIONS_FOLDER } = $input.first().json; // Settings
const dir = path.join(NOTES_ROOT, QUESTIONS_FOLDER || '');
if (!QUESTIONS_FOLDER || !fs.existsSync(dir)) return [];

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
  .filter((bank) => bank.type === 'szz-questions' && /^\d+$/.test(String(bank.qid)) && Array.isArray(bank.questions))
  .flatMap((bank) => bank.questions.filter(Boolean).map((question) => ({ json: { qid: String(Number(bank.qid)), question } })));
