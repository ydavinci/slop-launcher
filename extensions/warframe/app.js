'use strict';
/** The page. What the numbers mean is worked out in data.js. */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => Math.round(n || 0).toLocaleString('en');
const DAY = 86400e3;

const URLS = {
  world: 'https://api.warframe.com/cdn/worldState.php',
  profile: 'https://api.warframe.com/cdn/getProfileViewingData.php?playerId=',
  nodes: 'https://api.warframestat.us/solNodes',
  items: 'https://api.warframestat.us/items/?only=uniqueName,name,category,type,masterable,imageName,maxLevelCap,vaulted,masteryReq',
  image: 'https://raw.githubusercontent.com/wfcd/warframe-items/master/data/img/',
  drops: 'https://drops.warframestat.us/data/relics.json',
  market: 'https://api.warframe.market/v2/items',
  ducats: 'https://api.warframe.market/v1/tools/ducats',
  stats: 'https://stats.alecaframe.com/api/stats/public?token=',
  relics: 'https://stats.alecaframe.com/api/stats/public/getRelicInventory?publicToken=',
};

const TABS = { world: 'World', mastery: 'Mastery', trades: 'Trades', relics: 'Relics' };
const T = {
  tab: 'world',
  fissures: 'normal',
  gear: { group: '', state: 'missing', q: '', all: false },
  metric: 'plat',
  days: 90,
  era: '',
  allRelics: false,
  allTrades: false,
  busy: {}, // tab -> loading
  problem: {}, // tab -> what went wrong
};
const D = {}; // everything loaded: world, nodes, items, profile, stats, relics, drops, prices
let account = {}; // { playerId, token }

/* ------------------------------------------------------------------ loading */

/** Something that rarely changes: kept on disk and fetched again when it is too old. */
async function cached(key, maxAge, load) {
  if (D[key] && Date.now() - D[key].at < maxAge) return D[key].value;
  const old = D[key] || (await Slop.get(key));
  if (old && Date.now() - old.at < maxAge) return (D[key] = old).value;
  try {
    D[key] = { at: Date.now(), value: await load() };
    Slop.set(key, D[key]).catch(() => {}); // it is loaded again next time
    return D[key].value;
  } catch (e) {
    if (!old) throw e;
    return (D[key] = old).value; // old is better than nothing
  }
}
const items = () => cached('items', 7 * DAY, async () => reduceItems(await Slop.json(URLS.items)));
const nodes = () => cached('nodes', 7 * DAY, () => Slop.json(URLS.nodes));
const val = (key) => D[key]?.value;

const LOAD = {
  async world(force) {
    // Names may arrive later; the timers do not wait for them.
    items().then(() => T.tab === 'world' && draw(), () => {});
    await nodes().catch(() => {});
    if (force || !D.world || Date.now() - D.world.at > 3 * 60e3) D.world = { at: Date.now(), value: await Slop.json(URLS.world) };
  },
  async mastery(force) {
    if (!account.playerId) return;
    await items();
    await cached('profile', force ? 5 * 60e3 : 3600e3, async () => reduceProfile(await Slop.json(URLS.profile + account.playerId)));
  },
  async trades(force) {
    if (!account.token) return;
    await cached('stats', force ? 60e3 : 15 * 60e3, async () => reduceStats(await Slop.json(URLS.stats + encodeURIComponent(account.token))));
  },
  async relics(force) {
    if (!account.token) return;
    await items();
    await cached('drops', 7 * DAY, async () => reduceDrops(await Slop.json(URLS.drops)));
    await cached('prices', DAY, async () => reducePrices(...(await Promise.all([Slop.json(URLS.market), Slop.json(URLS.ducats)])))).catch(() => {});
    await cached('relics', force ? 60e3 : 15 * 60e3, async () => {
      const { status, text } = await Slop.fetch(URLS.relics + encodeURIComponent(account.token));
      if (status !== 200) throw Object.assign(new Error(`HTTP ${status}`), { status, text });
      return parseRelics(text);
    });
  },
};

