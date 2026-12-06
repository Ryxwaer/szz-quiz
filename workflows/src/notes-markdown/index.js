// Lists your topic notes: every Markdown file in TOPICS_FOLDER whose frontmatter has a qid
// (and no type - exam logs and question banks have one). Returns qid, ref (the note's path),
// status and weight (the frontmatter field named in WEIGHT_FIELD, as written; empty if absent).
const fs = require('fs');
const path = require('path');

const { NOTES_ROOT, TOPICS_FOLDER, WEIGHT_FIELD } = $input.first().json; // Settings
const start = path.join(NOTES_ROOT, TOPICS_FOLDER || '');

function markdownFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith('.') ? [] : markdownFiles(full);
    return entry.name.endsWith('.md') ? [full] : [];
  });
}

// Only the flat "key: value" lines are needed here.
function frontmatter(text) {
  const block = text.match(/^---\n([\s\S]*?)\n---/);
  if (!block) return {};
  const fields = {};
  for (const line of block[1].split('\n')) {
    const pair = line.match(/^([A-Za-z0-9_]+):\s*"?([^"]*)"?\s*$/);
    if (pair) fields[pair[1]] = pair[2];
  }
  return fields;
}

const found = [];
for (const file of markdownFiles(start)) {
  const fields = frontmatter(fs.readFileSync(file, 'utf8'));
  if (!fields.qid || fields.type || !/^\d+$/.test(fields.qid)) continue;
  found.push({
    json: {
      qid: String(Number(fields.qid)),
      ref: path.relative(NOTES_ROOT, file),
      status: fields.status || '',
      weight: WEIGHT_FIELD ? fields[WEIGHT_FIELD] ?? '' : '',
    },
  });
}
return found;
