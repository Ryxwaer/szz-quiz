// Saves a finished exam as a Markdown note in EXAM_LOG_FOLDER, in the format of the original
// vault logs: frontmatter (type szz-exam, date, subject, qid, topic, question (the question
// bank note), asked, grade, covered, weak) for Bases/Dataview, then the transcript and the
// committee's verdict.
const fs = require('fs');
const path = require('path');

const { NOTES_ROOT, EXAM_LOG_FOLDER, exam: examJson } = $input.first().json; // Settings + call
if (!String(EXAM_LOG_FOLDER ?? '').trim()) throw new Error('EXAM_LOG_FOLDER is not set (SZZ Notes · Markdown → Settings)');
const exam = JSON.parse(examJson);

const yamlList = (items) => (items.length ? '\n' + items.map((x) => `  - ${JSON.stringify(String(x))}`).join('\n') : ' []');
const frontmatter = [
  '---',
  'type: szz-exam',
  `date: ${exam.date}`,
  `subject: ${exam.subject}`,
  `qid: ${exam.qid}`,
  `topic: "[[Q${String(exam.qid).padStart(2, '0')} - ${exam.topicName}]]"`,
  `question: "[[Q${exam.qid}]]"`,
  `asked: ${JSON.stringify(exam.asked)}`,
  `grade: ${exam.grade}`,
  `covered:${yamlList(exam.covered)}`,
  `weak:${yamlList(exam.weak)}`,
  'tags:',
  '  - szz-exam',
  '---',
].join('\n');
const body = exam.transcript.map((m) => `${m.role === 'examiner' ? '**Examiner:**' : '**Me:**'}\n${m.text}`).join('\n\n');

const file = path.join(NOTES_ROOT, EXAM_LOG_FOLDER, `${exam.date} ${exam.time.replace(':', '-')} ${exam.subject} Q${exam.qid}.md`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${frontmatter}\n\n${body}\n\n## Evaluation\n\n${exam.verdictText}\n`);
return [{ json: { saved: true, file } }];
