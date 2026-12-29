'use strict';
/** The mod manager. Lists come from GameBanana; everything done to the game is done by the launcher. */

const API = 'https://gamebanana.com/apiv11';
const SKINS = '33295';
const TABS = { find: 'Browse', mine: 'Installed', sets: 'Sets', loads: 'Downloads', more: 'Settings' };
const SORTS = [
  ['Generic_MostLiked', 'Most liked'],
  ['Generic_MostDownloaded', 'Most downloaded'],
  ['Generic_MostViewed', 'Most viewed'],
  ['Generic_Newest', 'Newest'],
  ['Generic_LatestUpdated', 'Latest update'],
  ['Generic_Alphabetically', 'Name'],
];
const KINDS = [['', 'Everything'], [SKINS, 'Skins'], ['33154', 'Model replacements'], ['31713', 'HUD'], ['46154', 'Quality of life'], ['47611', 'Animations'], ['37225', 'Maps'], ['33331', 'Gameplay'], ['31710', 'Other']];
const ORDERS = [['order', 'Load order'], ['name', 'Name'], ['new', 'Newest'], ['size', 'Size'], ['hero', 'Hero']];
const SHOWS = [['all', 'All mods'], ['on', 'Switched on'], ['off', 'Switched off'], ['news', 'With an update'], ['clash', 'With a conflict']];
const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  keep: icon('<path d="M6.5 4h11v16L12 15.8 6.5 20z"/>'),
  kept: icon('<path d="M6.5 4h11v16L12 15.8 6.5 20z" fill="currentColor"/>'),
  play: icon('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>'),
  grip: icon('<path d="M5 9h14M5 15h14"/>'),
  close: icon('<path d="m6.5 6.5 11 11m0-11-11 11"/>'),
  open: icon('<path d="m6 9.5 6 6 6-6"/>'),
  like: icon('<path d="M12 19.5S4.5 15 4.5 9.6A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7.5 1.6C19.5 15 12 19.5 12 19.5z"/>'),
};

const T = {
  tab: 'find',
  // Browse
  sort: 'Generic_MostLiked',
  kind: '',
  hero: '',
  q: '',
  kept: false, // show the saved ones instead
  page: 0,
  list: null,
  more: false,
  loading: false,
  problem: '',
  top: [],
  // the mod in the dialog
  mod: null, // { id, … } or { id, loading: true }
  shot: 0,
  replace: null, // key of the installed mod that the next install takes the place of
  // Installed
  find: '',
  show: 'all',
  by: 'order',
  open: '', // key of the mod with its details open
  files: null,
  sure: '', // what waits for a second click
  checking: false,
  renaming: '', // id of a set
};
let state = null; // what the launcher knows, see state() in mods.js there
let missing = ''; // why there is no state
let heroes = []; // [id, name, picture]
let saved = {}; // mods to look at later: id -> card
let names = {}; // mods of other managers: id -> { name, img }
let daily = true;
let adult = false; // show what GameBanana marks as adult content

/* --------------------------------------------------------------- GameBanana */

const picture = (m, wide) => {
  const i = m._aPreviewMedia?._aImages?.[0];
  return i ? `${i._sBaseUrl}/${(wide && i._sFile800) || i._sFile530 || i._sFile220 || i._sFile}` : '';
};
const isAdult = (m) => m._sInitialVisibility !== 'show';
const fine = (m) => (adult || !isAdult(m)) && m._bHasFiles !== false && !m._bIsObsolete;
const card = (m) => ({ id: m._idRow, name: m._sName, by: m._aSubmitter?._sName, kind: m._aSubCategory?._sName || m._aRootCategory?._sName || '', img: picture(m), likes: m._nLikeCount || 0, adult: isAdult(m) });
/** The words of a web page. Nothing else of it is used. */
const words = (html) =>
  new DOMParser()
    .parseFromString(String(html || '').replace(/<(br|\/p|\/li|\/h\d|\/div)[^>]*>/gi, '$&\n'), 'text/html')
    .body.textContent.replace(/\n\s*\n+/g, '\n')
    .trim();

const query = (extra) => `${API}/Mod/Index?${new URLSearchParams({ _nPerpage: 30, '_aFilters[Generic_Game]': 20948, ...extra })}`;

let asked = 0;
async function find(more = false) {
  const me = ++asked;
  T.loading = true;
  T.problem = '';
  T.page = more ? T.page + 1 : 1;
  if (!more) {
    T.list = null;
    $('#view').scrollTop = 0;
  }
  draw();
  const q = { _nPage: T.page, _sSort: T.sort };
  if (T.hero || T.kind) q['_aFilters[Generic_Category]'] = T.hero || T.kind;
  if (T.q.trim()) q['_aFilters[Generic_Name]'] = `contains,${T.q.trim()}`;
  try {
    const r = await Slop.json(query(q));
    if (me !== asked) return; // something else was asked for meanwhile
    const seen = new Set((T.list || []).map((m) => m.id));
    T.list = [...(T.list || []), ...r._aRecords.filter((m) => fine(m) && !seen.has(m._idRow)).map(card)];
    T.more = !r._aMetadata._bIsComplete;
  } catch {
    if (me !== asked) return;
    T.page--;
    T.more = false;
    T.problem = 'GameBanana could not be reached. Try again later.';
  }
  T.loading = false;
  draw();
  watchEnd();
}

/** Loads the next page when its end comes into view. */
const end = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && !T.loading && T.more && T.tab === 'find' && find(true), { rootMargin: '600px' });
function watchEnd() {
  end.disconnect();
  if ($('#end')) end.observe($('#end'));
}

/** The most liked mods of this week. */
async function findTop() {
  const list = await Slop.json(`${API}/Game/20948/TopSubs`).catch(() => null);
  if (!list) return;
  T.top = list.filter((m) => m._sPeriod === 'week' && m._sModelName === 'Mod' && fine(m)).map((m) => ({ ...card(m), img: m._sImageUrl }));
  draw();
}

