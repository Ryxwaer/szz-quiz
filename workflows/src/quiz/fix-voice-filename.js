// Groq needs a file name with an audio extension; Telegram voice notes are OGG/Opus.
const item = $input.first();
item.binary.data.fileName = 'voice.ogg';
item.binary.data.mimeType = 'audio/ogg';
return [item];
