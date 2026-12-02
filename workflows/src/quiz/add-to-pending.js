// The examiner is still answering the previous message. Keep this one for later: it is
// replayed as soon as the current turn ends (messages sent in a row are joined into one).
const request = $('Input').first().json;
const session = $('Load Session').first().json;

const pending = JSON.parse(session.pending || '[]');
pending.push({ text: request.text || '', photoFileId: request.photoFileId || null });
return [{ json: { chatId: session.chatId, pending: JSON.stringify(pending) } }];
