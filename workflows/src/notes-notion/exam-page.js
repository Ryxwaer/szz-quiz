// A finished exam as a row in the exams database. Fields go to the properties with the same
// name, whatever their type (text, number, select, multi-select, date); properties the
// database doesn't have are skipped. The page holds the transcript and the verdict.
const input = $('Settings').first().json;
const dataSource = $input.first().json;
const exam = JSON.parse(input.exam);

const fields = {
  date: exam.date,
  qid: exam.qid,
  subject: exam.subject,
  topic: `Q${String(exam.qid).padStart(2, '0')} - ${exam.topicName}`,
  asked: exam.asked,
  grade: exam.grade,
  covered: exam.covered,
  weak: exam.weak,
};

const richText = (s) => [{ type: 'text', text: { content: String(s).slice(0, 2000) } }];
const option = (s) => ({ name: String(s).replace(/,/g, ';').slice(0, 100) });
const properties = {};
for (const [name, schema] of Object.entries(dataSource.properties ?? {})) {
  if (schema.type === 'title') {
    properties[name] = { title: richText(`${exam.date} ${exam.time.replace(':', '-')} ${exam.subject} Q${exam.qid}`) };
    continue;
  }
  const key = Object.keys(fields).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) continue;
  const values = Array.isArray(fields[key]) ? fields[key] : [fields[key]];
  const joined = values.join('\n');
  if (schema.type === 'rich_text') properties[name] = { rich_text: richText(joined) };
  else if (schema.type === 'number' && joined !== '') properties[name] = { number: Number(joined) };
  else if (schema.type === 'select' && joined !== '') properties[name] = { select: option(values[0]) };
  else if (schema.type === 'multi_select') properties[name] = { multi_select: values.filter(Boolean).map(option) };
  else if (schema.type === 'date' && joined !== '') properties[name] = { date: { start: String(values[0]) } };
}

const transcript = exam.transcript.map((m) => `${m.role === 'examiner' ? '**Examiner:**' : '**Me:**'}\n${m.text}`).join('\n\n');
return [
  {
    json: {
      parent: { type: 'data_source_id', data_source_id: dataSource.id },
      properties,
      markdown: `${transcript}\n\n## Evaluation\n\n${exam.verdictText}`,
      markdown_version: 'v2',
    },
  },
];
