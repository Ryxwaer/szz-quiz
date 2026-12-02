// Something failed: tell the student (the first chat in ALLOWED_CHAT_IDS), with details.
const config = $('Config').first().json;
const failure = $('Config').first().json; // the Error Trigger data, passed through Config

const chatId = String(config.ALLOWED_CHAT_IDS || '').split(/[\s,]+/).filter(Boolean)[0];
if (!chatId) return [];

const node = failure.execution?.error?.node?.name ?? failure.execution?.lastNodeExecuted ?? '?';
const message = String(failure.execution?.error?.message ?? 'neznáma chyba').slice(0, 600);
const text = `⚠️ Niečo sa pokazilo a tvoja správa sa nespracovala. Skús ju poslať znova.\n\nUzol: ${node}\nChyba: ${message}`;
return [{ json: { chatId, text } }];
