// Lists your topic notes: every Markdown file under the topics folder whose frontmatter
// has a qid (and no type - exam logs and question banks have one). Returns qid, file, status.
const fs = require('fs');
const path = require('path');

const { notesRoot, topicsFolder } = $input.first().json;
const start = path.join(notesRoot, topicsFolder || '');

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

const topics = [];
for (const file of markdownFiles(start)) {
  const fields = frontmatter(fs.readFileSync(file, 'utf8'));
  if (!fields.qid || fields.type || !/^\d+$/.test(fields.qid)) continue;
  topics.push({
    json: { qid: String(Number(fields.qid)), file: path.relative(notesRoot, file), status: fields.status || '' },
  });
}
return topics;
