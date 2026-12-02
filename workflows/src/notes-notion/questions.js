// One item per row of the questions database: qid and the question (the row's title).
const pages = $input.all().flatMap((item) => item.json.results ?? []);

const prop = (page, type) => Object.values(page.properties).find((p) => p.type === type);
function number(page, name) {
  const key = Object.keys(page.properties).find((k) => k.toLowerCase() === name.toLowerCase());
  const p = key && page.properties[key];
  if (!p) return NaN;
  if (p.type === 'number') return p.number;
  if (['rich_text', 'title'].includes(p.type)) return Number(p[p.type].map((t) => t.plain_text).join(''));
  if (p.type === 'select') return Number(p.select?.name);
  return NaN;
}

return pages
  .filter((page) => !page.in_trash && Number.isInteger(number(page, 'qid')))
  .map((page) => ({ qid: String(number(page, 'qid')), question: (prop(page, 'title')?.title ?? []).map((t) => t.plain_text).join('').trim() }))
  .filter((q) => q.question)
  .map((q) => ({ json: q }));
