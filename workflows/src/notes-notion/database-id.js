// Which Notion database this operation uses (Settings): a database link, its ID, or a
// "Copy link to view" URL all work. Topics or questions not set → nothing to read. Exams not
// set → nowhere to keep them: history answers with `setupHint` (SZZ Quiz refuses to start),
// save_exam fails.
const input = $('Settings').first().json;
const link = { index: input.TOPICS_DATABASE, history: input.EXAMS_DATABASE, save_exam: input.EXAMS_DATABASE, questions: input.QUESTIONS_DATABASE }[input.operation];
if (!String(link ?? '').trim()) {
  if (input.operation === 'history') return [{ json: { setupHint: 'set `EXAMS_DATABASE` in SZZ Notes · Notion → Settings' } }];
  if (input.operation === 'save_exam') throw new Error('EXAMS_DATABASE is not set (SZZ Notes · Notion → Settings)');
  return [];
}

const id = String(link).replace(/-/g, '').match(/[0-9a-f]{32}(?![0-9a-f])/i)?.[0];
if (!id) throw new Error(`Not a Notion database link: ${link}`);
return [{ json: { operation: input.operation, databaseId: id } }];
