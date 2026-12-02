// One item per past exam in the exams database (rows written by SZZ Quiz, or your own):
// date, qid, grade, asked, covered, weak.
const pages = $input.all().flatMap((item) => item.json.results ?? []);

// A property value as plain text, whatever its type (number, select, text, formula...).
function text(page, name) {
  const key = Object.keys(page.properties).find((k) => k.toLowerCase() === name.toLowerCase());
  const p = key && page.properties[key];
  if (!p) return '';
  const value = p[p.type];
  if (value == null) return '';
  if (['title', 'rich_text'].includes(p.type)) return value.map((t) => t.plain_text).join('');
  if (['select', 'status'].includes(p.type)) return value.name;
  if (p.type === 'multi_select') return value.map((o) => o.name).join('\n');
  if (p.type === 'date') return value.start;
  if (p.type === 'formula') return String(value[value.type] ?? '');
  return String(value);
}
const list = (page, name) => text(page, name).split('\n').map((s) => s.trim()).filter(Boolean);

return pages
  .filter((page) => !page.in_trash && /^\d+$/.test(text(page, 'qid')))
  .map((page) => ({
    json: {
      date: text(page, 'date'),
      qid: String(Number(text(page, 'qid'))),
      grade: text(page, 'grade'),
      asked: text(page, 'asked'),
      covered: JSON.stringify(list(page, 'covered')),
      weak: JSON.stringify(list(page, 'weak')),
    },
  }));
