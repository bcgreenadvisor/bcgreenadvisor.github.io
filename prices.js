// Current energy prices, read by the visitor's browser straight from the official sources.
// No key, account or server is needed. Each source is checked at most once a day per visitor.
// If a source can't be read, or its number looks wrong, the planner keeps the price in PRICES (planner.js).

const LIVE_SOURCES = [
  { name: 'BC Hydro', prices: ['electricity'], read: async () => {
    const text = await pageText('https://app.bchydro.com/accounts-billing/rates-energy-use/electricity-rates/residential-rates/flat.html');
    return { electricity: parseHydro(text) };
  } },
  { name: 'FortisBC', prices: ['gas'], read: async () => {
    const text = await pageText('https://www.fortisbc.com/accounts/billing-rates/natural-gas-rates/residential-rates');
    return { gas: parseFortis(text) };
  } },
  { name: 'Statistics Canada', prices: ['gasoline', 'oil'], read: async () => {
    // Table 18-10-0001, Vancouver (16): self-service regular gasoline (2) and household heating fuel (7).
    const ask = fuel => ({ productId: 18100001, coordinate: `16.${fuel}.0.0.0.0.0.0.0.0`, latestN: 3 });
    const response = await get('https://www150.statcan.gc.ca/t1/wds/rest/getDataFromCubePidCoordAndLatestNPeriods',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([ask(2), ask(7)]) });
    return parseStatCan(await response.json());
  } },
];

// A number outside these limits is treated as a misread and ignored.
const SANE = { electricity: [0.06, 0.40], gas: [5, 40], gasoline: [0.80, 4], oil: [0.80, 6] };

function parseHydro(text) {
  return parseFloat(text.match(/Energy Charge\s*([\d.]+)\s*cents per kWh/i)[1]) / 100;
}

// The first rate table on the page is for the Mainland and Vancouver Island.
function parseFortis(text) {
  const charge = name => parseFloat(text.match(new RegExp(name + '[^$]{0,40}\\$\\s*([\\d.]+)', 'i'))[1]);
  return +(charge('Delivery charge per') + charge('Storage and transport c\\w+ per GJ') + charge('Cost of gas per GJ')).toFixed(2);
}

function parseStatCan(answer) {
  const out = {};
  for (const { object } of answer) {
    const point = object.vectorDataPoint.filter(p => p.value !== null).sort((a, b) => a.refPer < b.refPer ? 1 : -1)[0];
    const id = { 2: 'gasoline', 7: 'oil' }[object.coordinate.split('.')[1]];
    if (id && point) { out[id] = +(point.value / 100).toFixed(3); out[id + 'Month'] = point.refPer.slice(0, 7); }
  }
  return out;
}

async function get(url, options = {}) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 15000);
  try {
    const response = await fetch(url, { ...options, signal: stop.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    // Read the whole answer before the timer is cleared.
    const body = await response.text();
    return { text: async () => body, json: async () => JSON.parse(body) };
  } finally { clearTimeout(timer); }
}
async function pageText(url) {
  // DOMParser never runs scripts or loads images from the page it reads.
  const page = new DOMParser().parseFromString(await (await get(url)).text(), 'text/html');
  page.querySelectorAll('script, style').forEach(e => e.remove());
  return page.body.textContent.replace(/\s+/g, ' ');
}

// Calls found(source, values, checkedAt) for each source that works and failed(source) for each that doesn't.
async function refreshPrices(found, failed) {
  const KEY = 'green-home-prices', DAY = 24 * 60 * 60 * 1000;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* storage can be blocked */ }
  const good = (source, v) => v && source.prices.every(p => v[p] >= SANE[p][0] && v[p] <= SANE[p][1]);
  await Promise.all(LIVE_SOURCES.map(async source => {
    const old = saved[source.name], usable = old && good(source, old.values);
    if (usable && Date.now() - old.at < DAY && old.at <= Date.now()) return found(source, old.values, old.at);
    try {
      const values = await source.read();
      if (!good(source, values)) throw new Error('Unexpected number');
      saved[source.name] = { values, at: Date.now() };
      try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* checked again next visit */ }
      found(source, values, Date.now());
    } catch {
      if (usable) found(source, old.values, old.at); else failed(source);
    }
  }));
}

if (typeof module !== 'undefined') module.exports = { parseHydro, parseFortis, parseStatCan };
