// The topic page as Markdown for the examiner, the same way the Markdown backend reads a note:
// without the leading official-wording quote and without a "# Questions" section.
// Images on the page are downloaded next (Notion's links expire), so Claude can read them.
const input = $('Called by SZZ Quiz').first().json;
const page = $input.first().json;

let text = (page.markdown ?? '').trim();
const lines = text.split('\n');
let quoteEnd = 0;
while (quoteEnd < lines.length && /^\s*(>|<quote\b|<\/quote>)/.test(lines[quoteEnd])) quoteEnd++;
text = lines.slice(quoteEnd).join('\n').trim();
const questions = text.search(/^# Questions\b/m);
if (questions !== -1) text = text.slice(0, questions).trim();

// ![caption](url) and <image source="url">caption</image>
const urls = [
  ...[...text.matchAll(/!\[[^\]]*\]\((\S+?)\)/g)].map((m) => m[1]),
  ...[...text.matchAll(/<image\b[^>]*\bsource="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')),
].filter((url) => /^https?:/i.test(url));

const folder = `${input.tempDir}/notion/${String(input.file).replace(/-/g, '')}`;
const images = [...new Set(urls)].map((url, i) => {
  const ext = (url.split(/[?#]/)[0].match(/\.(png|jpe?g|gif|webp|svg)$/i)?.[1] ?? 'png').toLowerCase();
  return { url, path: `${folder}/${i + 1}.${ext}` };
});

return [{ json: { markdown: text, images, imagePaths: [] } }];
