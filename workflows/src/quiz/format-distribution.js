// /dist: the picker's simulated probabilities as a text bar chart.
const sim = $('Pick Topic').first().json;
const TOP = 25;
const BAR_WIDTH = 20;

const max = Math.max(...sim.rows.map((r) => r.pct), 1e-9);
const lines = sim.rows.slice(0, TOP).map((r) => {
  const bar = '█'.repeat(Math.max(1, Math.round((r.pct / max) * BAR_WIDTH)));
  return `${r.label.padEnd(9)} ${r.pct.toFixed(1).padStart(5)}% ${bar}`;
});
const rest = sim.rows.slice(TOP);
if (rest.length) lines.push(`… ďalších ${rest.length}: ${rest.reduce((s, r) => s + r.pct, 0).toFixed(1)}%`);

const header = `Pravdepodobnosť výberu okruhu (${sim.poolSize} v poole${sim.unseenOnly ? ', len doteraz neskúšané' : ''})`;
return [{ json: { chatId: $('Input').first().json.chatId, html: `${header}\n<pre>${lines.join('\n')}</pre>` } }];
