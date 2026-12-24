// Green Home Advisor calculations.
// PRICES are starting values from December 24, 2026. prices.js replaces them with current ones when it can.
// Rebates don't update by themselves: edit the rules in upgrades().

const PRICES = {
  electricity: { label: 'Electricity', unit: '$ per kWh', value: 0.127 },   // BC Hydro flat rate
  gas:         { label: 'Natural gas', unit: '$ per GJ', value: 12.60 },    // FortisBC Rate Schedule 1, all per-GJ charges
  oil:         { label: 'Heating oil', unit: '$ per litre', value: 2.68 },  // Statistics Canada, Vancouver, November 2026
  propane:     { label: 'Propane', unit: '$ per litre', value: 1.10 },      // our estimate
  gasoline:    { label: 'Gasoline', unit: '$ per litre', value: 1.85 },     // Statistics Canada, Vancouver, November 2026
};

// perKwh: units of fuel that hold one kWh of energy. kg: CO2e released per unit.
const FUELS = {
  gas:         { name: 'natural gas', unit: 'GJ', perKwh: 0.0036, kg: 50.5, furnace: 0.85, tank: 0.65 },
  oil:         { name: 'heating oil', unit: 'L', perKwh: 3.6 / 38.8, kg: 2.755, furnace: 0.80, tank: 0.60 },
  propane:     { name: 'propane', unit: 'L', perKwh: 3.6 / 25.3, kg: 1.544, furnace: 0.85, tank: 0.65 },
  electricity: { name: 'electricity', unit: 'kWh', perKwh: 1, kg: 0.0228, furnace: 1, tank: 0.92 },
};
const GASOLINE_KG = 2.315;

// heat: heating need compared with the south coast. cop: heat a heat pump delivers per unit of electricity over a winter.
const CLIMATES = {
  coast:    { name: 'South coast', heat: 1.0, cop: 3.0 },
  interior: { name: 'Southern interior', heat: 1.3, cop: 2.7 },
  north:    { name: 'North', heat: 1.8, cop: 2.2 },
};
// kwh: heat needed per square metre per year on the south coast. saved: share that insulation and air sealing cuts.
const SHELLS = {
  older:   { kwh: 130, saved: 0.25 },
  average: { kwh: 100, saved: 0.15 },
  newer:   { kwh: 65, saved: 0.08 },
};
const DEFAULT_COST = { car: 10000, heat: 16000, insulation: 5000, solar: 17400, water: 5000, stove: 2000 };

// How much of a fuel is needed to deliver some heat, and what that costs and emits.
function use(fuel, heatKwh, efficiency, prices) {
  const amount = heatKwh / efficiency * FUELS[fuel].perKwh;
  return { fuel, amount, dollars: amount * prices[fuel], kg: amount * FUELS[fuel].kg };
}

