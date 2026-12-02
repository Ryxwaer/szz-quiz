// One item per committee record (the komise-all.csv imported into Notion as a database):
// examiner, topic number (qid) and year.
const pages = $input.all().flatMap((item) => item.json.results ?? []);

// A property value as plain text, whatever its type (number, select, text, formula...).
function text(page, ...names) {
  const key = Object.keys(page.properties).find((k) => names.some((n) => k.toLowerCase() === n.toLowerCase()));
  const p = key && page.properties[key];
  if (!p) return '';
  const value = p[p.type];
  if (value == null) return '';
  if (['title', 'rich_text'].includes(p.type)) return value.map((t) => t.plain_text).join('');
  if (['select', 'status'].includes(p.type)) return value.name;
  if (p.type === 'multi_select') return value.map((o) => o.name).join(', ');
  if (p.type === 'date') return value.start;
  if (p.type === 'formula') return String(value[value.type] ?? '');
  return String(value);
}

return pages
  .map((page) => ({
    examiner: text(page, 'Komisař', 'Komisar', 'examiner'),
    qid: Number(text(page, 'Číslo okruhu', 'qid')),
    year: Number(text(page, 'Rok', 'year')) || 0,
  }))
  .filter((r) => r.qid > 0)
  .map((r) => ({ json: { ...r, qid: String(r.qid) } }));
