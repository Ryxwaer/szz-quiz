// The exam as a Markdown note, in the same format as the original vault logs
// (frontmatter: type szz-exam, date, subject, qid, asked, grade, covered, weak).
const config = $('Config').first().json;
const exam = $('Parse Examiner Reply').first().json;
const verdict = $('Format Verdict').first().json;

const now = new Date();
const date = now.toLocaleDateString('sv-SE', { timeZone: config.TIMEZONE });
const time = now
  .toLocaleTimeString('sk-SK', { timeZone: config.TIMEZONE, hour: '2-digit', minute: '2-digit' })
  .replace(':', '-');

const transcript = JSON.parse(exam.transcript);
const asked = transcript.find((m) => m.role === 'examiner')?.text.split('\n').find((l) => l.trim()) ?? '';
const yamlList = (items) => (items.length ? '\n' + items.map((x) => `  - ${JSON.stringify(String(x))}`).join('\n') : ' []');

const frontmatter = [
  '---',
  'type: szz-exam',
  `date: ${date}`,
  `subject: ${exam.subject}`,
  `qid: ${exam.qid}`,
  `topic: "[[Q${exam.qid.padStart(2, '0')} - ${exam.topicName}]]"`,
  `asked: ${JSON.stringify(asked)}`,
  `grade: ${verdict.grade}`,
  `covered:${yamlList(JSON.parse(verdict.covered))}`,
  `weak:${yamlList(JSON.parse(verdict.weak))}`,
  'tags:',
  '  - szz-exam',
  '---',
].join('\n');

const body = transcript.map((m) => `${m.role === 'examiner' ? '**Examiner:**' : '**Me:**'}\n${m.text}`).join('\n\n');
const content = `${frontmatter}\n\n${body}\n\n## Evaluation\n\n${verdict.verdictText}\n`;

return [
  {
    json: {
      date,
      asked,
      logPath: `${config.EXAM_LOG_FOLDER}/${date} ${time} ${exam.subject} Q${exam.qid}.md`,
      content,
    },
  },
];
