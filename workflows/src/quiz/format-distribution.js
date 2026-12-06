// /dist: the picker's simulated probabilities as a text bar chart, with each topic's weight
// from your notes (the column is left out when no note has one).
const sim = $('Pick Topic').first().json;
const TOP = 25;
const LINE_WIDTH = 37; // monospace characters that fit on a phone without wrapping

const max = Math.max(...sim.rows.map((r) => r.pct), 1e-9);
const hasWeights = sim.rows.some((r) => r.weight !== null);
const weightText = (w) => (w === null ? '-' : String(Math.round(w * 10) / 10));
const weightWidth = Math.max(...sim.rows.map((r) => weightText(r.weight).length));
const BAR_WIDTH = Math.max(5, LINE_WIDTH - 9 - (hasWeights ? weightWidth + 1 : 0) - 8); // label, weight, " 12.3% "
const lines = sim.rows.slice(0, TOP).map((r) => {
  const bar = '█'.repeat(Math.max(1, Math.round((r.pct / max) * BAR_WIDTH)));
  const weight = hasWeights ? ` ${weightText(r.weight).padStart(weightWidth)}` : '';
  return `${r.label.padEnd(9)}${weight} ${r.pct.toFixed(1).padStart(5)}% ${bar}`;
});
const rest = sim.rows.slice(TOP);
if (rest.length) lines.push(`… ďalších ${rest.length}: ${rest.reduce((s, r) => s + r.pct, 0).toFixed(1)}%`);

const header = `Pravdepodobnosť výberu okruhu (${sim.poolSize} v poole${sim.unseenOnly ? ', len doteraz neskúšané' : ''})`;
return [{ json: { chatId: $('Input').first().json.chatId, html: `${header}\n<pre>${lines.join('\n')}</pre>` } }];
