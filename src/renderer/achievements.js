'use strict';
/** Achievements: the section on a game's page, the unlock banner and the overview in Stats. */

const TROPHY =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4h8v5.5a4 4 0 0 1-8 0zM8 5.5H4.5V7A3.5 3.5 0 0 0 8 10.5M16 5.5h3.5V7a3.5 3.5 0 0 1-3.5 3.5M12 13.5V17M8.5 20h7M10 20c0-1.8.7-3 2-3s2 1.2 2 3"/></svg>';
const LOCK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="10.5" width="13" height="9.5" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>';
const ACH_FILTERS = { all: 'All', got: 'Unlocked', open: 'Locked' };
const ACH_FIRST = 5; // rows before "Show all"

const achIcon = (a) => (a.icon ? `<img src="${esc(a.icon)}" alt="" loading="lazy" draggable="false">` : TROPHY);
const fmtShare = (pct) => `${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%`;
/** Steam has no date for some very old unlocks; those carry a 1. */
const unlockedOn = (at) => (at > 1 ? new Date(at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Unlocked');

/**
 * Which rows to show, in which order. Decided when the page opens or the filter
 * changes, not on every render: a row must not jump away while it is ticked.
 */
function achOrder(items, filter) {
  const rank = (a) => (a.at ? 0 : a.custom ? 1 : a.hidden ? 3 : 2);
  return items
    .filter((a) => filter === 'all' || !!a.at === (filter === 'got'))
    .sort((a, b) => rank(a) - rank(b) || (a.at && b.at ? b.at - a.at : 0) || (b.pct || 0) - (a.pct || 0))
    .map((a) => a.id);
}

/** Loads the full list for the open page when it is missing or out of date. */
async function loadAchievements(id, d) {
  d.achFor = S.games;
  const data = await call('getAchievements', id).catch(() => null);
  if (!data || S.detail !== d) return;
  if (!d.ach) Object.assign(d, { achFilter: 'all', achShown: new Set(), achAll: false });
  d.ach = data;
  const known = new Set(data.items.map((a) => a.id));
  const listed = new Set(d.achIds || []);
  // Newly loaded lists are sorted from scratch, single new rows are added on top.
  if (!d.achIds || Math.abs(known.size - (d.achSize || 0)) > 1) d.achIds = achOrder(data.items, d.achFilter);
  else d.achIds = [...data.items.filter((a) => a.custom && !listed.has(a.id) && d.achFilter === 'all').map((a) => a.id), ...d.achIds.filter((x) => known.has(x))];
  d.achSize = known.size;
  render();
}

function achRow(a, d) {
  const secret = a.hidden && !a.at && !d.achShown.has(a.id);
  const note = a.at ? unlockedOn(a.at) : a.pct != null ? `<span title="${fmtShare(a.pct)} of players on Steam have this">${fmtShare(a.pct)}</span>` : '';
  const action = secret
    ? `<button class="chip" data-ach="show" data-id="${esc(a.id)}">Reveal</button>`
    : a.mine
      ? `<button class="ach-tick" data-ach="tick" data-id="${esc(a.id)}" aria-pressed="${!!a.at}" aria-label="${a.at ? 'Lock' : 'Unlock'} ${esc(a.name)}" title="${a.at ? 'Mark as not unlocked' : 'Mark as unlocked'}">${I.check}</button>`
      : '';
  return `<div class="cell ach ${a.at ? 'got' : ''} ${d.achFresh?.has(a.id) ? 'fresh' : ''}" data-key="a-${esc(a.id)}">
    <span class="ach-art">${secret ? LOCK : achIcon(a)}</span>
    <div class="grow"><div class="t">${secret ? 'Hidden achievement' : esc(a.name)}</div>${secret ? '<div class="s">May give away the story</div>' : a.desc ? `<div class="s">${esc(a.desc)}</div>` : ''}</div>
    <span class="ach-note">${note}</span>${action}
    ${a.custom ? `<button class="mini show" data-ach="remove" data-id="${esc(a.id)}" title="Remove" aria-label="Remove ${esc(a.name)}">${I.trash}</button>` : ''}</div>`;
}

function achievementsHtml(g, d) {
  // Loading data belongs to showing it, so the rest of the app need not know when to ask.
  if (d.achFor !== S.games && (!d.ach || d.ach.loading || d.ach.rev !== g.achievements.rev)) loadAchievements(g.id, d);
  const add = `<button class="chip" data-ach="add" data-key="add">${I.plus}Add your own</button>`;
  const wrap = (aside, body) =>
    `<section class="group" data-key="achievements"><div class="group-head"><h2>Achievements</h2>${aside}</div>${body}</section>`;
  if (!d.ach || (!d.ach.items.length && d.ach.loading))
    return wrap('', `<div class="cells" data-key="wait"><div class="cell quiet"><span class="spinner"></span>Loading achievements</div></div>`);
  if (!d.ach.items.length) {
    const why = !S.settings.autoFetchCovers
      ? 'Turn on “Look up games online” in Settings to load this game’s achievements, or make up your own.'
      : g.steam || g.info
        ? 'Steam lists no achievements for this game. You can make up your own, like finishing it without dying.'
        : 'This game was not found on Steam, so there is no list to load. You can make up your own.';
    return wrap('', `<p class="hint" data-key="none">${why}</p><div class="ach-foot" data-key="foot">${add}</div>`);
  }
  const { got, total, items } = d.ach;
  const byKey = new Map(items.map((a) => [a.id, a]));
  const all = d.achIds.map((x) => byKey.get(x)).filter(Boolean);
  const rows = d.achAll ? all : all.slice(0, ACH_FIRST);
  const secrets = rows.filter((a) => a.hidden && !a.at && !d.achShown.has(a.id)).length;
  const mine = items.some((a) => a.mine && !a.custom);
  return wrap(
    `<span class="aside">${got === total ? 'All ' : `${got} of `}${total}</span>`,
    `<div class="ach-bar ${got === total ? 'full' : ''}" data-key="bar" role="img" aria-label="${got} of ${total} unlocked"><i style="width:${((got / total) * 100).toFixed(2)}%"></i></div>
    ${mine && !got ? '<p class="hint" data-key="how">This game does not report its achievements, so tick them off yourself as you earn them.</p>' : ''}
    ${g.steam && !got ? '<p class="hint" data-key="how">Unlocks from Steam show up here on their own.</p>' : ''}
    ${d.achAll ? `<div class="ach-filter" data-key="filter">${segHtml(ACH_FILTERS, d.achFilter, 'data-ach="filter" data-id', 'Show')}</div>` : ''}
    <div class="cells achs" data-key="list">${rows.map((a) => achRow(a, d)).join('') || `<div class="cell quiet" data-key="empty">${d.achFilter === 'got' ? 'Nothing unlocked yet.' : 'Nothing left to unlock.'}</div>`}</div>
    <div class="ach-foot" data-key="foot">
      ${total > ACH_FIRST ? `<button class="chip" data-ach="all" data-key="all">${d.achAll ? 'Show less' : `Show all ${total}`}</button>` : ''}
      ${secrets > 1 ? `<button class="chip" data-ach="show-all" data-key="show-all">Reveal ${secrets} hidden</button>` : ''}
      ${add}</div>`
  );
}

/* ================================================================ unlocking */

/** A burst from the icon, and light running over the row. Kept in the state, since every render resets classes. */
function celebrate(ids) {
  const d = S.detail;
  if (!d?.ach || reducedMotion.matches) return;
  d.achFresh = new Set(ids);
  render();
  clearTimeout(d.achTimer);
  d.achTimer = setTimeout(() => {
    d.achFresh = null;
    if (S.detail === d) render();
  }, 1200);
}

function banner(g, title, a) {
  const el = document.createElement('button');
  el.className = 'toast trophy';
  el.dataset.glass = 'thick';
  el.innerHTML = `<span class="ach-art">${a?.icon ? achIcon(a) : TROPHY}</span>
    <span class="grow"><span class="s">${esc(title)}</span><span class="t">${esc(a ? a.name : g.name)}</span></span>
    ${a?.pct != null ? `<span class="ach-note">${fmtShare(a.pct)}<br>of players</span>` : ''}`;
  $('#toasts').appendChild(el);
  Glass.scan();
  Glass.materialize(el);
  const away = () => leave(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px) scale(0.94)' }]);
  el.onclick = () => {
    away();
    openDetail(g.id);
  };
  setTimeout(away, 6000);
}

// Unlocks usually happen while a game covers the launcher: keep them until it is looked at.
let unlockedWaiting = [];
function showUnlocked() {
  if (document.hidden || !document.hasFocus()) return;
  const list = unlockedWaiting;
  unlockedWaiting = [];
  for (const { id, items } of list) {
    const g = byId(id);
    if (!g) continue;
    const { got, total } = g.achievements;
    if (got === total) banner(g, `All ${total} achievements unlocked`);
    else if (items.length > 2) banner(g, `${items.length} new achievements in ${g.name}`, items.at(-1));
    else items.forEach((a) => banner(g, `Unlocked in ${g.name}`, a));
    if (S.selected === id) celebrate(items.map((a) => a.id));
  }
}
window.slop.onUnlocked((u) => {
  const same = unlockedWaiting.find((x) => x.id === u.id);
  if (same) same.items.push(...u.items);
  else unlockedWaiting.push(u);
  setTimeout(showUnlocked, 300); // after the state that contains them
});
window.addEventListener('focus', () => setTimeout(showUnlocked, 400));

function addAchievementModal(id) {
  const m = modal(
    `<div class="modal-head"><h3 class="clip">Your own achievement</h3><button class="mini show" data-close aria-label="Close">${I.x}</button></div>
     <div class="modal-body"><input class="field" id="ach-name" maxlength="80" placeholder="Name, like No deaths" aria-label="Name">
       <input class="field" id="ach-desc" maxlength="200" placeholder="What it takes (optional)" aria-label="What it takes" style="margin-top:10px"></div>
     <div class="modal-foot"><button class="chip big" data-close>Cancel</button><button class="chip big solid" id="ach-ok">Add</button></div>`
  );
  const name = $('#ach-name', m.el);
  const desc = $('#ach-desc', m.el);
  const add = async () => {
    if (!name.value.trim()) return name.focus();
    await call('addAchievement', id, name.value, desc.value);
    m.close();
  };
  $('#ach-ok', m.el).onclick = () => add().catch(() => {});
  onEnter(name, () => add().catch(() => {}));
  onEnter(desc, () => add().catch(() => {}));
  name.focus();
}

const ACH_ACTIONS = {
  async tick(d, achId) {
    const a = d.ach.items.find((x) => x.id === achId);
    const on = !a.at;
    await call('setAchievement', d.id, achId, on);
    a.at = on ? Date.now() : null;
    d.ach.got += on ? 1 : -1;
    if (!on) return;
    celebrate([achId]);
    if (d.ach.got === d.ach.total && d.ach.total > 1) banner(byId(d.id), `All ${d.ach.total} achievements unlocked`);
  },
  show: (d, achId) => d.achShown.add(achId),
  'show-all': (d) => d.ach.items.forEach((a) => a.hidden && d.achShown.add(a.id)),
  all(d) {
    d.achAll = !d.achAll;
    if (!d.achAll) ACH_ACTIONS.filter(d, 'all');
  },
  filter(d, filter) {
    d.achFilter = filter;
    d.achIds = achOrder(d.ach.items, filter);
  },
  add: (d) => addAchievementModal(d.id),
  async remove(d, achId) {
    const a = d.ach.items.find((x) => x.id === achId);
    const ok = await confirmModal('Remove achievement', `<p style="margin:0">Remove “${esc(a.name)}”? You made this one yourself, so it cannot be loaded again.</p>`, 'Remove', true);
    if (ok) await call('removeAchievement', d.id, achId);
  },
};
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-ach]');
  const d = S.detail;
  if (!b || !d?.ach) return;
  try {
    await ACH_ACTIONS[b.dataset.ach](d, b.dataset.id);
    if (S.detail === d) render();
  } catch {
    /* errors are toasted in call() */
  }
});

