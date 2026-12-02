// Which Notion database this operation reads: the link from Config (TOPICS,
// COMMITTEE_RECORDS or EXAM_LOGS). A link, a database ID or a "Copy link to view" URL works.
const input = $('Called by SZZ Quiz').first().json;
const link = { index: input.topics, committee: input.committee, history: input.examLogs, write_log: input.examLogs }[input.operation];
if (!link) return []; // not configured: nothing to read or write

const id = String(link).replace(/-/g, '').match(/[0-9a-f]{32}(?![0-9a-f])/i)?.[0];
if (!id) throw new Error(`Not a Notion database link: ${link}`);
return [{ json: { operation: input.operation, databaseId: id } }];
