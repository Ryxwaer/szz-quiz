const text = ($('Transcribe (Groq)').first().json.text || '').trim();
return [{ json: { text } }];