function upgrades(home, prices, costs = {}) {
  const climate = CLIMATES[home.climate], shell = SHELLS[home.shell], fuel = FUELS[home.fuel];
  const house = home.type === 'house', hydro = home.utility === 'bchydro';
  const heat = home.size * shell.kwh * climate.heat;
  const list = [];
  const add = (id, name, before, after, rebate, notes) => {
    const cost = costs[id] ?? DEFAULT_COST[id];
    const net = Math.max(0, cost - rebate);
    const dollars = before.dollars - after.dollars, kg = before.kg - after.kg;
    list.push({ id, name, before, after, cost, rebate: Math.min(rebate, cost), net, dollars, kg, payback: dollars > 0 ? net / dollars : null, notes });
  };

  if (home.km > 0) {
    const litres = home.km * 0.09, kwh = home.km * 0.20;
    add('car', 'Switch a gas car to electric',
      { text: `${fmt(litres)} L of gasoline`, dollars: litres * prices.gasoline, kg: litres * GASOLINE_KG },
      { text: `${fmt(kwh)} kWh, charging at home`, dollars: kwh * prices.electricity, kg: kwh * FUELS.electricity.kg },
      5000, 'The cost is the extra price of an electric car over a similar gas one. The federal incentive is up to $5,000 for a new battery-electric car priced at $50,000 or less, or any price if made in Canada.');
  }

  if (home.fuel !== 'heatpump') {
    const isElectric = home.fuel === 'electricity';
    const note = !house ? 'The rebates we list don’t cover condos and apartments. You would also need your strata’s approval.'
      : isElectric ? '$4,000 from BC Hydro or FortisBC for heating the whole home, or $1,500 for part of it.'
      : home.fuel === 'oil' ? 'We found no open utility rebate for replacing oil heat, and provincially funded rebates are paused. Call an energy coach at 1-844-881-9790 before you buy.'
      : 'Provincially funded rebates for leaving gas or propane are paused, so none is counted. FortisBC offers $4,000 for a dual fuel system that keeps a gas furnace as backup, if yours is at least 15 years old.';
    add('heat', isElectric ? 'Replace electric heating with a heat pump' : `Replace ${fuel.name} heating with a heat pump`,
      described(use(home.fuel, heat, fuel.furnace, prices)), described(use('electricity', heat, climate.cop, prices)),
      house && isElectric ? 4000 : 0,
      note + ' If your old system needs replacing anyway, take the price of a new one off the cost to get a fairer payback time. A new federal rebate of $2,000 or more is due to open in early 2027 and isn’t counted here.');
  }

  if (house) {
    const now = home.fuel === 'heatpump' ? ['electricity', climate.cop] : [home.fuel, fuel.furnace];
    add('insulation', 'Add insulation and seal air leaks',
      described(use(now[0], heat, now[1], prices)), described(use(now[0], heat * (1 - shell.saved), now[1], prices)),
      home.fuel === 'oil' ? 0 : 600,
      home.fuel === 'oil' ? 'The utility insulation rebates don’t cover homes heated with oil.' : `We assume heating drops by ${shell.saved * 100}%. The rebate is an estimate: attic insulation gets up to $900, depending on area and thickness.`);

    const made = 6 * 1060, own = 0.4;
    add('solar', 'Install 6 kW of solar panels',
      { text: `${fmt(made)} kWh bought from the grid`, dollars: made * prices.electricity, kg: made * FUELS.electricity.kg },
      { text: `${fmt(made * own)} kWh used at home, ${fmt(made * (1 - own))} kWh sold at 10¢`, dollars: made * (1 - own) * (prices.electricity - 0.10), kg: 0 },
      hydro ? Math.min(5000, (costs.solar ?? DEFAULT_COST.solar) / 2) : 0,
      hydro ? 'BC Hydro pays $1,000 per kilowatt, up to $5,000 and half the cost. Apply before you buy.' : 'BC Hydro’s solar rebate isn’t open to FortisBC electricity customers. We assume the same 10¢ price for power you sell, so check yours.');
  }

  if (home.water !== 'heatpump') {
    const need = 700 + 730 * home.people, isElectric = home.water === 'electricity';
    add('water', `Replace ${isElectric ? 'an electric' : home.water === 'oil' ? 'an oil' : `a ${FUELS[home.water].name}`} water heater with a heat pump one`,
      described(use(home.water, need, FUELS[home.water].tank, prices)), described(use('electricity', need, 2.5, prices)),
      house && isElectric ? 1000 : 0,
      house && isElectric ? 'The $1,000 rebate is for homes that already heat water with electricity.' : 'The $1,000 utility rebate covers only houses and similar homes that already heat water with electricity.');
  }

  if (home.stove === 'gas') {
    add('stove', 'Replace a gas stove with induction',
      { text: '1.3 GJ of natural gas', dollars: 1.3 * prices.gas, kg: 1.3 * FUELS.gas.kg },
      { text: '160 kWh of electricity', dollars: 160 * prices.electricity, kg: 160 * FUELS.electricity.kg },
      0, 'The main benefit is cleaner indoor air, because gas burners release nitrogen dioxide into the kitchen.');
  }
  return list;
}

function fmt(n) { return Math.round(n).toLocaleString('en-CA'); }
function described(u) {
  const amount = u.fuel === 'gas' ? u.amount.toFixed(1) : fmt(u.amount);
  return { ...u, text: `${amount} ${FUELS[u.fuel].unit} of ${FUELS[u.fuel].name}` };
}

if (typeof module !== 'undefined') module.exports = { upgrades, PRICES, CLIMATES };

