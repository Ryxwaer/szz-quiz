// Turns one Telegram update into a request: what the student wants and from which chat.
// Also decides whether this chat may use the bot (Config → ALLOWED_CHAT_IDS).
const config = $('Config').first().json;
const update = $('Config').first().json; // Config passes the trigger data through

const request = {
  action: 'ignore', // start | dist | answer | tts_verdict | retry_save | ignore
  chatId: null,
  text: '',
  voiceFileId: null,
  photoFileId: null,
  callbackId: null,
  qid: null, // "/quiz 22" asks for a specific topic
  subject: null, // "/quiz TIN" or any other text filters topics
  examId: null, // "Skúsiť uložiť znova": which exam to save again
  allowed: false,
  allowlistEmpty: false,
};

if (update.callback_query) {
  const query = update.callback_query;
  request.chatId = String(query.message?.chat?.id ?? query.from.id);
  request.callbackId = query.id;
  const [button, argument] = String(query.data ?? '').split(':');
  const buttonActions = { new_question: 'start', tts_verdict: 'tts_verdict', retry_save: 'retry_save' };
  request.action = buttonActions[button] ?? 'ignore';
  if (button === 'retry_save') request.examId = argument ?? null;
} else if (update.message) {
  const message = update.message;
  request.chatId = String(message.chat.id);
  const voice = message.voice || message.audio || message.video_note;
  if (voice) {
    request.action = 'answer';
    request.voiceFileId = voice.file_id;
  } else if (message.photo?.length) {
    request.action = 'answer';
    request.photoFileId = message.photo[message.photo.length - 1].file_id; // largest size
    request.text = (message.caption || '').trim();
  } else if (message.text) {
    const text = message.text.trim();
    const quiz = text.match(/^\/(quiz|start)(?:@\w+)?\b\s*(.*)$/i);
    if (/^\/dist\b/i.test(text)) {
      request.action = 'dist';
    } else if (quiz) {
      request.action = 'start';
      const argument = quiz[2].trim();
      if (/^\d+$/.test(argument)) request.qid = String(Number(argument));
      else if (argument) request.subject = argument;
    } else {
      request.action = 'answer';
      request.text = text;
    }
  }
}

const allowed = String(config.ALLOWED_CHAT_IDS || '')
  .split(/[\s,]+/)
  .filter(Boolean);
request.allowlistEmpty = allowed.length === 0;
request.allowed = allowed.includes(request.chatId) && request.action !== 'ignore';

// Remember which chat this run serves, so an error in it is reported there (Error Message).
// Workflow static data is saved even when the run fails.
if (request.chatId) {
  const memory = $getWorkflowStaticData('global');
  const recent = Object.entries(memory.chatByExecution ?? {}).slice(-49);
  memory.chatByExecution = Object.fromEntries([...recent, [String($execution.id), request.chatId]]);
}

return [{ json: request }];
