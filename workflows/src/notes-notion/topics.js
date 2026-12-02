// One item per topic page in the topics database: qid, page ID (as "file") and status.
// Pages without a numeric qid property are skipped.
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
  if (p.type === 'multi_select') return value.map((o) => o.name).join(', ');
  if (p.type === 'date') return value.start;
  if (p.type === 'formula') return String(value[value.type] ?? '');
  return String(value);
}

return pages
  .filter((page) => !page.in_trash && /^\d+$/.test(text(page, 'qid')))
  .map((page) => ({ json: { qid: String(Number(text(page, 'qid'))), file: page.id, status: text(page, 'status') } }));
