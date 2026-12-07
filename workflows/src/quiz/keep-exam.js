// Keeps the finished exam in this workflow's memory until your notes have it, so a failed save
// can be retried with the "Skúsiť uložiť znova" button. One exam per chat: the next finished
// exam replaces it. Exam Saved forgets it once it is in your notes.
const exam = $input.first().json;
const chatId = $('Format Verdict').first().json.chatId;
const examId = String($execution.id);

const memory = $getWorkflowStaticData('global');
memory.unsavedExams = { ...(memory.unsavedExams ?? {}), [chatId]: { examId, exam } };
return [{ json: { chatId, examId, exam: JSON.stringify(exam), retry: false } }];
