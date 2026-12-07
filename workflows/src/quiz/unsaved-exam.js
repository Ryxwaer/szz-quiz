// "Skúsiť uložiť znova": the exam that failed to save, if this chat's memory still has it
// (Keep Exam). Without it the chat gets a notice instead.
const { chatId, examId } = $('Input').first().json;
const kept = $getWorkflowStaticData('global').unsavedExams?.[chatId];

if (!kept || kept.examId !== examId) {
  return [{ json: { chatId, notice: 'This exam can no longer be saved again: it is already in your notes, or a newer exam replaced it.' } }];
}
return [{ json: { chatId, examId, exam: JSON.stringify(kept.exam), retry: true } }];