async function openMod(id, replace = null) {
  T.mod = { id, loading: true };
  T.shot = 0;
  T.replace = replace;
  draw();
  if (!$('#mod').open) $('#mod').showModal();
  $('#mod').scrollTop = 0;
  try {
    const m = await Slop.json(`${API}/Mod/${id}/ProfilePage`);
    if (T.mod?.id !== id) return;
    const base = (i) => `${i._sBaseUrl}/`;
    T.mod = {
      ...card(m),
      kind: m._aCategory?._sName || '',
      author: m._aSubmitter?._idRow,
      shots: (m._aPreviewMedia?._aImages || []).slice(0, 12).map((i) => ({ big: base(i) + (i._sFile800 || i._sFile), small: base(i) + (i._sFile100 || i._sFile) })),
      downloads: m._nDownloadCount || 0,
      views: m._nViewCount || 0,
      ratings: Object.values(m._aContentRatings || {}).join(', '),
      added: m._tsDateAdded * 1000,
      changed: (m._tsDateModified || m._tsDateAdded) * 1000,
      text: words(m._sText),
      files: (m._aFiles || []).filter((f) => !f._bIsArchived).map((f) => ({ id: f._idRow, name: f._sFile, about: f._sDescription, size: f._nFilesize, added: f._tsDateAdded * 1000, loads: f._nDownloadCount || 0, clean: f._sAvState === 'done' && f._sAvResult === 'clean' })),
      log: [],
      others: [],
    };
    draw();
    const [log, others] = await Promise.all([
      Slop.json(`${API}/Mod/${id}/Updates?_nPage=1&_nPerpage=5`).catch(() => null),
      Slop.json(query({ _nPage: 1, _nPerpage: 15, _sSort: 'Generic_MostLiked', '_aFilters[Generic_Submitter]': T.mod.author })).catch(() => null),
    ]);
    if (T.mod?.id !== id) return;
    T.mod.log = (log?._aRecords || []).map((u) => ({ name: u._sName, at: u._tsDateAdded * 1000, lines: [words(u._sText), ...(u._aChangeLog || []).map((c) => c.text)].filter(Boolean) }));
    T.mod.others = (others?._aRecords || []).filter((x) => fine(x) && x._idRow !== id).slice(0, 4).map(card);
  } catch {
    if (T.mod?.id === id) T.mod = { id, problem: 'This mod could not be loaded. It may have been taken down.' };
  }
  draw();
}

/** Installs right away when there is only one file to choose from. */
async function quick(id) {
  const name = [...(T.list || []), ...T.top, ...Object.values(saved)].find((m) => m.id === id)?.name;
  try {
    const { _aFiles } = await Slop.json(`${API}/Mod/${id}/DownloadPage`);
    const files = (_aFiles || []).filter((f) => !f._bIsArchived);
    if (files.length === 1) return act('install', id, files[0]._idRow, null, name);
  } catch {}
  openMod(id);
}

/** Names and pictures for the mods of other managers. */
async function nameOthers() {
  const ids = [...new Set((state?.others || []).map((o) => o.mod))].filter((id) => id && !names[id]);
  if (!ids.length) return;
  for (let i = 0; i < ids.length; i += 40) {
    const some = ids.slice(i, i + 40);
    const list = await Slop.json(`${API}/Mod/Multi?_csvRowIds=${some.join()}&_csvProperties=_idRow,_sName,_aPreviewMedia`).catch(() => null);
    if (!Array.isArray(list)) return;
    for (const m of list) if (m?._idRow) names[m._idRow] = { name: m._sName, img: picture(m) };
  }
  Slop.set('names', names).catch(() => {});
  draw();
}

/* ------------------------------------------------------------- the launcher */