const PROBLEMS = {
  world: () => 'The world state could not be loaded. It is tried again every few minutes.',
  mastery: (e) => (e.status === 409 ? 'Warframe knows no account with this ID. Check it and connect again.' : 'Your profile could not be loaded. Try again later.'),
  trades: (e) => (/Invalid token/i.test(e.text) ? 'AlecaFrame does not accept this link. It may have expired.' : 'AlecaFrame could not be reached. Try again later.'),
  relics: (e) => (/Invalid token/i.test(e.text) ? 'AlecaFrame does not accept this link. It may have expired, or it does not share your relics.' : 'Your relics could not be loaded. Try again later.'),
};

async function load(tab, force = false) {
  if (T.busy[tab]) return;
  T.busy[tab] = true;
  if (tab === T.tab) draw();
  try {
    await LOAD[tab](force);
    T.problem[tab] = '';
  } catch (e) {
    T.problem[tab] = PROBLEMS[tab](e);
  }
  T.busy[tab] = false;
  if (tab === T.tab) draw();
}

/* -------------------------------------------------------------------- pieces */

function left(end) {
  const s = Math.max(0, Math.round((end - Date.now()) / 1000));
  const [d, h, m] = [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60];
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m ${String(s % 60).padStart(2, '0')}s`;
}
const timer = (end) => `<time data-end="${end}">${left(end)}</time>`;
const seg = (name, options, value, label) =>
  `<div class="seg" role="group" aria-label="${label}">${Object.entries(options)
    .map(([k, v]) => `<button class="${k === String(value) ? 'on' : ''}" aria-pressed="${k === String(value)}" data-set="${name}" data-value="${k}">${v}</button>`)
    .join('')}</div>`;
const problem = (tab) => (T.problem[tab] ? `<p class="problem" role="alert">${esc(T.problem[tab])}</p>` : '');
const loading = (text) => `<div class="cells"><div class="cell quiet"><span class="spinner"></span>${text}</div></div>`;
const row = (t, s, end) => `<div class="cell"><div class="grow"><div class="t">${t}</div>${s ? `<div class="s">${s}</div>` : ''}</div>${end || ''}</div>`;
const none = (text) => `<div class="cells"><div class="cell quiet">${text}</div></div>`;
const foot = (at, act) =>
  `<div class="foot"><span>Updated ${new Date(at).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })}</span>
    <button class="chip" data-do="reload">Refresh</button>${act}</div>`;

/* --------------------------------------------------------------------- world */

function worldHtml() {
  const w = val('world');
  if (!w) return T.busy.world || !T.problem.world ? loading('Loading the world state') : problem('world');
  const n = val('nodes') || {};
  const names = val('items')?.names;
  const now = Date.now();
  const f = fissures(w, n, now);
  const baro = trader(w, n, names, now);
  const al = alerts(w, n, names, now);
  const inv = invasions(w, n, names).filter((i) => i.sides.length);
  const place = (p) => esc(p || 'New location');

  return `${problem('world')}
  <div class="cycles">${cycles(w, now)
    .map((c) => `<div class="cycle"><span class="s">${c.place}</span><b>${c.state}</b>${timer(c.end)}</div>`)
    .join('')}</div>

  <section><div class="group-head"><h3>Void fissures</h3>${seg('fissures', { normal: 'Normal', steel: 'Steel Path', storms: 'Void Storms' }, T.fissures, 'Kind of fissure')}</div>
    ${f[T.fissures].length ? `<div class="cells">${f[T.fissures].map((x) => `<div class="cell"><span class="tier">${esc(x.tier)}</span><div class="grow"><div class="t">${esc(x.mission)}</div><div class="s">${place(x.place)}</div></div>${timer(x.end)}</div>`).join('')}</div>` : none('None open right now.')}</section>

  ${hunts(w, n, now)
    .map(
      (h) => `<section><div class="group-head"><h3>${h.title}: ${esc(h.boss)}</h3><span class="aside">${timer(h.end)}</span></div>
      <div class="cells">${h.missions.map((m) => row(esc(m.mission), place(m.place), m.extra ? `<span class="s">${esc(m.extra)}</span>` : '')).join('')}</div></section>`
    )
    .join('')}

  ${
    baro
      ? `<section><div class="group-head"><h3>Baro Ki’Teer</h3><span class="aside">${baro.here ? 'Leaves in' : 'Arrives in'} ${timer(baro.end)}</span></div>
      <div class="cells">${row(place(baro.place), baro.here ? '' : 'His goods are known once he arrives')}${baro.goods
        .map((g) => row(esc(g.name), '', `<span class="s">${num(g.ducats)} ducats, ${num(g.credits)} credits</span>`))
        .join('')}</div></section>`
      : ''
  }
  ${al.length ? `<section><h3>Alerts</h3><div class="cells">${al.map((a) => row(esc(a.reward || a.mission), `${esc(a.mission)}, ${place(a.place)}`, timer(a.end))).join('')}</div></section>` : ''}
  ${inv.length ? `<section><h3>Invasions</h3><div class="cells">${inv.map((i) => row(i.sides.map((s) => `${esc(s.reward)} <span class="s">for ${esc(s.side)}</span>`).join('<br>'), place(i.place))).join('')}</div></section>` : ''}`;
}

/* ------------------------------------------------------------------- mastery */

function masteryHtml() {
  if (!account.playerId) {
    return `<section class="connect"><h3>Show your mastery progress</h3>
      <p>Warframe shows every player’s profile publicly. To find yours, this page needs your account ID. Your password is never needed.</p>
      <ol><li>Sign in on <button class="link" data-open-url="https://www.warframe.com/">warframe.com</button> in your browser.</li>
        <li>Press F12 and open <b>Application</b> (in Firefox: <b>Storage</b>), then <b>Cookies</b>.</li>
        <li>Copy the value of the cookie named <b>gid</b>. Copy only this one. The others keep you signed in, so never share them.</li></ol>
      <div class="ask"><input class="field" id="player" placeholder="24 letters and numbers" aria-label="Account ID" spellcheck="false" autocomplete="off"><button class="chip solid" data-do="connect-player">Connect</button></div>
      <p class="problem" id="player-problem" role="alert"></p>
      <p class="fine">The ID stays on this PC and is sent only to Warframe.</p></section>`;
  }
  const disconnect = '<button class="chip" data-do="forget-player">Disconnect</button>';
  const p = val('profile');
  const gear = val('items')?.gear;
  if (!p || !gear) return T.busy.mastery ? loading('Loading your profile') : `${problem('mastery')}<div class="foot"><button class="chip" data-do="reload">Try again</button>${disconnect}</div>`;
  const all = mastery(p, gear);
  const done = all.filter((g) => g.state === 'done').length;
  const groups = {};
  for (const g of all) (groups[g.group] ??= []).push(g);
  const order = ['Warframes', 'Primary', 'Secondary', 'Melee', 'Companions', 'Archwing', 'Modular'].filter((k) => groups[k]);
  return `${problem('mastery')}
  <div class="panel"><div class="group-head"><h2>${rankName(p.mr)}</h2><span class="aside"><b>${done}</b> of ${all.length} mastered</span></div>
    <div class="bars">${order
      .map((k) => {
        const n = groups[k].filter((g) => g.state === 'done').length;
        return `<button class="bar ${T.gear.group === k ? 'on' : ''}" aria-pressed="${T.gear.group === k}" data-set="group" data-value="${T.gear.group === k ? '' : k}"><span>${k}</span><span class="track"><i style="width:${(n / groups[k].length) * 100}%"></i></span><span class="s">${n} / ${groups[k].length}</span></button>`;
      })
      .join('')}</div></div>
  <section><div class="group-head">${seg('state', { missing: 'Missing', started: 'Started', done: 'Mastered' }, T.gear.state, 'Progress')}
    <input class="field find" id="find" placeholder="Search" aria-label="Search items" spellcheck="false" value="${esc(T.gear.q)}"></div>
    <div id="gear">${gearHtml(all)}</div></section>
  ${foot(D.profile.at, disconnect)}`;
}

function gearHtml(all = mastery(val('profile'), val('items').gear)) {
  const q = T.gear.q.trim().toLowerCase();
  const list = all
    .filter((g) => g.state === T.gear.state && (!T.gear.group || g.group === T.gear.group) && g.name.toLowerCase().includes(q))
    .sort((a, b) => b.rank / b.max - a.rank / a.max || a.name.localeCompare(b.name));
  if (!list.length) return none(q || T.gear.group ? 'Nothing here fits.' : { missing: 'Nothing is missing. Impressive.', started: 'Nothing is half finished.', done: 'Nothing mastered yet.' }[T.gear.state]);
  const shown = T.gear.all ? list : list.slice(0, 24);
  return `<div class="gear">${shown
    .map(
      (g) => `<div class="item"><img src="${URLS.image}${encodeURIComponent(g.img)}" alt="" loading="lazy" draggable="false"><div class="grow"><div class="t clip" title="${esc(g.name)}">${esc(g.name)}</div>
      <div class="s">${g.state === 'started' ? `Rank ${g.rank} of ${g.max}` : g.state === 'missing' && g.mr ? `${g.group}, needs MR ${g.mr}` : g.group}</div></div></div>`
    )
    .join('')}</div>${list.length > 24 ? `<button class="chip more" data-do="all-gear">${T.gear.all ? 'Show less' : `Show all ${list.length}`}</button>` : ''}`;
}

/* ---------------------------------------------------------------- AlecaFrame */

const connectHtml = (what) => `<section class="connect"><h3>${what}</h3>
  <p>AlecaFrame can share this through a link that you create and can withdraw at any time.</p>
  <ol><li><button class="link" data-do="start-aleca">Open AlecaFrame</button> and go to its <b>Stats</b> tab.</li>
    <li>Choose <b>Create Public Link</b>, select what to share, including <b>relics</b>, and create it.</li>
    <li>Paste the link here.</li></ol>
  <div class="ask"><input class="field" id="token" type="password" placeholder="https://stats.alecaframe.com/stats?publicToken=…" aria-label="Link from AlecaFrame" spellcheck="false" autocomplete="off"><button class="chip solid" data-do="connect-aleca">Connect</button></div>
  <p class="problem" id="token-problem" role="alert"></p>
  <p class="fine">The link stays on this PC and is sent only to AlecaFrame.</p></section>`;
const leaveAleca = '<button class="chip" data-do="forget-aleca">Disconnect</button>';

const METRICS = { plat: 'Platinum', ducats: 'Ducats', endo: 'Endo', credits: 'Credits', aya: 'Aya' };

function tradesHtml() {
  if (!account.token) return connectHtml('Show your platinum and trades');
  const s = val('stats');
  if (!s) return T.busy.trades ? loading('Asking AlecaFrame') : `${problem('trades')}<div class="foot"><button class="chip" data-do="reload">Try again</button>${leaveAleca}</div>`;
  const metrics = Object.fromEntries(Object.entries(METRICS).filter(([k]) => s.has.includes(k)));
  if (!metrics[T.metric]) T.metric = Object.keys(metrics)[0] || 'plat';
  const last = s.points.at(-1);
  const month = traded(s.trades, Date.now() - 30 * DAY);
  const kind = ['Sold', 'Bought', 'Traded'];
  const list = T.allTrades ? s.trades.slice(0, 300) : s.trades.slice(0, 8);
  return `${problem('trades')}
  ${
    last && Object.keys(metrics).length
      ? `<div class="panel"><div class="tiles">${Object.entries(metrics)
          .map(([k, label]) => `<button class="tile ${T.metric === k ? 'on' : ''}" aria-pressed="${T.metric === k}" data-set="metric" data-value="${k}"><span class="s">${label}</span><b>${num(last[k])}</b></button>`)
          .join('')}</div>
        <div class="group-head"><span class="aside" id="reading"></span>${seg('days', { d30: '30 days', d90: '90 days', d0: 'All' }, `d${T.days}`, 'Period')}</div>
        <div id="chart"></div></div>`
      : ''
  }
  ${
    s.has.includes('trades')
      ? `<section><div class="group-head"><h3>Trades</h3><span class="aside">Last 30 days: <b>${num(month.earned)}</b> platinum earned, <b>${num(month.spent)}</b> spent</span></div>
      ${
        list.length
          ? `<div class="cells">${list
              .map((t) => {
                const what = t.type === 0 ? t.gave : t.type === 1 ? t.got : `${t.gave} for ${t.got}`;
                return row(`${kind[t.type] || 'Traded'} ${esc(what)}`, `${new Date(t.t).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })}${t.user ? `, ${esc(t.user)}` : ''}`, t.type === 2 ? '' : `<b class="plat">${t.type === 0 ? '+' : '−'}${num(t.plat)}</b>`);
              })
              .join('')}</div>${s.trades.length > 8 ? `<button class="chip more" data-do="all-trades">${T.allTrades ? 'Show less' : `Show ${s.trades.length > 300 ? 'the last 300' : `all ${s.trades.length}`}`}</button>` : ''}`
          : none('AlecaFrame has not recorded any trades yet.')
      }</section>`
      : ''
  }
  ${!last && !s.trades.length ? none('This link shares neither trades nor platinum. Create a new one in AlecaFrame with both selected.') : ''}
  ${foot(D.stats.at, leaveAleca)}`;
}

/** One line over time, with the value under the pointer. */
function drawChart() {
  const box = $('#chart');
  if (!box) return;
  const from = T.days ? Date.now() - T.days * DAY : 0;
  const pts = val('stats').points.filter((p) => p.t >= from && Number.isFinite(p[T.metric]));
  const label = METRICS[T.metric];
  const read = (p) => ($('#reading').innerHTML = p ? `<b>${num(p[T.metric])}</b> on ${new Date(p.t).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })}` : '');
  read(pts.at(-1));
  if (pts.length < 2) return void (box.innerHTML = '<p class="s">Not enough recorded in this period to draw a line.</p>');
  const [W, H, foot] = [box.clientWidth || 500, 150, 20];
  const values = pts.map((p) => p[T.metric]);
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const pad = (hi - lo || hi || 1) * 0.08;
  const [min, max] = [Math.max(0, lo - pad), hi + pad];
  const X = (t) => 5 + ((t - pts[0].t) / (pts.at(-1).t - pts[0].t || 1)) * (W - 10);
  const Y = (v) => 6 + (1 - (v - min) / (max - min || 1)) * (H - foot - 12);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)} ${Y(p[T.metric]).toFixed(1)}`).join('');
  const day = (t) => new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'short' });
  box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${label} from ${num(values[0])} to ${num(values.at(-1))}, lowest ${num(lo)}, highest ${num(hi)}">
    <path class="area" d="${line}L${X(pts.at(-1).t)} ${H - foot}L${X(pts[0].t)} ${H - foot}Z"/><path class="line" d="${line}"/>
    <g class="cross" hidden><path/><circle r="4.5"/></g>
    <text x="5" y="${H - 4}">${day(pts[0].t)}</text><text x="${W - 5}" y="${H - 4}" text-anchor="end">${day(pts.at(-1).t)}</text></svg>`;
  const cross = $('.cross', box);
  box.onpointermove = (e) => {
    const x = e.clientX - box.getBoundingClientRect().left;
    const p = pts.reduce((a, b) => (Math.abs(X(b.t) - x) < Math.abs(X(a.t) - x) ? b : a));
    cross.removeAttribute('hidden');
    cross.firstChild.setAttribute('d', `M${X(p.t)} 0V${H - foot}`);
    cross.lastChild.setAttribute('cx', X(p.t));
    cross.lastChild.setAttribute('cy', Y(p[T.metric]));
    read(p);
  };
  box.onpointerleave = () => {
    cross.setAttribute('hidden', '');
    read(pts.at(-1));
  };
}

function relicsHtml() {
  if (!account.token) return connectHtml('Show which of your relics are worth opening');
  const mine = val('relics');
  if (!mine || !val('drops')) return T.busy.relics ? loading('Loading your relics and today’s prices') : `${problem('relics')}<div class="foot"><button class="chip" data-do="reload">Try again</button>${leaveAleca}</div>`;
  const prices = val('prices') || {};
  const all = rateRelics(mine, val('drops'), prices, val('items').vaulted);
  if (!all.length) return `${none('AlecaFrame has no relics for you yet. Open your relics in the game while AlecaFrame is running.')}${foot(D.relics.at, leaveAleca)}`;
  const eras = [...new Set(['Lith', 'Meso', 'Neo', 'Axi', 'Requiem'].filter((e) => all.some((r) => r.tier === e)))];
  const list = all.filter((r) => !T.era || r.tier === T.era);
  const shown = T.allRelics ? list : list.slice(0, 12);
  return `${problem('relics')}
  <section><div class="group-head"><h3>${num(all.reduce((n, r) => n + r.count, 0))} relics</h3>${seg('era', { '': 'All', ...Object.fromEntries(eras.map((e) => [e, e])) }, T.era, 'Era')}</div>
    <p class="fine">Sorted by what opening one brings on average, at yesterday’s prices on warframe.market.</p>
    <div class="cells">${shown
      .map(
        (r) => `<div class="cell"><div class="grow"><div class="t">${esc(r.tier)} ${esc(r.name)} <span class="s">${r.state}${r.vaulted ? ', vaulted' : ''}</span></div>
        <div class="s">${r.inside
          .filter((i) => i.plat)
          .slice(0, 2)
          .map((i) => `<button class="link" data-open-url="https://warframe.market/items/${encodeURIComponent(i.slug)}">${esc(i.name)}</button> ${num(i.plat)}`)
          .join(', ')}</div></div><span class="s">${num(r.count)}×</span><b class="plat">${r.value.toFixed(1)}</b></div>`
      )
      .join('')}</div>
    ${list.length > 12 ? `<button class="chip more" data-do="all-relics">${T.allRelics ? 'Show less' : `Show all ${list.length} kinds`}</button>` : ''}</section>
  ${foot(D.relics.at, leaveAleca)}`;
}

/* ------------------------------------------------------------------- wiring */

const VIEW = { world: worldHtml, mastery: masteryHtml, trades: tradesHtml, relics: relicsHtml };

function draw() {
  $('#tabs').innerHTML = Object.entries(TABS)
    .map(([k, v]) => `<button role="tab" class="${T.tab === k ? 'on' : ''}" aria-selected="${T.tab === k}" data-set="tab" data-value="${k}">${v}</button>`)
    .join('');
  // Someone may be typing while new data arrives.
  const typing = document.activeElement?.id && document.activeElement.matches('input') ? { id: document.activeElement.id, value: document.activeElement.value, at: document.activeElement.selectionStart } : null;
  $('#view').innerHTML = VIEW[T.tab]();
  if (T.tab === 'trades') drawChart();
  const again = typing && document.getElementById(typing.id);
  if (again) {
    again.value = typing.value;
    again.focus({ preventScroll: true });
    again.setSelectionRange(typing.at, typing.at);
  }
}

/** Draws again and leaves the keyboard where it was. */
function redraw(button) {
  const { set, value, do: act } = button.dataset;
  const inTabs = !!button.closest('#tabs');
  draw();
  const again = set !== undefined ? document.querySelector(`${inTabs ? '#tabs ' : ''}[data-set="${set}"][data-value="${CSS.escape(value)}"]`) || $(`[data-set="${set}"]`) : $(`[data-do="${act}"]`);
  again?.focus({ preventScroll: true, focusVisible: button.matches(':focus-visible') });
}

const SET = {
  tab(v) {
    T.tab = v;
    Slop.set('tab', v).catch(() => {});
    load(v);
  },
  fissures: (v) => (T.fissures = v),
  group: (v) => (T.gear = { ...T.gear, group: v, all: false }),
  state: (v) => (T.gear = { ...T.gear, state: v, all: false }),
  metric: (v) => (T.metric = v),
  days: (v) => (T.days = Number(v.slice(1))),
  era: (v) => (T.era = v),
};

async function forget(...keys) {
  for (const k of keys) {
    delete D[k];
    await Slop.set(k, null);
  }
}

const DO = {
  reload: () => load(T.tab, true),
  'all-gear': () => (T.gear.all = !T.gear.all),
  'all-trades': () => (T.allTrades = !T.allTrades),
  'all-relics': () => (T.allRelics = !T.allRelics),
  async 'connect-player'() {
    const id = playerIdFrom($('#player').value);
    if (!id) return void ($('#player-problem').textContent = 'That is not an account ID. It has 24 characters: numbers and the letters a to f.');
    account.playerId = id;
    await Slop.set('account', account);
    load('mastery');
  },
  async 'forget-player'() {
    delete account.playerId;
    T.problem.mastery = '';
    await Slop.set('account', account);
    await forget('profile');
    draw();
  },
  async 'connect-aleca'() {
    const token = tokenFrom($('#token').value);
    if (!token) return void ($('#token-problem').textContent = 'That is not a share link from AlecaFrame.');
    account.token = token;
    await Slop.set('account', account);
    load(T.tab);
  },
  async 'forget-aleca'() {
    delete account.token;
    T.problem.trades = T.problem.relics = '';
    await Slop.set('account', account);
    await forget('stats', 'relics');
    draw();
  },
  async 'start-aleca'() {
    const ok = await Slop.start('AlecaFrame').catch(() => false);
    if (!ok) $('#token-problem').textContent = 'AlecaFrame was not found in the start menu.';
  },
};
const REDRAW = ['all-gear', 'all-trades', 'all-relics'];

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.openUrl) return void Slop.open(b.dataset.openUrl).catch(() => {});
  if (b.dataset.set) SET[b.dataset.set](b.dataset.value);
  if (b.dataset.do) DO[b.dataset.do]();
  if (b.dataset.set || REDRAW.includes(b.dataset.do)) redraw(b);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.closest('.ask')) $('.ask .chip').click();
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'find') return;
  T.gear.q = e.target.value;
  T.gear.all = false;
  $('#gear').innerHTML = gearHtml();
});
// A picture that does not exist leaves an empty place, not a broken one.
document.addEventListener('error', (e) => e.target.matches?.('img') && (e.target.style.visibility = 'hidden'), true);

setInterval(() => {
  if (document.hidden || !document.body.offsetHeight) return; // another page of the launcher is open
  let over = false;
  for (const t of document.querySelectorAll('time[data-end]')) {
    t.textContent = left(Number(t.dataset.end));
    over ||= Number(t.dataset.end) <= Date.now();
  }
  if (T.tab !== 'world') return;
  if (over && !T.busy.world) draw();
  if (!D.world || Date.now() - D.world.at > 3 * 60e3) {
    if (Date.now() - lastTry > 60e3) {
      lastTry = Date.now();
      load('world');
    }
  }
}, 1000);
let lastTry = Date.now();

let width = 0;
new ResizeObserver(() => {
  if (T.tab !== 'trades' || !$('#chart') || $('#chart').clientWidth === width) return;
  width = $('#chart').clientWidth;
  if (width) drawChart();
}).observe(document.documentElement);

(async () => {
  account = (await Slop.get('account')) || {};
  const tab = await Slop.get('tab');
  if (Object.hasOwn(TABS, tab || '')) T.tab = tab;
  load(T.tab);
})();
