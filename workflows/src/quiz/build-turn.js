// Continues the running exam: the student's message becomes the next prompt of the same
// Claude conversation. The text-only transcript is kept for the committee and the exam log.
// After the verdict, the same conversation goes on as an ungraded discussion.
const request = $('Input').first().json;
const session = $('Load Session').first().json;

const transcript = JSON.parse(session.transcript || '[]');
let phase = session.phase;
let prompt;

if (request.photoPath) {
  prompt = `[FOTOGRAFIA OD ŠTUDENTA: ${request.photoPath}]\n${request.text || '(bez popisu)'}`;
  transcript.push({ role: 'student', text: `(fotografia) ${request.text || ''}`.trim() });
} else {
  prompt = request.text || '(prázdna správa)';
  transcript.push({ role: 'student', text: prompt });
}

// A message after the verdict continues as a free discussion: no more grading.
if (phase === 'post') {
  phase = 'chat';
  prompt = `(Skúška skončila a komisia ju ohodnotila. Pokračujeme voľnou diskusiou - už nehodnoť a nedávaj VERDICT, odpovedaj na otázky študenta a vysvetľuj.)\n\n${prompt}`;
}

return [
  {
    json: {
      chatId: session.chatId,
      phase,
      qid: session.qid,
      subject: session.subject,
      topicName: session.topicName,
      sessionMode: 'resume',
      sessionId: session.sessionId,
      systemPrompt: '',
      prompt,
      transcript: JSON.stringify(transcript),
      wasVoice: Boolean(request.wasVoice),
    },
  },
];
