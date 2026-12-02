// Reads one topic note for the examiner: the body without frontmatter, without the leading
// official-wording quote and without a trailing "# Questions" section, plus the absolute
// paths of the images it embeds (Claude reads them itself).
const fs = require('fs');
const path = require('path');

const { notesRoot, file } = $input.first().json;
if (!file) return [{ json: { markdown: '', imagePaths: [] } }];

const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;
let text = fs.readFileSync(path.join(notesRoot, file), 'utf8');

text = text.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
const lines = text.split('\n');
let quoteEnd = 0;
while (quoteEnd < lines.length && lines[quoteEnd].trimStart().startsWith('>')) quoteEnd++;
text = lines.slice(quoteEnd).join('\n').trim();
const questions = text.search(/^# Questions\b/m);
if (questions !== -1) text = text.slice(0, questions).trim();

// Obsidian finds "![[name.png]]" anywhere in the vault, so index files by name once.
function filesByName(dir, index = new Map()) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesByName(full, index);
    else if (IMAGE.test(entry.name) && !index.has(entry.name)) index.set(entry.name, full);
  }
  return index;
}

const noteDir = path.dirname(path.join(notesRoot, file));
const wikiEmbeds = [...text.matchAll(/!\[\[([^\]|#]+)/g)].map((m) => m[1].trim());
const markdownEmbeds = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)]
  .map((m) => decodeURIComponent(m[1]))
  .filter((target) => !/^https?:/i.test(target));

let byName = null;
const imagePaths = new Set();
for (const name of wikiEmbeds.filter((n) => IMAGE.test(n))) {
  byName ??= filesByName(notesRoot);
  const found = byName.get(path.basename(name));
  if (found) imagePaths.add(found);
}
for (const target of markdownEmbeds.filter((t) => IMAGE.test(t))) {
  const full = path.resolve(noteDir, target);
  if (fs.existsSync(full)) imagePaths.add(full);
}

return [{ json: { markdown: text, imagePaths: [...imagePaths] } }];
