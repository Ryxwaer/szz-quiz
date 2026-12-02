// The finished exam as one record. It goes to the szz_exams table and to your notes
// (SZZ Notes), which store it in their own format.
const config = $('Config').first().json;
const exam = $('Parse Examiner Reply').first().json;
const verdict = $('Format Verdict').first().json;

const now = new Date();
const transcript = JSON.parse(exam.transcript);

return [
  {
    json: {
      date: now.toLocaleDateString('sv-SE', { timeZone: config.TIMEZONE }), // 2026-12-02
      time: now.toLocaleTimeString('sk-SK', { timeZone: config.TIMEZONE, hour: '2-digit', minute: '2-digit' }), // 19:54
      qid: exam.qid,
      subject: exam.subject,
      topicName: exam.topicName,
      asked: transcript.find((m) => m.role === 'examiner')?.text.split('\n').find((l) => l.trim()) ?? '',
      grade: verdict.grade,
      covered: JSON.parse(verdict.covered),
      weak: JSON.parse(verdict.weak),
      transcript, // [{ role: 'examiner' | 'student', text }]
      verdictText: verdict.verdictText,
    },
  },
];
