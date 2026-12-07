// Picks the next exam topic, or (for /dist) simulates how often each topic would be picked.
//
// Only prepared topics are picked: their note has the status READY_STATUS (any case). Topics
// without a note or a status never are. `/quiz 22` starts topic 22 whatever its status.
// When nothing can be picked, the chat gets a notice instead of an exam.
//
// Weight of a topic = its weight in your notes × how well you did × how recently.
// - Topics you were never examined on go first.
// - The weight is a number in each topic note (SZZ Notes → index: `weight`), e.g. how often
//   committees asked the topic. Without one it counts as 0; no weights at all = all equal.
// - Grade factor averages your last HISTORY_WINDOW grades (missing ones count as C),
//   so weak topics come back more often.
// - Recency drops a topic to 0 on the day you were examined and ramps back over RECENCY_DAYS.
//
// Past exams come only from your notes (SZZ Notes → history). If your notes have nowhere to
// keep exams, nothing starts (not even /dist): an exam would not be saved.
const fs = require('fs');

const config = $('Config').first().json;
const request = $('Input').first().json;

const GRADE_FACTORS = { A: 0.3, B: 0.5, C: 1.0, D: 1.5, E: 1.5, F: 1.5 };
const FALLBACK_GRADE = 'C';
const ZERO_WEIGHT_BONUS = 0.3; // keeps topics with weight 0 (or none) in the pool
const HISTORY_WINDOW = Number(config.HISTORY_WINDOW);
const RECENCY_DAYS = Number(config.RECENCY_DAYS);
const WEIGHT_INFLUENCE = Number(config.WEIGHT_INFLUENCE); // 0 = ignore, 1 = proportional
const SIMULATION_DRAWS = 100000;

const READY_STATUS = String(config.READY_STATUS ?? '').trim().toLowerCase();

// Nothing to pick: sent to the chat as a plain message, not as a failure.
class Notice extends Error {}

const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

function loadTopics() {
  const catalog = JSON.parse(fs.readFileSync(config.CATALOG_FILE, 'utf8'));
  const notes = new Map($('Notes: Index').all().map((item) => [item.json.qid, item.json]));
  return catalog.topics.map((topic) => ({
    ...topic,
    note: notes.get(topic.qid) ?? null, // { ref, status, weight } of your note for this topic
  }));
}

// The weight in your note, or null without one (missing, empty or not a number ≥ 0).
function noteWeight(topic) {
  const value = topic.note?.weight;
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

// Past exams by topic, oldest first. The adapter answers `setupHint` when your notes have
// nowhere to keep exams.
function loadHistory() {
  const items = $('Notes: Exam History').all().map((item) => item.json);
  const setupHint = items.find((item) => item.setupHint)?.setupHint;
  if (setupHint) throw new Notice(`Exam logs are not set up, so your exams would not be saved. To start, ${setupHint}.`);
  const history = new Map();
  const exams = items.filter((exam) => exam.qid).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const exam of exams) {
    if (!history.has(exam.qid)) history.set(exam.qid, []);
    history.get(exam.qid).push(exam);
  }
  return history;
}

function gradeFactor(exams) {
  const factors = exams.slice(-HISTORY_WINDOW).map((exam) => {
    const letter = [...String(exam.grade).toUpperCase()].find((ch) => ch in GRADE_FACTORS) ?? FALLBACK_GRADE;
    return GRADE_FACTORS[letter];
  });
  while (factors.length < HISTORY_WINDOW) factors.push(GRADE_FACTORS[FALLBACK_GRADE]);
  return factors.reduce((sum, f) => sum + f, 0) / HISTORY_WINDOW;
}

function recencyFactor(exams) {
  const last = new Date(exams[exams.length - 1].date);
  if (Number.isNaN(last.getTime())) return 1;
  const days = (Date.now() - last.getTime()) / 86400000;
  return Math.min(1, days / RECENCY_DAYS);
}

function weightOf(base, exams) {
  const frequency = base === null ? 1 : (base + ZERO_WEIGHT_BONUS) ** WEIGHT_INFLUENCE;
  if (!exams.length) return frequency;
  return frequency * gradeFactor(exams) * recencyFactor(exams);
}

function isPrepared(topic) {
  const status = String(topic.note?.status ?? '').trim().toLowerCase();
  return status !== '' && status === READY_STATUS;
}

function buildPool(topics, history) {
  let pool = topics;
  if (request.subject) {
    const needle = fold(request.subject);
    pool = pool.filter((t) => fold(t.subject).includes(needle) || fold(t.name).includes(needle));
    if (!pool.length) throw new Notice(`No topic matches "${request.subject}".`);
  }
  pool = pool.filter(isPrepared);
  if (!pool.length) {
    const which = request.subject ? `None of the topics matching "${request.subject}" has` : 'No topic has';
    throw new Notice(`${which} the status "${String(config.READY_STATUS).trim()}" in your notes. Set it on the topics you have prepared.`);
  }
  const examsOf = (t) => history.get(t.qid) ?? [];
  const unseen = pool.filter((t) => !examsOf(t).length);
  if (unseen.length) pool = unseen;
  const hasWeights = topics.some((t) => noteWeight(t) !== null);
  const weights = pool.map((t) => weightOf(hasWeights ? noteWeight(t) ?? 0 : null, examsOf(t)));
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

// Returns the picked topic, or the /dist simulation.
function main() {
  const history = loadHistory();
  const topics = loadTopics();

  if (request.action === 'dist') {
    // Monte Carlo over the same pool, weights and sampler as a real pick
    const { pool, weights, unseenOnly } = buildPool(topics, history);
    const counts = new Map(pool.map((t) => [t.qid, 0]));
    for (let i = 0; i < SIMULATION_DRAWS; i++) {
      const t = weightedChoice(pool, weights);
      counts.set(t.qid, counts.get(t.qid) + 1);
    }
    const rows = pool
      .map((t) => ({ label: `${t.subject} Q${t.qid}`, weight: noteWeight(t), pct: (100 * counts.get(t.qid)) / SIMULATION_DRAWS }))
      .sort((a, b) => b.pct - a.pct);
    return [{ json: { result: 'dist', draws: SIMULATION_DRAWS, poolSize: pool.length, unseenOnly, rows } }];
  }

  let chosen;
  if (request.qid) {
    chosen = topics.find((t) => t.qid === request.qid);
    if (!chosen) throw new Notice(`Topic ${request.qid} does not exist.`);
  } else {
    const { pool, weights } = buildPool(topics, history);
    chosen = weightedChoice(pool, weights);
  }

  return [
    {
      json: {
        result: 'exam',
        qid: chosen.qid,
        subject: chosen.subject,
        name: chosen.name,
        wording: chosen.wording,
        noteRef: chosen.note?.ref ?? null,
        history: (history.get(chosen.qid) ?? []).slice(-HISTORY_WINDOW).map(({ date, grade, asked, covered, weak }) => ({ date, grade, asked, covered, weak })),
      },
    },
  ];
}

// ---- main ----
try {
  return main();
} catch (error) {
  if (!(error instanceof Notice)) throw error;
  return [{ json: { result: 'notice', notice: error.message, chatId: request.chatId } }];
}
