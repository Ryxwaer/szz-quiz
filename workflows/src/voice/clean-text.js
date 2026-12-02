// Markdown → plain sentences for speech, capped so the voice note stays short.
const MAX_CHARS = 3000;
const { chatId, text } = $input.first().json;

let speech = String(text || '')
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/^#+\s*/gm, '')
  .replace(/[*_`]/g, '')
  .replace(/^[-•]\s*/gm, '')
  .replace(/\n{2,}/g, '\n')
  .trim();
if (speech.length > MAX_CHARS) speech = speech.slice(0, MAX_CHARS) + ' ... zvyšok si prečítaj v správe.';
return speech ? [{ json: { chatId, speech } }] : [];
