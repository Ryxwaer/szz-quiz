// Your notes have the exam: forget the kept copy (Keep Exam).
const saving = ($('Keep Exam').isExecuted ? $('Keep Exam') : $('Unsaved Exam')).first().json;

const memory = $getWorkflowStaticData('global');
if (memory.unsavedExams?.[saving.chatId]?.examId === saving.examId) {
  const { [saving.chatId]: _saved, ...rest } = memory.unsavedExams;
  memory.unsavedExams = rest;
}
return [{ json: { chatId: saving.chatId, retry: saving.retry } }];
