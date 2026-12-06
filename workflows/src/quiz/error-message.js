// Something failed: tell the chat the failed run was serving (remembered by Route Update),
// with the node and the error.
const failure = $('Config').first().json; // the Error Trigger data, passed through Config

const chatId = $getWorkflowStaticData('global').chatByExecution?.[String(failure.execution?.id)];
if (!chatId) return []; // the run failed before it knew its chat

const node = failure.execution?.error?.node?.name ?? failure.execution?.lastNodeExecuted ?? '?';
const message = String(failure.execution?.error?.message ?? 'unknown error').slice(0, 600);
const text = `⚠️ Something went wrong and your message was not processed. Try sending it again.\n\nNode: ${node}\nError: ${message}`;
return [{ json: { chatId, text } }];
