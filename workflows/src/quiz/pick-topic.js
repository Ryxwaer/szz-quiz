// Picks the next exam topic, or (for /dist) simulates how often each topic would be picked.
//
// Weight of a topic = how often committees asked it × how well you did × how recently.
// - Topics you were never examined on go first.
// - Frequency comes from the committee records in your notes (komise-all.csv). With
//   COMMITTEE_MEMBERS set, only those examiners count.
// - Grade factor averages your last GRADE_WINDOW grades (missing ones count as C),
//   so weak topics come back more often.
// - Recency drops a topic to 0 on the day you were examined and ramps back over RECENCY_DAYS.
const fs = require('fs');

const config = $('Config').first().json;
const request = $('Input').first().json;

const GRADE_FACTORS = { A: 0.3, B: 0.5, C: 1.0, D: 1.5, E: 1.5, F: 1.5 };
const FALLBACK_GRADE = 'C';
const NEVER_ASKED_BONUS = 0.3; // keeps never-asked topics in the pool
const GRADE_WINDOW = Number(config.GRADE_WINDOW);
const RECENCY_DAYS = Number(config.RECENCY_DAYS);
const FREQUENCY_INFLUENCE = Number(config.FREQUENCY_INFLUENCE); // 0 = ignore, 1 = linear
const SIMULATION_DRAWS = 100000;

const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const surname = (name) => fold(name).split(/\s+/).pop();

function loadTopics() {
  const catalog = JSON.parse(fs.readFileSync(config.CATALOG_FILE, 'utf8'));
  const notes = new Map($('Notes: Index').all().map((item) => [item.json.qid, item.json]));
  return catalog.topics.map((topic) => ({
    ...topic,
    note: notes.get(topic.qid) ?? null, // { ref, status } of your note for this topic
  }));
}

function countAskedPerTopic() {
  const members = String(config.COMMITTEE_MEMBERS || '')
    .split(',')
    .map(surname)
    .filter(Boolean);
  const counts = new Map();
  for (const { json: record } of $('Notes: Committee Records').all()) {
    if (!record.qid || Number(record.year) < Number(config.COMMITTEE_SINCE_YEAR)) continue;
    if (members.length && !members.includes(surname(record.examiner))) continue;
    counts.set(record.qid, (counts.get(record.qid) ?? 0) + 1);
  }
  return counts;
}

// Past exams: from your notes (SZZ Notes → history) if they keep exams, otherwise the szz_exams table.
function loadHistory() {
  const history = new Map();
  const fromNotes = $('Notes: Exam History').all().map((item) => item.json).filter((exam) => exam.qid);
  const fromTable = $('Load Exam History').all().map((item) => item.json);
  const exams = (fromNotes.length ? fromNotes : fromTable)
    .filter((exam) => exam.qid)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const exam of exams) {
    if (!history.has(exam.qid)) history.set(exam.qid, []);
    history.get(exam.qid).push(exam);
  }
  return history;
}

function gradeFactor(exams) {
  const factors = exams.slice(-GRADE_WINDOW).map((exam) => {
    const letter = [...String(exam.grade).toUpperCase()].find((ch) => ch in GRADE_FACTORS) ?? FALLBACK_GRADE;
    return GRADE_FACTORS[letter];
  });
  while (factors.length < GRADE_WINDOW) factors.push(GRADE_FACTORS[FALLBACK_GRADE]);
  return factors.reduce((sum, f) => sum + f, 0) / GRADE_WINDOW;
}

function recencyFactor(exams) {
  const last = new Date(exams[exams.length - 1].date);
  if (Number.isNaN(last.getTime())) return 1;
  const days = (Date.now() - last.getTime()) / 86400000;
  return Math.min(1, days / RECENCY_DAYS);
}

function weightOf(topic, askedCount, exams) {
  const frequency = askedCount === null ? 1 : (askedCount + NEVER_ASKED_BONUS) ** FREQUENCY_INFLUENCE;
  if (!exams.length) return frequency;
  return frequency * gradeFactor(exams) * recencyFactor(exams);
}

function buildPool(topics, asked, history) {
  let pool = topics;
  if (config.ONLY_READY_TOPICS) {
    const ready = pool.filter((t) => t.note?.status === 'ready');
    if (ready.length) pool = ready; // no statuses in the notes at all → every topic counts
  }
  if (request.subject) {
    const needle = fold(request.subject);
    pool = pool.filter((t) => fold(t.subject).includes(needle) || fold(t.name).includes(needle));
    if (!pool.length) throw new Error(`Žiadny okruh nezodpovedá "${request.subject}"`);
  }
  const examsOf = (t) => history.get(t.qid) ?? [];
  const unseen = pool.filter((t) => !examsOf(t).length);
  if (unseen.length) pool = unseen;
  const hasCommitteeData = asked.size > 0;
  const weights = pool.map((t) => weightOf(t, hasCommitteeData ? asked.get(t.qid) ?? 0 : null, examsOf(t)));
  return { pool, weights, unseenOnly: unseen.length > 0 };
}

function weightedChoice(pool, weights) {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let roll = Math.random() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

// ---- main ----
const topics = loadTopics();
const asked = countAskedPerTopic();
const history = loadHistory();

if (request.action === 'dist') {
  // Monte Carlo over the same pool, weights and sampler as a real pick
  const { pool, weights, unseenOnly } = buildPool(topics, asked, history);
  const counts = new Map(pool.map((t) => [t.qid, 0]));
  for (let i = 0; i < SIMULATION_DRAWS; i++) {
    const t = weightedChoice(pool, weights);
    counts.set(t.qid, counts.get(t.qid) + 1);
  }
  const rows = pool
    .map((t) => ({ label: `${t.subject} Q${t.qid}`, asked: asked.get(t.qid) ?? 0, pct: (100 * counts.get(t.qid)) / SIMULATION_DRAWS }))
    .sort((a, b) => b.pct - a.pct);
  return [{ json: { simulate: true, poolSize: pool.length, unseenOnly, rows } }];
}

let chosen;
if (request.qid) {
  chosen = topics.find((t) => t.qid === request.qid);
  if (!chosen) throw new Error(`Okruh ${request.qid} neexistuje`);
} else {
  const { pool, weights } = buildPool(topics, asked, history);
  chosen = weightedChoice(pool, weights);
}

return [
  {
    json: {
      simulate: false,
      qid: chosen.qid,
      subject: chosen.subject,
      name: chosen.name,
      wording: chosen.wording,
      questions: chosen.questions,
      noteRef: chosen.note?.ref ?? null,
      history: (history.get(chosen.qid) ?? []).map(({ date, grade, asked, covered, weak }) => ({ date, grade, asked, covered, weak })),
    },
  },
];
