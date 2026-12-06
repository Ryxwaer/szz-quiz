// /dist: the picker's simulated probabilities as a bar chart image (QuickChart), as in the
// original pipeline. Telegram fetches the image from the URL itself; only topic labels and
// percentages go to quickchart.io. Each label carries the topic's weight from your notes.
const sim = $('Pick Topic').first().json;
const config = $('Config').first().json;
const TOP = 20;

const label = (r) => (r.weight === null ? r.label : `${r.label} · ${Math.round(r.weight * 10) / 10}`);
const top = sim.rows.slice(0, TOP);
const rest = sim.rows.slice(TOP);
const labels = top.map(label);
const data = top.map((r) => +r.pct.toFixed(2));
if (rest.length) {
  labels.push(`ostatne (${rest.length})`);
  data.push(+rest.reduce((sum, r) => sum + r.pct, 0).toFixed(2));
}

const chart = {
  type: 'horizontalBar',
  data: { labels, datasets: [{ data, backgroundColor: '#4a90d9' }] },
  options: {
    legend: { display: false },
    title: { display: true, text: `SZZ picker - P(vyber okruhu) % (Monte Carlo ${sim.draws})` },
    scales: { xAxes: [{ ticks: { beginAtZero: true } }] },
    plugins: { datalabels: { anchor: 'end', align: 'end', color: '#333', font: { size: 10 } } },
  },
};
const height = 120 + 32 * labels.length; // 760 for 21 bars, as in the original
const chartUrl = `https://quickchart.io/chart?w=700&h=${height}&bkg=white&c=${encodeURIComponent(JSON.stringify(chart))}`;

const caption = `Pool: ${sim.poolSize} ${String(config.READY_STATUS).trim()} okruhov${sim.unseenOnly ? ' - vyberaju sa len neskusane' : ''}`;
return [{ json: { chatId: $('Input').first().json.chatId, chartUrl, caption } }];
