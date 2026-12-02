// Splits the examiner's answer at the VERDICT marker: what comes before is the reply the
// student saw, what comes after is the model answer ("Správne znenie") for the committee.
const turn = $('Examiner Turn').first().json;
const answer = $('Examiner').first().json;

let reply = answer.text.trim();
let modelAnswer = '';
const marker = reply.match(/\n?\s*\**VERDICT[\s\S]*$/);
if (marker) {
  modelAnswer = reply.slice(marker.index).replace(/^\s*\**VERDICT\**:?\s*/, '').trim();
  reply = reply.slice(0, marker.index).trim();
}

const transcript = JSON.parse(turn.transcript);
transcript.push({ role: 'examiner', text: reply || '(bez odpovede)' });

const finished = Boolean(marker) && turn.phase === 'exam';
return [
  {
    json: {
      ...turn,
      sessionId: answer.sessionId,
      phase: finished ? 'grading' : turn.phase,
      reply,
      modelAnswer,
      finished,
      transcript: JSON.stringify(transcript),
    },
  },
];
