// Which Notion database this operation uses (Settings): a database link, its ID, or a
// "Copy link to view" URL all work. Not set → nothing to read or save.
const input = $('Settings').first().json;
const link = { index: input.TOPICS_DATABASE, committee: input.COMMITTEE_DATABASE, history: input.EXAMS_DATABASE, save_exam: input.EXAMS_DATABASE, questions: input.QUESTIONS_DATABASE }[input.operation];
if (!link) return input.operation === 'save_exam' ? [{ json: { saved: false } }] : [];

const id = String(link).replace(/-/g, '').match(/[0-9a-f]{32}(?![0-9a-f])/i)?.[0];
if (!id) throw new Error(`Not a Notion database link: ${link}`);
return [{ json: { operation: input.operation, databaseId: id } }];
