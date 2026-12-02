// The exam log (Markdown with frontmatter, as written for the Markdown backend) as a row in
// the exams database: frontmatter fields go to the properties with the same name (whatever
// their type), the transcript and evaluation become the page content.
const input = $('Called by SZZ Quiz').first().json;
const dataSource = $input.first().json;

// Frontmatter with "key: value" lines and "  - item" lists.
const block = input.content.match(/^---\n([\s\S]*?)\n---\n?/);
const fields = {};
let list = null;
for (const line of (block?.[1] ?? '').split('\n')) {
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
function unquote(value) {
  const v = value.trim();
  if (v === '[]') return [];
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  return v;
}
fields.topic = String(fields.topic ?? '').replace(/^\[\[|\]\]$/g, '');

const richText = (s) => [{ type: 'text', text: { content: String(s).slice(0, 2000) } }];
const option = (s) => ({ name: String(s).replace(/,/g, ';').slice(0, 100) });
const properties = {};
for (const [name, schema] of Object.entries(dataSource.properties ?? {})) {
  if (schema.type === 'title') {
    properties[name] = { title: richText(input.logName) };
    continue;
  }
  const key = Object.keys(fields).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) continue;
  const value = fields[key];
  const values = Array.isArray(value) ? value : [value];
  const joined = values.join('\n');
  if (schema.type === 'rich_text') properties[name] = { rich_text: richText(joined) };
  else if (schema.type === 'number' && joined !== '') properties[name] = { number: Number(joined) };
  else if (schema.type === 'select' && joined !== '') properties[name] = { select: option(values[0]) };
  else if (schema.type === 'multi_select') properties[name] = { multi_select: values.filter(Boolean).map(option) };
  else if (schema.type === 'date' && joined !== '') properties[name] = { date: { start: String(values[0]) } };
}

const body = input.content.slice(block ? block[0].length : 0).trim();
return [
  {
    json: {
      parent: { type: 'data_source_id', data_source_id: dataSource.id },
      properties,
      markdown: body,
      markdown_version: 'v2',
    },
  },
];
