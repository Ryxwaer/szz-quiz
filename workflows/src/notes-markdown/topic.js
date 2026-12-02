// Reads one topic note for the examiner: the body without frontmatter, without the leading
// official-wording quote and without a trailing "# Questions" section. The images it embeds
// are copied into imageDir (the folder SZZ Quiz lets Claude read) and listed in imagePaths.
const fs = require('fs');
const path = require('path');

const { NOTES_ROOT: notesRoot, ref: file, imageDir } = $input.first().json; // Settings + call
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
const wikiEmbeds = [...text.matchAll(/!\[\[([^\]|#]+)(#[^\]|]*)?/g)].map((m) => ({ name: m[1].trim(), fragment: m[2] ?? '' }));
const markdownEmbeds = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)]
  .map((m) => decodeURIComponent(m[1]))
  .filter((target) => !/^https?:/i.test(target));

let byName = null;
const imagePaths = new Set();
for (const { name, fragment } of wikiEmbeds) {
  // Excalidraw drawings: their exported PNG (tools/excalidraw-to-png.mjs or the plugin's
  // auto-export), for "#^group=<id>" embeds the PNG of that group
  const drawing = path.basename(name).replace(/\.md$/, '');
  const group = fragment.match(/\^group=([\w-]+)/)?.[1];
  const candidates = IMAGE.test(name) ? [path.basename(name)] : /\.excalidraw$/.test(drawing) ? [group && `${drawing}.${group}.png`, `${drawing}.png`].filter(Boolean) : [];
  if (!candidates.length) continue;
  byName ??= filesByName(notesRoot);
  const found = candidates.map((n) => byName.get(n)).find(Boolean);
  if (found) imagePaths.add(found);
}
for (const target of markdownEmbeds.filter((t) => IMAGE.test(t))) {
  const full = path.resolve(noteDir, target);
  if (fs.existsSync(full)) imagePaths.add(full);
}

// Copies for Claude; the note keeps pointing at the originals
fs.rmSync(imageDir, { recursive: true, force: true });
fs.mkdirSync(imageDir, { recursive: true });
const copies = [...imagePaths].map((original, i) => {
  const copy = path.join(imageDir, `${i + 1}-${path.basename(original)}`);
  fs.copyFileSync(original, copy);
  return copy;
});

return [{ json: { markdown: text, imagePaths: copies } }];
