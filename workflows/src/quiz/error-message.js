// Something failed: tell the chat the failed run was serving (remembered by Route Update),
// with the node and the error.
const failure = $('Config').first().json; // the Error Trigger data, passed through Config

const chatId = $getWorkflowStaticData('global').chatByExecution?.[String(failure.execution?.id)];
if (!chatId) return []; // the run failed before it knew its chat

const node = failure.execution?.error?.node?.name ?? failure.execution?.lastNodeExecuted ?? '?';
const message = String(failure.execution?.error?.message ?? 'neznáma chyba').slice(0, 600);
const text = `⚠️ Niečo sa pokazilo a tvoja správa sa nespracovala. Skús ju poslať znova.\n\nUzol: ${node}\nChyba: ${message}`;
return [{ json: { chatId, text } }];