if (typeof document !== 'undefined') {
  const $ = id => document.getElementById(id);
  const fields = ['climate', 'utility', 'type', 'size', 'shell', 'people', 'fuel', 'water', 'stove', 'km', 'budget', 'sort'];
  const costs = {}, open = new Set(), KEY = 'green-home-advisor';

  $('prices').innerHTML = Object.entries(PRICES).map(([id, p]) =>
    `<label for="p-${id}">${p.label} <small>${p.unit}</small><input id="p-${id}" type="number" min="0" step="any" inputmode="decimal" value="${p.value}"></label>`).join('');

  const defaults = Object.fromEntries([...fields, ...Object.keys(PRICES).map(k => 'p-' + k)].map(id => [id, $(id).value]));
  try {
    const saved = JSON.parse(localStorage.getItem(KEY)) || {};
    // Only answers are remembered. Prices are not, so an updated price always shows.
    for (const id of fields) {
      const el = $(id), v = saved[id];
      if (typeof v === 'string' && (!el.options || [...el.options].some(o => o.value === v))) el.value = v;
    }
  } catch { /* storage can be blocked; the page works without it */ }

  const money = n => (n < 0 ? '−' : '') + '$' + fmt(Math.abs(n));
  const carbon = kg => Math.abs(kg) >= 1000 ? (kg / 1000).toFixed(1) + ' t' : fmt(kg) + ' kg';
  const years = u => u.payback === null ? 'Doesn’t pay back' : u.payback < 1 ? 'Under 1 year' : u.payback > 50 ? 'Over 50 years' : `${Math.round(u.payback)} year${Math.round(u.payback) === 1 ? '' : 's'}`;
  const number = (id, low, high) => {
    const n = parseFloat($(id).value);
    return Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : parseFloat(defaults[id]);
  };
  const read = () => ({
    climate: $('climate').value, utility: $('utility').value, type: $('type').value, size: number('size', 30, 600),
    shell: $('shell').value, people: number('people', 1, 12), fuel: $('fuel').value, water: $('water').value,
    stove: $('stove').value, km: number('km', 0, 100000),
  });
  const readPrices = () => Object.fromEntries(Object.keys(PRICES).map(k => [k, number('p-' + k, 0, 1000)]));

  function card(u) {
    const side = (title, s) => `<div><b>${title}</b><span>${s.text}</span><span>${money(s.dollars)} and ${carbon(s.kg)} CO₂ a year</span></div>`;
    return `<li><h3>${u.name}</h3>
<dl><div><dt>${u.dollars < 0 ? 'Added cost a year' : 'Saved a year'}</dt><dd>${money(Math.abs(u.dollars))}</dd></div>
<div><dt>CO₂ cut a year</dt><dd>${carbon(u.kg)}</dd></div><div><dt>Pays back in</dt><dd>${years(u)}</dd></div></dl>
<details data-id="${u.id}"${open.has(u.id) ? ' open' : ''}><summary>Costs and calculation</summary>
<div class="calc">${side('Now', u.before)}${side('After', u.after)}</div>
<label for="c-${u.id}">Cost before rebates <small>our estimate, so enter a quote if you have one</small><input id="c-${u.id}" data-cost="${u.id}" type="number" min="0" step="100" inputmode="numeric" value="${u.cost}"></label>
<p>Rebate counted: ${money(u.rebate)}. Cost after rebate: ${money(u.net)}.</p><p>${u.notes}</p></details></li>`;
  }

  function draw() {
    const home = read(), all = upgrades(home, readPrices(), costs);
    const budget = parseFloat($('budget').value) || Infinity;
    const shown = all.filter(u => u.net <= budget), sort = $('sort').value;
    shown.sort((a, b) => sort === 'kg' ? b.kg - a.kg : sort === 'payback' ? (a.payback ?? Infinity) - (b.payback ?? Infinity) || b.dollars - a.dollars : b.dollars - a.dollars);
    $('size-text').textContent = `${fmt(home.size)} m², or ${fmt(home.size * 10.764)} sq ft`;
    $('results').innerHTML = shown.map(card).join('');
    const hidden = all.length - shown.length;
    const best = [...shown].sort((a, b) => b.dollars - a.dollars)[0], green = [...shown].sort((a, b) => b.kg - a.kg)[0];
    $('summary').textContent = !shown.length ? 'Nothing here fits that budget. Try a higher one.'
      : (best.dollars > 0 ? `Biggest yearly saving: ${best.name.toLowerCase()}, about ${money(best.dollars)}. ` : 'None of these lowers your yearly bills at today’s prices. ')
        + `Biggest carbon cut: ${green.name.toLowerCase()}, about ${carbon(green.kg)}.` + (hidden ? ` ${hidden} more over your budget.` : '');
    $('fortis').hidden = home.utility === 'bchydro';
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(fields.map(id => [id, $(id).value])))); } catch { /* not saved */ }
  }

  $('planner').addEventListener('input', draw);
  $('planner').addEventListener('submit', e => e.preventDefault());
  $('sort').addEventListener('input', draw);
  $('results').addEventListener('change', e => {
    const id = e.target.dataset.cost;
    if (!id) return;
    const n = parseFloat(e.target.value);
    if (n >= 0) costs[id] = n; else delete costs[id];
    draw();
  });
  $('results').addEventListener('toggle', e => { if (e.target.open) open.add(e.target.dataset.id); else open.delete(e.target.dataset.id); }, true);
  const edited = new Set();
  $('prices').addEventListener('input', e => edited.add(e.target.id));
  $('reset').addEventListener('click', () => {
    edited.clear();
    for (const id in defaults) $(id).value = defaults[id];
    for (const id in costs) delete costs[id];
    draw();
  });
  draw();

  const day = at => new Date(at).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', year: 'numeric' });
  const month = m => new Date(m + '-15T12:00').toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
  const status = (source, text) => {
    const row = $('live').querySelector(`[data-source="${source.name}"]`) || $('live').appendChild(document.createElement('li'));
    row.dataset.source = source.name;
    row.textContent = `${source.prices.map(p => PRICES[p].label).join(' and ')}: ${text}`;
  };
  for (const source of LIVE_SOURCES) status(source, 'checking for the latest price…');
  refreshPrices((source, values, at) => {
    for (const p of source.prices) {
      defaults['p-' + p] = String(values[p]);
      if (!edited.has('p-' + p)) $('p-' + p).value = values[p];
    }
    const monthly = values.gasolineMonth ? `, average for ${month(values.gasolineMonth)}` : '';
    status(source, `from ${source.name}${monthly}, checked ${day(at)}`);
    draw();
  }, source => status(source, `couldn’t reach ${source.name}, so using the price from December 24, 2026`));
}
