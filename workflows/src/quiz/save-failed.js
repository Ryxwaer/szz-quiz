// Saving to your notes failed: the error, and a button to try again (Unsaved Exam). The exam
// stays in this workflow's memory until it is saved or the next exam replaces it.
const saving = ($('Keep Exam').isExecuted ? $('Keep Exam') : $('Unsaved Exam')).first().json;
const error = $input.first().json.error;
const message = String(typeof error === 'string' ? error : (error?.message ?? JSON.stringify(error) ?? 'unknown error')).slice(0, 600);

const html = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Sent as HTML: Telegram's default Markdown would reject errors with an odd `_` or `*`.
const text = `⚠️ The exam was not saved to your notes.\n\nError: ${html(message)}\n\nFix the problem and press the button. It works until your next exam is graded.`;
return [{ json: { chatId: saving.chatId, examId: saving.examId, text } }];