let timer;
const seen = new Set();
async function refresh() {
  clearTimeout(timer);
  try {
    state = await Slop.mods('state');
    missing = '';
  } catch (e) {
    state = null;
    missing = e.message;
  }
  draw();
  // A question that has just come up should not wait below the edge.
  for (const j of state?.jobs || []) {
    if (j.step !== 'choose' || seen.has(j.id)) continue;
    seen.add(j.id);
    $(`${T.mod ? '#mod' : '#view'} [data-k="ch${j.id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  const busy = state?.jobs.some((j) => j.step !== 'choose');
  timer = setTimeout(refresh, busy ? 500 : 15e3); // now and then, for changes made elsewhere
}

let noteTimer;
function note(text) {
  clearTimeout(noteTimer);
  $('#note').innerHTML = text ? `<div><span class="grow">${esc(text)}</span><button class="chip" data-do="quiet">OK</button></div>` : '';
  if (text) noteTimer = setTimeout(note, 9000);
}
/** Something that changes mods. Says why when it did not work. */
async function act(...args) {
  note('');
  let result;
  try {
    result = await Slop.mods(...args);
  } catch (e) {
    note(e.message);
  }
  await refresh();
  return result;
}
async function check() {
  T.checking = true;
  draw();
  const n = await act('check');
  T.checking = false;
  draw();
  return n;
}

/* -------------------------------------------------------------------- pieces */

const quiet = (text, more = '') => `<div class="empty"><p>${text}</p>${more}</div>`;
const loading = (text) => `<div class="empty"><p><span class="spinner"></span>${text}</p></div>`;
const jobOf = (file) => state?.jobs.find((j) => j.file === file);
const have = (id) => state?.mods.filter((m) => m.mod === id) || [];
const percent = (j) => Math.round((j.total ? j.done / j.total : 0) * 100);

function headHtml() {
  const on = state?.mods.filter((m) => m.on).length || 0;
  const n = { mine: state?.mods.length, sets: state?.sets.length, loads: state?.jobs.length };
  const news = state?.mods.filter((m) => m.update).length;
  const theirs = state && othersIn(state);
  const line = !state ? missing : state.mode === 'vanilla' ? 'All mods are paused, also those of other managers' : `${count(on, 'mod')} on${theirs ? `, ${theirs} more from another manager` : ''}`;
  return `<div class="row wrap title"><div class="grow"><h1>Deadlock mods</h1><p class="s">${esc(line)}</p></div>
      ${state ? `${modeHtml(state.mode)}<button class="chip solid play" data-do="play">${I.play}Play</button>` : ''}</div>
    <div class="seg tabs" role="tablist" aria-label="Deadlock mods">${Object.entries(TABS)
      .map(([k, v]) => `<button role="tab" class="${T.tab === k ? 'on' : ''}" aria-selected="${T.tab === k}" data-tab="${k}">${v}${n[k] ? `<span class="n">${n[k]}</span>` : ''}${k === 'mine' && news ? '<span class="dot" title="Updates available"></span>' : ''}</button>`)
      .join('')}</div>`;
}

/* ------------------------------------------------------------------- Browse */

function cardHtml(m, big) {
  const mine = have(m.id).length;
  const job = state?.jobs.find((j) => j.mod === m.id);
  return `<article class="card ${big ? 'big' : ''}" data-k="${big ? 't' : 'c'}${m.id}">
    <button class="face" data-mod="${m.id}">${thumb(m.img)}<span class="t clip">${esc(m.name)}</span>
      <span class="s clip">${esc([m.kind, m.by].filter(Boolean).join(', '))}</span></button>
    ${m.adult ? '<span class="adult" title="Marked as adult content">18+</span>' : ''}<button class="keep ${saved[m.id] ? 'on' : ''}" data-keep="${m.id}" aria-pressed="${!!saved[m.id]}" title="${saved[m.id] ? 'Remove from saved' : 'Save for later'}" aria-label="Save ${esc(m.name)} for later">${saved[m.id] ? I.kept : I.keep}</button>
    <div class="under"><span class="likes">${I.like}${num(m.likes)}</span>
      ${job?.step === 'choose' ? '<button class="chip small solid" data-tab="loads">Choose</button>' : job ? `<span class="s">${job.step === 'download' ? `${percent(job)}%` : 'Waiting'}</span>` : mine ? '<span class="mine">Installed</span>' : `<button class="chip small" data-quick="${m.id}">Install</button>`}</div></article>`;
}

function findHtml() {
  const plain = !T.q.trim() && !T.kind && !T.hero && !T.kept;
  const kept = Object.values(saved).filter((m) => adult || !m.adult);
  const list = T.kept ? kept : T.list;
  const hero = heroes.find((h) => h[0] === T.hero);
  return `<div class="tools" data-k="tools">
      <input class="field" id="q" placeholder="Search mods, or paste a GameBanana link" aria-label="Search mods" spellcheck="false" autocomplete="off" value="${esc(T.q)}">
      ${select('kind', 'Kind of mod', T.kind, options(KINDS))}${select('sort', 'Order', T.sort, options(SORTS))}
      <button class="chip ${T.kept ? 'solid' : ''}" data-do="kept" aria-pressed="${T.kept}">${I.kept}Saved${kept.length ? ` ${kept.length}` : ''}</button></div>
    ${
      heroes.length && !T.kept && (!T.kind || T.kind === SKINS)
        ? `<div class="heroes" data-k="heroes" role="group" aria-label="Skins for a hero">${heroes
            .map(([id, name, img]) => `<button class="${T.hero === id ? 'on' : ''}" data-hero="${id}" aria-pressed="${T.hero === id}" title="${esc(name)}" aria-label="${esc(name)}"><img src="${esc(img)}" alt="" draggable="false"></button>`)
            .join('')}</div>`
        : ''
    }
    ${plain && T.top.length ? `<section data-k="top"><h2>Popular this week</h2><div class="mods top">${T.top.map((m) => cardHtml(m, true)).join('')}</div></section>` : ''}
    <section data-k="list"><h2>${T.kept ? 'Saved for later' : hero ? `Skins for ${esc(hero[1])}` : T.q.trim() ? 'Results' : esc((KINDS.find((k) => k[0] === T.kind) || KINDS[0])[1])}</h2>
      ${T.problem ? `<div class="empty"><p class="problem" role="alert">${esc(T.problem)}</p><button class="chip" data-do="again">Try again</button></div>` : ''}
      ${list?.length ? `<div class="mods">${list.map((m) => cardHtml(m)).join('')}</div>` : T.kept ? quiet('Nothing saved yet. Use the bookmark on a mod to keep it here.') : list && !T.loading && !T.problem ? quiet(adult ? 'No mod fits.' : 'No mod fits. Mods marked as adult content are left out.') : ''}
      ${T.loading && !T.kept ? loading('Asking GameBanana') : ''}<div id="end"></div></section>`;
}

/* ------------------------------------------------------------ one mod, large */

function modHtml() {
  const m = T.mod;
  const close = `<button class="chip round close" data-do="close" aria-label="Close">${I.close}</button>`;
  if (!m || m.loading) return close + loading('Loading the mod');
  if (m.problem) return `${close}${quiet(esc(m.problem))}`;
  const old = T.replace && state?.mods.find((x) => x.key === T.replace);
  const shot = m.shots[T.shot];
  return `${close}<div class="sheet"><div class="pics">
      ${shot ? `<img class="shot" src="${esc(shot.big)}" alt="Picture ${T.shot + 1} of ${m.shots.length}" draggable="false">` : ''}
      ${m.shots.length > 1 ? `<div class="strip">${m.shots.map((s, i) => `<button class="${i === T.shot ? 'on' : ''}" data-shot="${i}" aria-label="Picture ${i + 1}">${thumb(s.small)}</button>`).join('')}</div>` : ''}
    </div><div class="words">
      ${m.text ? `<section><h3>About</h3><p class="text">${esc(m.text.slice(0, 4000))}</p></section>` : ''}
      ${m.log.length ? `<section><h3>Changes</h3>${m.log.map((u) => `<div class="log"><b>${esc(u.name)}</b> <span class="s">${date(u.at)}</span>${u.lines.length ? `<p class="text">${esc(u.lines.join('\n').slice(0, 800))}</p>` : ''}</div>`).join('')}</section>` : ''}
    </div><div class="right">
      <h2>${esc(m.name)}</h2><p class="s">${esc([m.kind, `by ${m.by}`].filter(Boolean).join(', '))}</p>
      ${m.adult ? `<p class="s">Marked as adult content${m.ratings ? `: ${esc(m.ratings)}` : ''}</p>` : ''}
      <dl class="nums"><div><dt>Downloads</dt><dd>${num(m.downloads)}</dd></div><div><dt>Likes</dt><dd>${num(m.likes)}</dd></div><div><dt>Changed</dt><dd>${date(m.changed)}</dd></div></dl>
      <div class="row wrap"><button class="chip" data-keep="${m.id}">${saved[m.id] ? `${I.kept}Saved` : `${I.keep}Save for later`}</button><button class="chip" data-url="https://gamebanana.com/mods/${m.id}">Open on GameBanana</button></div>
      <section><h3>${m.files.length > 1 ? 'Versions' : 'Download'}</h3>
        ${old ? `<p class="s">Choose the one that replaces “${esc(old.name)}${old.variant ? `, ${esc(old.variant)}` : ''}”.</p>` : ''}
        ${m.files.length ? `<div class="cells">${m.files.map(fileHtml).join('')}</div>` : quiet('This mod has no files to download.')}</section>
      ${m.others.length ? `<section><h3>More by ${esc(m.by)}</h3><div class="cells">${m.others.map((o) => `<button class="cell own" data-mod="${o.id}">${thumb(o.img)}<span class="grow"><span class="t clip">${esc(o.name)}</span><span class="s">${count(o.likes, 'like')}</span></span></button>`).join('')}</div></section>` : ''}
    </div></div>`;
}

function fileHtml(f) {
  const job = jobOf(f.id);
  const mine = state?.mods.some((x) => x.file === f.id);
  const button = job
    ? `<span class="s">${job.step === 'download' ? `${percent(job)}%` : job.step === 'wait' ? 'Waiting' : 'Installing'}</span><button class="chip" data-cancel="${job.id}">Cancel</button>`
    : `<button class="chip ${mine ? '' : 'solid'}" data-file="${f.id}" ${state && f.clean ? '' : 'disabled'}>${mine ? 'Install again' : 'Install'}</button>`;
  return `<div data-k="f${f.id}"><div class="cell"><div class="grow"><div class="t name">${esc(f.about || f.name)}</div>
      <div class="s name">${f.about ? `${esc(f.name)}, ` : ''}${size(f.size)}, ${date(f.added)}${f.clean ? '' : '. The virus scan is not finished'}</div></div>${button}</div>${job?.step === 'choose' ? chooseHtml(job) : ''}</div>`;
}

const chooseHtml = (j) => `<div class="choose" data-k="ch${j.id}"><b>Choose what to install</b><p class="s">The download contains several versions. If you are unsure, take one: they often replace the same thing.</p>
  <div class="picks">${j.choices.map((c, i) => `<label><input type="checkbox" data-pick="${i}"><span class="grow">${esc(c.name)}</span><span class="s">${size(c.size)}</span></label>`).join('')}</div>
  <div class="row"><button class="chip solid" data-choose="${j.id}">Install</button><button class="chip" data-cancel="${j.id}">Cancel</button></div></div>`;

/* ---------------------------------------------------------------- Installed */

function shownMods() {
  const q = T.find.trim().toLowerCase();
  const keep = { all: () => true, on: (m) => m.on, off: (m) => !m.on, news: (m) => m.update, clash: (m) => m.clash.length }[T.show];
  const list = state.mods.filter((m) => keep(m) && (!q || `${m.name} ${m.variant} ${m.by} ${m.hero} ${m.kind}`.toLowerCase().includes(q)));
  const by = {
    name: (a, b) => a.name.localeCompare(b.name),
    new: (a, b) => b.added - a.added,
    size: (a, b) => b.size - a.size,
    hero: (a, b) => (a.hero || '~').localeCompare(b.hero || '~') || a.name.localeCompare(b.name),
  }[T.by];
  return by ? list.sort(by) : list;
}
const otherName = (c) => (c.key ? `“${c.name}${c.variant ? `, ${c.variant}` : ''}”` : names[c.mod] ? `“${names[c.mod].name}” from another manager` : `${c.pak} from another manager`);

function clashLine(m) {
  const lost = m.clash.filter((c) => !c.wins);
  const won = m.clash.filter((c) => c.wins);
  const say = (list) => `${esc(otherName(list[0]))}${list.length > 1 ? ` and ${list.length - 1} more` : ''}`;
  return [lost.length && `<div class="warn">Partly hidden by ${say(lost)}</div>`, won.length && `<div class="s">Goes over ${say(won)}</div>`].filter(Boolean).join('');
}

const row = (t, s, right) => `<div class="cell"><div class="grow"><div class="t">${t}</div><div class="s">${s}</div></div>${right}</div>`;

function rowHtml(m, sortable) {
  const open = T.open === m.key;
  const about = [m.variant || m.about, m.hero || m.kind, m.by, size(m.size)].filter(Boolean).map(esc).join(', ');
  return `<div class="mine-row ${m.on ? '' : 'off'}" data-k="${esc(m.key)}" data-key="${esc(m.key)}"><div class="cell own">
      ${sortable ? `<span class="grip" data-grip title="Drag to change the order">${I.grip}</span>` : ''}${thumb(m.image)}
      <div class="grow"><div class="t clip">${esc(m.name)}</div><div class="s">${m.gone ? '<span class="problem">The file is gone. Install it again or remove it</span>' : about}</div>${clashLine(m)}</div>
      ${m.update ? `<button class="chip tinted" data-update="${esc(m.key)}">Update</button>` : ''}
      <button class="chip round ${open ? 'turn' : ''}" data-open="${esc(m.key)}" aria-expanded="${open}" aria-label="Details of ${esc(m.name)}">${I.open}</button>
      <input type="checkbox" class="switch" data-switch="${esc(m.key)}" aria-label="${esc(m.name)}" ${m.on ? 'checked' : ''} ${m.gone ? 'disabled' : ''}></div>${open ? detailsHtml(m) : ''}</div>`;
}

function detailsHtml(m) {
  return `<div class="more">
    <div class="row wrap"><input class="field" id="label" aria-label="Name" value="${esc(m.name)}" data-key="${esc(m.key)}" spellcheck="false">
      ${m.mod ? `<button class="chip" data-mod="${m.mod}">Mod page</button><button class="chip" data-swap="${esc(m.key)}">Other version</button>` : ''}
      <button class="chip" data-move="first">To the top</button><button class="chip" data-move="up">Up</button><button class="chip" data-move="down">Down</button>
      <button class="chip ${T.sure === m.key ? 'danger' : ''}" data-remove="${esc(m.key)}">${T.sure === m.key ? 'Really remove?' : 'Remove'}</button></div>
    <p class="s">${[m.touches.length && `Changes ${m.touches.join(', ').toLowerCase()}`, `Installed ${date(m.added)}`, m.fileName].filter(Boolean).map(esc).join('. ')}</p>
    ${m.clash.length ? `<ul>${m.clash.map((c) => `<li>${count(c.files, 'file')} also changed by ${esc(otherName(c))}. ${c.wins ? 'This mod shows' : 'The other one shows'}.</li>`).join('')}</ul>` : ''}
    <details><summary>Files in this mod</summary><div class="files">${T.files ? T.files.slice(0, 300).map((f) => `<div>${esc(f)}</div>`).join('') + (T.files.length > 300 ? `<div>and ${num(T.files.length - 300)} more</div>` : '') : 'Reading'}</div></details></div>`;
}

function mineHtml() {
  if (!state) return missing ? quiet(esc(missing)) : loading('Looking at your mods');
  const { mods, others, mode } = state;
  const list = shownMods();
  const news = mods.filter((m) => m.update);
  const sortable = T.by === 'order' && T.show === 'all' && !T.find.trim() && mods.length > 1;
  return `${
    mods.length
      ? `<div class="tools" data-k="tools"><input class="field" id="find" placeholder="Search your mods" aria-label="Search your mods" spellcheck="false" autocomplete="off" value="${esc(T.find)}">
        ${select('show', 'Which mods', T.show, options(SHOWS))}${select('by', 'Order', T.by, options(ORDERS))}</div>
      <div class="tools" data-k="acts">${news.length ? `<button class="chip solid" data-do="updateAll">Update ${count(news.length, 'mod')}</button>` : ''}
        <button class="chip" data-do="check" ${T.checking ? 'disabled' : ''}>${T.checking ? '<span class="spinner"></span>Checking' : 'Check for updates'}</button>
        <button class="chip" data-do="allOn">Switch on ${T.find.trim() || T.show !== 'all' ? 'these' : 'all'}</button><button class="chip" data-do="allOff">Switch off ${T.find.trim() || T.show !== 'all' ? 'these' : 'all'}</button>
        <span class="s end">${count(mods.length, 'mod')}, ${size(mods.reduce((n, m) => n + m.size, 0))}</span></div>
      ${mode === 'vanilla' ? '<p class="s" data-k="van">You play vanilla right now. What is switched on here loads once you choose “With mods”.</p>' : ''}
      ${list.length ? `<div class="cells list" data-k="list">${list.map((m) => rowHtml(m, sortable)).join('')}</div>` : quiet('No mod fits.')}
      ${sortable ? '<p class="s" data-k="hint">When two mods change the same thing, the upper one shows. Drag to change the order.</p>' : ''}`
      : quiet('No mods installed here yet.', '<div class="row center"><button class="chip solid" data-tab="find">Browse mods</button><button class="chip" data-do="add">Add from this PC</button></div>')
  }
  ${
    others.length
      ? `<section data-k="others"><h2>From another mod manager</h2>
      ${state.withOthers === undefined ? '' : `<div class="cells">${row('Load them too', state.withOthers ? 'Together with your mods from here, which go over them' : 'Paused. Only your mods from here load', `<input type="checkbox" class="switch" id="others" aria-label="Load the mods of other managers too" ${state.withOthers ? 'checked' : ''}>`)}</div>`}
      <p class="s">${mode === 'vanilla' && state.withOthers !== false ? 'Paused while you play vanilla. ' : ''}They are only shown here, so change single ones where you installed them.</p>
      <div class="cells">${others
        .map((o) => {
          const n = names[o.mod];
          return `<div class="cell own" data-k="${esc(o.pak)}">${thumb(n?.img)}<div class="grow"><div class="t clip">${esc(n?.name || o.pak)}</div><div class="s">${n ? esc(o.pak) : 'Unknown mod'}</div></div>${o.mod ? `<button class="chip" data-mod="${o.mod}">Mod page</button>` : ''}</div>`;
        })
        .join('')}</div><button class="chip" data-do="dmm">Open Deadlock Mod Manager</button></section>`
      : ''
  }`;
}

/* --------------------------------------------------------------------- Sets */

function setsHtml() {
  if (!state) return mineHtml();
  const byKey = new Map(state.mods.map((m) => [m.key, m]));
  const on = state.mods.filter((m) => m.on).length;
  return `<p class="lead" data-k="lead">A set remembers which mods are on. Make one for each mood, and switch with a click.</p>
    <div class="tools" data-k="new"><input class="field" id="setname" placeholder="Name for a new set" aria-label="Name for a new set" maxlength="60" autocomplete="off" value="">
      <button class="chip solid" data-do="newSet" ${state.mods.length ? '' : 'disabled'}>Save the ${on ? count(on, 'mod') : 'mods'} that are on</button></div>
    ${
      state.sets.length
        ? `<div class="sets" data-k="sets">${state.sets
            .map((s) => {
              const mods = s.keys.map((k) => byKey.get(k));
              return `<article class="panel" data-k="${s.id}"><div class="fan">${mods.slice(0, 4).map((m) => thumb(m.image)).join('') || '<span class="noimg"></span>'}</div>
          ${T.renaming === s.id ? `<input class="field" id="rename" data-set="${s.id}" aria-label="Name of the set" maxlength="60" value="${esc(s.name)}">` : `<h3>${esc(s.name)}</h3>`}
          <p class="s">${count(mods.length, 'mod')}${s.active ? ', <b class="mine">on now</b>' : ''}</p>
          <div class="row wrap"><button class="chip ${s.active ? '' : 'solid'}" data-use="${s.id}" ${s.active ? 'disabled' : ''}>Use</button><button class="chip" data-playset="${s.id}">${I.play}Play</button>
            <button class="chip" data-resave="${s.id}" ${s.active ? 'disabled' : ''} title="Replace its mods with the ones that are on now">Take current</button><button class="chip" data-rename="${s.id}">Rename</button>
            <button class="chip ${T.sure === s.id ? 'danger' : ''}" data-dropset="${s.id}">${T.sure === s.id ? 'Really delete?' : 'Delete'}</button></div></article>`;
            })
            .join('')}</div>`
        : quiet(state.mods.length ? 'No sets yet.' : 'Install some mods first, then save them as a set.')
    }`;
}

/* ---------------------------------------------------------------- Downloads */

function jobHtml(j) {
  const left = j.speed ? (j.total - j.done) / j.speed : 0;
  const time = left > 90 ? `${Math.round(left / 60)} min left` : left > 0 ? `${Math.ceil(left)} s left` : '';
  const line = {
    wait: 'Waiting for its turn',
    download: j.total ? [`${size(j.done)} of ${size(j.total)}`, j.speed && `${size(j.speed)}/s`, time].filter(Boolean).join(', ') : 'Asking GameBanana',
    unpack: 'Unpacking and checking',
    held: 'Ready. Installs itself once Deadlock is closed',
    choose: 'Waiting for your choice',
  }[j.step];
  return `<div data-k="${j.id}"><div class="cell own">${thumb(j.image)}<div class="grow"><div class="t clip">${esc(j.name || 'Mod')}</div><div class="s">${j.about ? `${esc(j.about)}. ` : ''}${line}</div>
      ${j.step === 'download' ? `<div class="track" role="progressbar" aria-label="Progress" aria-valuenow="${percent(j)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${percent(j)}%"></i></div>` : ''}</div>
      ${j.step === 'choose' ? '' : `<button class="chip" data-cancel="${j.id}">Cancel</button>`}</div>${j.step === 'choose' ? chooseHtml(j) : ''}</div>`;
}

function loadsHtml() {
  if (!state) return mineHtml();
  const { jobs, history } = state;
  return `<div class="tools" data-k="tools"><p class="lead grow">Two mods download at a time. Each is checked before it is installed.</p><button class="chip" data-do="add">Add from this PC</button></div>
    ${jobs.length ? `<section data-k="now"><h2>Now</h2><div class="cells">${jobs.map(jobHtml).join('')}</div></section>` : ''}
    ${
      history.length
        ? `<section data-k="past"><div class="row"><h2 class="grow">Finished</h2><button class="chip" data-do="forget">Clear list</button></div><div class="cells">${history
            .map(
              (h) => `<div class="cell own" data-k="${h.at}">${thumb(h.image)}<div class="grow"><div class="t clip">${esc(h.name || 'Mod')}</div>
            <div class="${h.error ? 'problem small' : 's'}">${h.error ? esc(h.error) : `${h.about ? `${esc(h.about)}. ` : ''}Installed ${date(h.at)}, ${size(h.size)}`}</div></div>
            ${h.error && h.mod ? `<button class="chip" data-retry="${h.mod}-${h.file}">Try again</button>` : ''}${h.mod ? `<button class="chip" data-mod="${h.mod}">Mod page</button>` : ''}</div>`
            )
            .join('')}</div></section>`
        : jobs.length
          ? ''
          : quiet('No downloads yet.', '<button class="chip solid" data-tab="find">Browse mods</button>')
    }`;
}

/* ----------------------------------------------------------------- Settings */

function moreHtml() {
  if (!state) return mineHtml();
  const used = state.mods.reduce((n, m) => n + m.size, 0);
  return `<div class="cells">
      ${row('Switch on new mods right away', 'They go to the top of the load order', `<input type="checkbox" class="switch" id="auto" aria-label="Switch on new mods right away" ${state.auto ? 'checked' : ''}>`)}
      ${row('Look for updates every day', state.checkedAt ? `Last checked ${date(state.checkedAt)}` : 'Not checked yet', `<input type="checkbox" class="switch" id="daily" aria-label="Look for updates every day" ${daily ? 'checked' : ''}>`)}
      ${row('Adult content', adult ? 'Shown, with an 18+ mark' : 'Left out of the lists', `<button class="chip ${T.sure === 'adult' ? 'danger' : ''}" data-do="adult">${adult ? 'Hide' : T.sure === 'adult' ? 'I am 18 or older' : 'Show'}</button>`)}</div>
    <div class="cells">
      ${row('Mod folder', `${size(used)} used${state.free ? `, ${size(state.free)} free on this drive` : ''}`, '<button class="chip" data-do="folder">Open folder</button>')}
      ${row('Remove all mods installed here', 'Also puts the game’s settings file back as it was. Mods of other managers stay', `<button class="chip ${T.sure === 'clear' ? 'danger' : ''}" data-do="clear" ${state.mods.length ? '' : 'disabled'}>${T.sure === 'clear' ? 'Really remove all?' : 'Remove all'}</button>`)}</div>
    <section><h2>Good to know</h2><div class="prose">
      <p><b>Vanilla</b> starts Deadlock without any mods. Mods of other managers are paused too. To pause only those, use the switch under Installed.</p>
      <p><b>Game updates</b> can switch mods off. Start Deadlock from this launcher and they are set up again.</p>
      <p><b>At your own risk.</b> Valve has no official rules for mods. Skins, sounds and HUD changes are only visible to you.</p></div></section>`;
}

/* ------------------------------------------------------------------- wiring */

function draw() {
  morph($('#head'), headHtml());
  morph($('#view'), { find: findHtml, mine: mineHtml, sets: setsHtml, loads: loadsHtml, more: moreHtml }[T.tab]());
  if ($('#view').dataset.tab !== T.tab) {
    $('#view').dataset.tab = T.tab;
    $('#view').scrollTop = 0;
  }
  if (T.mod) morph($('#mod'), modHtml());
}

function go(tab) {
  T.tab = tab;
  T.sure = '';
  Slop.set('tab', tab).catch(() => {});
  if (tab === 'find' && !T.list && !T.loading) find();
  else draw();
  if (tab === 'find') watchEnd();
  if (tab === 'mine') nameOthers();
}

/** Asks for a second click. True when this was it. */
function sure(what) {
  const yes = T.sure === what;
  T.sure = yes ? '' : what;
  if (!yes) draw();
  return yes;
}

async function update(m) {
  if (m.update.file) return act('install', m.mod, m.update.file, m.key, m.name);
  openMod(m.mod, m.key); // there are several, so the person chooses
}

const DO = {
  quiet: () => note(''),
  newSet: () => newSet(),
  close: () => $('#mod').close(),
  play: () => act('play', state.mode),
  again: () => find(),
  kept() {
    T.kept = !T.kept;
    draw();
    watchEnd();
  },
  check: () => check().then((n) => n === 0 && note('Everything is up to date.')),
  async updateAll() {
    const news = state.mods.filter((m) => m.update);
    for (const m of news.filter((x) => x.update.file)) await act('install', m.mod, m.update.file, m.key, m.name);
    const ask = news.filter((x) => !x.update.file);
    if (ask.length) note(`${count(ask.length, 'mod')} came in several new versions. Choose with its Update button.`);
  },
  allOn: () => act('set', shownMods().filter((m) => !m.gone).map((m) => m.key), true),
  allOff: () => act('set', shownMods().map((m) => m.key), false),
  async add() {
    if (await act('add')) go('loads');
  },
  forget: () => act('forgetHistory'),
  folder: () => act('folder'),
  clear: () => sure('clear') && act('clear'),
  adult() {
    if (!adult && !sure('adult')) return;
    adult = !adult;
    Slop.set('adult', adult).catch(() => {});
    find();
    findTop();
  },
  async dmm() {
    if (!(await Slop.start('Deadlock Mod Manager').catch(() => false))) note('Deadlock Mod Manager was not found in the start menu.');
  },
};

function move(key, where) {
  const keys = state.mods.map((m) => m.key);
  const i = keys.indexOf(key);
  keys.splice(i, 1);
  keys.splice(where === 'first' ? 0 : where === 'up' ? Math.max(0, i - 1) : i + 1, 0, key);
  return act('order', keys);
}

document.addEventListener('click', async (e) => {
  if (e.target === $('#mod')) return $('#mod').close(); // beside the sheet
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (T.sure && ![d.remove, d.dropset, d.do].includes(T.sure)) T.sure = '';
  if (d.tab) return go(d.tab);
  if (d.do) return DO[d.do]();
  if (d.mode) return act('mode', d.mode);
  if (d.url) return Slop.open(d.url).catch(() => {});
  if (d.quick) return quick(Number(d.quick));
  if (d.mod) return openMod(Number(d.mod));
  if (d.keep) {
    const id = Number(d.keep);
    const m = [...(T.list || []), ...T.top, ...(T.mod?.name ? [T.mod] : [])].find((x) => x.id === id);
    if (saved[id]) delete saved[id];
    else if (m) saved[id] = { id, name: m.name, by: m.by, kind: m.kind, img: m.img, likes: m.likes };
    Slop.set('saved', saved).catch(() => {});
    return draw();
  }
  if (d.shot) {
    T.shot = Number(d.shot);
    return draw();
  }
  if (d.file) {
    const replace = T.replace;
    T.replace = null;
    return act('install', T.mod.id, Number(d.file), replace, T.mod.name);
  }
  if (d.cancel) return act('cancel', d.cancel);
  if (d.choose) {
    const picks = [...b.closest('.choose').querySelectorAll('[data-pick]:checked')].map((x) => Number(x.dataset.pick));
    return picks.length ? act('choose', d.choose, picks) : note('Choose at least one.');
  }
  if (d.retry) return act('install', ...d.retry.split('-').map(Number));
  if (d.hero) {
    T.hero = T.hero === d.hero ? '' : d.hero;
    return find();
  }
  if (d.update) return update(state.mods.find((m) => m.key === d.update));
  if (d.swap) return openMod(state.mods.find((m) => m.key === d.swap).mod, d.swap);
  if (d.open) {
    T.open = T.open === d.open ? '' : d.open;
    T.files = null;
    draw();
    const key = T.open;
    const files = key && (await Slop.mods('files', key).catch(() => []));
    if (T.open === key) T.files = files;
    return draw();
  }
  if (d.move) return move(T.open, d.move);
  if (d.remove) return sure(d.remove) && act('remove', d.remove);
  if (d.use) return act('useSet', d.use);
  if (d.playset) {
    if (!state.sets.find((s) => s.id === d.playset).active) await act('useSet', d.playset);
    return $('#note').textContent ? null : act('play', 'mods');
  }
  if (d.resave) return act('saveSet', null, d.resave);
  if (d.dropset) return sure(d.dropset) && act('removeSet', d.dropset);
  if (d.rename) {
    T.renaming = d.rename;
    draw();
    $('#rename').select();
  }
});

document.addEventListener('change', (e) => {
  const { id, value, checked, dataset } = e.target;
  if (id === 'kind') {
    T.kind = value;
    T.hero = '';
    find();
  } else if (id === 'sort') {
    T.sort = value;
    find();
  } else if (id === 'show' || id === 'by') {
    T[id] = value;
    draw();
  } else if (id === 'auto') act('auto', checked);
  else if (id === 'others') act('loadOthers', checked);
  else if (id === 'daily') {
    daily = checked;
    Slop.set('daily', daily).catch(() => {});
  } else if (id === 'label') act('rename', dataset.key, value);
  else if (dataset.switch) act('set', dataset.switch, checked);
});
/* Enter in a field does what its button does. A page in a sandbox has no forms. */
async function newSet() {
  const input = $('#setname');
  if (await act('saveSet', input.value)) input.value = '';
}
document.addEventListener('focusout', (e) => {
  if (e.target.id !== 'rename' || !T.renaming) return;
  const { value, dataset } = e.target;
  T.renaming = '';
  // Later, because drawing removes the field that is just losing the focus.
  setTimeout(() => (value.trim() ? act('saveSet', value, dataset.set) : draw()));
});
document.addEventListener('keydown', (e) => {
  const { id } = e.target;
  if (e.key === 'Escape' && T.renaming) {
    T.renaming = '';
    draw();
  }
  if (e.key !== 'Enter') return;
  if (id === 'label' || id === 'rename') e.target.blur();
  if (id === 'setname') newSet();
});
let typing;
document.addEventListener('input', (e) => {
  const { id, value } = e.target;
  if (id === 'find') {
    T.find = value;
    draw();
  }
  if (id !== 'q') return;
  T.q = value;
  T.kept = false;
  clearTimeout(typing);
  const link = /gamebanana\.com\/mods\/(\d+)/.exec(value);
  if (!link) return void (typing = setTimeout(find, 350));
  T.q = e.target.value = '';
  openMod(Number(link[1]));
});
$('#mod').addEventListener('close', () => {
  T.mod = T.replace = null;
  $('#mod').replaceChildren();
});

/* Dragging a mod to another place in the load order. */
document.addEventListener('pointerdown', (e) => {
  const grip = e.target.closest('[data-grip]');
  if (!grip || e.button) return;
  e.preventDefault();
  const row = grip.closest('.mine-row');
  const rows = [...row.parentNode.children];
  const from = rows.indexOf(row);
  const boxes = rows.map((r) => r.getBoundingClientRect());
  const view = $('#view');
  const y0 = e.clientY + view.scrollTop;
  let to = from;
  grip.setPointerCapture(e.pointerId);
  row.classList.add('drag');
  clearTimeout(timer); // nothing may be redrawn meanwhile
  const onMove = (ev) => {
    const edge = view.getBoundingClientRect();
    if (ev.clientY < edge.top + 50) view.scrollTop -= 14;
    if (ev.clientY > edge.bottom - 50) view.scrollTop += 14;
    const dy = ev.clientY + view.scrollTop - y0;
    const mid = boxes[from].top + boxes[from].height / 2 + dy;
    to = boxes.filter((b, i) => i !== from && b.top + b.height / 2 < mid).length;
    rows.forEach((r, i) => {
      const shift = i === from ? dy : i > from && i <= to ? -boxes[from].height : i < from && i >= to ? boxes[from].height : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const onEnd = (ev) => {
    grip.removeEventListener('pointermove', onMove);
    grip.removeEventListener('pointerup', onEnd);
    grip.removeEventListener('pointercancel', onEnd);
    row.classList.remove('drag');
    for (const r of rows) r.style.transform = '';
    if (ev.type === 'pointercancel' || to === from) return refresh();
    const [m] = state.mods.splice(from, 1); // shown at its new place at once
    state.mods.splice(to, 0, m);
    draw();
    act('order', state.mods.map((x) => x.key));
  };
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', onEnd);
  grip.addEventListener('pointercancel', onEnd);
});

(async () => {
  const [tab, keep, known, day, icons, grown] = await Promise.all(['tab', 'saved', 'names', 'daily', 'heroes', 'adult'].map((k) => Slop.get(k)));
  saved = keep || {};
  names = known || {};
  daily = day !== false;
  adult = grown === true;
  // Version 1.0.0 kept the heroes without their pictures.
  const fresh = icons?.list?.length && icons.list.every((h) => h[2]);
  heroes = fresh ? icons.list : [];
  T.tab = Object.hasOwn(TABS, tab || '') ? tab : 'find';
  refresh().then(() => {
    if (T.tab === 'mine') nameOthers();
    if (daily && state?.mods.length && Date.now() - state.checkedAt > 86400e3) check();
  });
  onShow(() => state && refresh());
  find();
  findTop();
  if (fresh && Date.now() - icons.at < 7 * 86400e3) return;
  const list = await Slop.json(`${API}/Mod/Categories?_idCategoryRow=${SKINS}&_sSort=a_to_z&_bShowEmpty=false`).catch(() => null);
  if (!list) return;
  heroes = list.map((c) => [String(c._idRow), c._sName, c._sIconUrl]);
  Slop.set('heroes', { at: Date.now(), list: heroes }).catch(() => {});
  draw();
})();
