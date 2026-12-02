// Builds one Telegram-shaped update from the messages that arrived during the last turn,
// to replay them through this workflow. Texts in a row are joined; a photo goes on its own.
const session = $('Load Pending').first().json;
const queued = JSON.parse(session.pending || '[]');
if (!queued.length) return [];

const chat = { id: Number(session.chatId) };
const photoUpdate = (entry) => ({ message: { chat, photo: [{ file_id: entry.photoFileId }], caption: entry.text } });

let update;
let rest;
if (queued[0].photoFileId) {
  update = photoUpdate(queued[0]);
  rest = queued.slice(1);
} else {
  const end = queued.findIndex((entry) => entry.photoFileId);
  const texts = (end === -1 ? queued : queued.slice(0, end)).map((entry) => entry.text).filter(Boolean);
  update = { message: { chat, text: texts.join('\n') } };
  rest = end === -1 ? [] : queued.slice(end);
}
return [{ json: { chatId: session.chatId, update, pending: JSON.stringify(rest) } }];