/* ==================================================================== stats */
function achievementStatsHtml(active) {
  const list = active.map((g) => ({ g, ...g.achievements })).filter((x) => x.got);
  if (!list.length) return '';
  const got = list.reduce((n, x) => n + x.got, 0);
  const full = list.filter((x) => x.got === x.total).length;
  const near = list.filter((x) => x.got < x.total).sort((a, b) => b.got / b.total - a.got / a.total || b.got - a.got).slice(0, 5);
  return `<section class="group" data-key="ach-recent"><div class="group-head"><h2>Latest achievements</h2><span class="aside">${plural(got, 'unlocked', 'unlocked')}</span></div>
      <div class="cells">${S.recentUnlocks
        .map(
          (a) => `<button class="cell link ach got" data-open="${a.g}" data-key="u-${a.g}-${esc(a.id)}"><span class="ach-art">${achIcon(a)}</span>
          <span class="grow"><span class="t clip">${esc(a.name)}</span><span class="s clip">${esc(nameOf(a.g))}</span></span>
          <span class="ach-note">${unlockedOn(a.at)}</span></button>`
        )
        .join('')}</div></section>
    ${
      near.length
        ? `<section class="group" data-key="ach-near"><div class="group-head"><h2>Closest to complete</h2>${full ? `<span class="aside">${plural(full, 'game')} complete</span>` : ''}</div>
      ${rankHtml(near.map((x) => ({ id: x.g.id, name: x.g.name, value: (x.got / x.total) * 100, label: `${Math.floor((x.got / x.total) * 100)}%`, sub: `${x.got} of ${x.total} achievements` })), 'rank-ach', 100)}</section>`
        : ''
    }`;
}
