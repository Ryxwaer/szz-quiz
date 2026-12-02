// Reads the committee records CSV (komise-all.csv): one item per recorded exam question,
// with examiner, topic number (qid) and year. Without the file the picker ignores frequency.
const fs = require('fs');
const path = require('path');

const { NOTES_ROOT, COMMITTEE_FILE } = $input.first().json; // Settings
const file = path.join(NOTES_ROOT, COMMITTEE_FILE || '');
if (!COMMITTEE_FILE || !fs.existsSync(file)) return [];

// RFC 4180: quoted fields may contain commas, quotes ("") and line breaks.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const [header, ...rows] = parseCsv(fs.readFileSync(file, 'utf8'));
const column = (...names) => header.findIndex((h) => names.includes(h.trim()));
const examinerCol = column('Komisař', 'Komisar', 'examiner');
const qidCol = column('Číslo okruhu', 'qid');
const yearCol = column('Rok', 'year');
if (examinerCol < 0 || qidCol < 0) throw new Error(`${COMMITTEE_FILE}: missing the "Komisař" or "Číslo okruhu" column`);

return rows
  .filter((r) => Number(r[qidCol]) > 0)
  .map((r) => ({ json: { examiner: r[examinerCol], qid: String(Number(r[qidCol])), year: Number(r[yearCol]) || 0 } }));
