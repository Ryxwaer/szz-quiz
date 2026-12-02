// The committee message: the examiner's model answer, the committee's evaluation and the grade.
const exam = $('Parse Examiner Reply').first().json;
const verdict = $('Committee').first().json.structured;
const TELEGRAM_LIMIT = 4000;

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Just the Markdown the models use here: **bold**, `code` and ``` blocks.
const toHtml = (markdown) =>
  escapeHtml(markdown)
    .replace(/```\w*\n?([\s\S]*?)```/g, '<pre>$1</pre>')
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');

const evaluationPart = `\n\n<b>Hodnotenie</b>\n${escapeHtml(verdict.evaluation)}\n\n<b>Známka: ${verdict.grade}</b>`;
let modelAnswerPart = exam.modelAnswer ? toHtml(exam.modelAnswer) : '';
if (modelAnswerPart.length + evaluationPart.length > TELEGRAM_LIMIT) {
  modelAnswerPart = toHtml(exam.modelAnswer.slice(0, TELEGRAM_LIMIT - evaluationPart.length - 300)) + '…';
}

// Plain text for the exam log and for reading the verdict aloud
const verdictText = `${exam.modelAnswer}\n\n**Hodnotenie**\n${verdict.evaluation}\n\n**Známka: ${verdict.grade}**`.trim();

return [
  {
    json: {
      chatId: exam.chatId,
      html: (modelAnswerPart + evaluationPart).trim(),
      verdictText,
      grade: verdict.grade,
      covered: JSON.stringify(verdict.covered),
      weak: JSON.stringify(verdict.weak),
    },
  },
];
