'use strict';
/**
 * Extensions: the page to add and remove them, and their place on a game's page.
 * An extension runs in a sandboxed frame. It talks to the launcher only through
 * the messages handled here, which main.js checks against its list of permissions.
 */

const extOf = (id) => S.extensions.find((x) => x.id === id);
const extBusy = new Map(); // id -> what is happening to it
let extLooking = false;
let extProblem = '';

/** The extension made for a game, installed or not. */
function extensionFor(g) {
  const appid = g.steam?.appid || g.info?.appid;
  return appid ? S.extensions.find((x) => x.appids?.includes(appid)) : null;
}
const gameFor = (x) => S.games.find((g) => !g.missing && extensionFor(g)?.id === x.id);

/* ------------------------------------------------------------ on a game page */

function extensionHtml(g) {
  const x = extensionFor(g);
  if (!x) return '';
  if (!x.installed) {
    if (!x.fits || localStorage.getItem(`ext-no-${x.id}`)) return '';
    return `<div class="cells" data-key="ext-offer"><div class="cell"><span class="ext-mark">${I.puzzle}</span>
      <div class="grow"><div class="t">${esc(x.name)} extension</div><div class="s">${esc(x.description)}</div></div>
      ${extButton(x)}
      <button class="mini show" data-ext="dismiss" data-id="${x.id}" title="Don’t suggest this again" aria-label="Don’t suggest this again">${I.x}</button></div></div>`;
  }
  // The version in the address loads the page afresh after an update.
  return `<section class="group ext" data-key="ext-${x.id}">
    <div class="group-head"><h2>${esc(x.page?.label || x.name)}</h2>${x.update ? `<button class="chip tinted" data-ext="install" data-id="${x.id}">Update extension</button>` : ''}</div>
    <iframe class="ext-frame" data-key="frame-${x.id}-${x.version}" data-frame="${x.id}" sandbox="allow-scripts" src="slopext://${x.id}/index.html?v=${x.version}" title="${esc(x.name)} extension"></iframe>
  </section>`;
}

/* -------------------------------------------------------------- its own page */

const extPages = () => S.extensions.filter((x) => x.installed && x.page && gameFor(x));

/** The page an extension has in the sidebar, by the name of the view ("x:<id>"). */
function extPageOf(view) {
  const x = view.startsWith('x:') && extPages().find((p) => `x:${p.id}` === view);
  return x && { label: x.page.label, icon: I.box, game: gameFor(x), html: () => `<iframe class="ext-page" data-key="page-${x.id}-${x.version}" data-frame="${x.id}" sandbox="allow-scripts" src="slopext://${x.id}/${x.page.file}?v=${x.version}" title="${esc(x.page.label)}"></iframe>` };
}

/* ----------------------------------------------------------- extensions page */

function extButton(x) {
  const busy = extBusy.get(x.id);
  if (busy) return `<span class="ext-busy"><span class="spinner"></span>${busy}</span>`;
  if (!x.installed) return x.fits ? `<button class="chip tinted" data-ext="install" data-id="${x.id}">Install</button>` : '<span class="s">Needs a newer launcher</span>';
  return x.update ? `<button class="chip tinted" data-ext="install" data-id="${x.id}">Update to ${esc(x.update.version)}</button>` : '';
}

function extensionsHtml() {
  const row = (x) => {
    const g = gameFor(x);
    const size = `${Math.max(1, Math.round(x.size / 1024))} KB`;
    return `<div class="panel ext-row" data-key="x-${x.id}">
      ${g?.coverUrl ? `<img class="ext-cover" src="${esc(g.coverUrl)}" alt="" draggable="false">` : `<span class="ext-cover none">${I.puzzle}</span>`}
      <div class="grow"><h3>${esc(x.name)}</h3><p>${esc(x.description)}</p>
        <div class="s">Version ${esc(x.version)}, ${size}${g ? '' : `. ${esc(x.game || x.name)} is not in your library, so there is no page to show it on.`}</div>
        <div class="ext-tools">${extButton(x)}
          ${extPageOf(`x:${x.id}`) ? `<button class="chip tinted" data-view="x:${x.id}">Open ${esc(x.page.label)}</button>` : ''}
          ${x.installed && g ? `<button class="chip" data-open="${g.id}">Open ${esc(g.name)}</button>` : ''}
          <button class="chip" data-ext="access" data-id="${x.id}">What it can access</button>
          ${x.installed && !extBusy.has(x.id) ? `<button class="chip" data-ext="remove" data-id="${x.id}">Remove</button>` : ''}</div></div></div>`;
  };
  const mine = S.extensions.filter((x) => x.installed);
  const more = S.extensions.filter((x) => !x.installed);
  const block = (key, title, list) => (list.length ? `<section class="group" data-key="${key}"><h2>${title}</h2><div class="ext-list">${list.map(row).join('')}</div></section>` : '');
  return `<header class="page-head" data-key="head"><h1>Extensions</h1>
    <button class="chip" data-ext="look" ${extLooking ? 'disabled' : ''}>${extLooking ? '<span class="spinner"></span>Looking' : 'Check for new ones'}</button></header>
  <div class="insights" data-key="extensions">
    <p class="hint">Extensions add something extra to one game. They are downloaded only when you install them.</p>
    ${extProblem ? `<p class="hint ext-problem" role="alert">${esc(extProblem)}</p>` : ''}
    ${block('mine', 'Installed', mine)}${block('more', 'Available', more)}
    ${!S.extensions.length && !extLooking ? '<div class="nothing">No extensions loaded yet. Choose “Check for new ones” to get the list.</div>' : ''}
  </div>`;
}

/** The answer to "Check for new ones". GitHub hands out the old list for up to five minutes after a change. */
function whatIsNew(list, known) {
  const names = (some) => some.map((x) => x.name).join(', ');
  const updates = list.filter((x) => x.update);
  const added = list.filter((x) => !known.has(x.id));
  if (updates.length) return `Update available: ${names(updates)}`;
  if (added.length) return `New: ${names(added)}`;
  return 'Nothing new. A fresh update can take a few minutes to show up.';
}

async function lookForExtensions(asked = false) {
  if (extLooking || (!asked && !S.settings.autoFetchCovers)) return;
  extLooking = true;
  extProblem = '';
  if (asked) render();
  const known = new Set(S.extensions.map((x) => x.id));
  try {
    const list = await window.slop.call('refreshExtensions');
    if (asked) toast(whatIsNew(list, known));
  } catch {
    extProblem = 'The list of extensions could not be loaded. Check your internet connection and try again.';
  }
  extLooking = false;
  if (S.view === 'extensions') render();
}

/** What an extension may do, in words. */
function accessHtml(x) {
  const hosts = (list) => [...new Set((list || []).map((u) => new URL(u).hostname))].map((h) => `<b>${esc(h)}</b>`).join(', ');
  const line = (icon, t, s) => `<div class="cell"><span class="ext-mark">${icon}</span><div class="grow"><div class="t">${t}</div><div class="s">${s}</div></div></div>`;
  return `<div class="cells">
    ${x.connect?.length ? line(I.refresh, 'Loads data from', hosts(x.connect)) : ''}
    ${x.images?.length ? line(I.image, 'Shows pictures from', hosts(x.images)) : ''}
    ${x.links?.length ? line(I.ext, 'Can open in your browser', hosts(x.links)) : ''}
    ${x.programs?.length ? line(I.play, 'Can start', x.programs.map((p) => `<b>${esc(p)}</b>`).join(', ')) : ''}
    ${x.mods ? line(I.folder, 'Manages mods for Deadlock', 'Downloads them from <b>gamebanana.com</b> into a folder of their own inside the game, and adds a line to <b>gameinfo.gi</b> so the game loads them. Playing without mods also pauses the line of other mod managers there. Their files and those of the game stay as they are') : ''}
    ${line(I.save, 'Saves its own data', `Deleted when you remove it${x.mods ? ', together with the mods it installed' : ''}`)}
  </div>
  <p class="hint">It cannot see your ${x.mods ? 'other ' : ''}files, your library, your other games or your settings.</p>`;
}

/* ------------------------------------------------------------------ actions */

const EXT_ACTIONS = {
  look: () => lookForExtensions(true),
  dismiss(x) {
    localStorage.setItem(`ext-no-${x.id}`, '1');
    render();
    toast('You can still find it under Extensions');
  },
  access(x) {
    modal(`<div class="modal-head"><h3>${esc(x.name)} extension</h3><button class="mini show" data-close aria-label="Close">${I.x}</button></div>
      <div class="modal-body ext-access">${accessHtml(x)}</div>`);
  },
  async install(x) {
    const next = x.update || x;
    const ok = await confirmModal(`${x.installed ? 'Update' : 'Install'} ${x.name} extension?`, `<div class="ext-access">${accessHtml(next)}</div>`, x.installed ? 'Update' : 'Install');
    if (!ok) return;
    extBusy.set(x.id, x.installed ? 'Updating' : 'Installing');
    render();
    try {
      await call('installExtension', x.id);
      toast(`${x.name} extension ${x.installed ? 'updated' : 'installed'}`);
    } finally {
      extBusy.delete(x.id);
      render();
    }
  },
  async remove(x) {
    const ok = await confirmModal(`Remove ${x.name} extension?`, '<p style="margin:0">Everything it has saved is deleted too, ' + (x.mods ? 'including the mods it installed. The game loads as it did before.' : 'such as an account you connected. The game itself is not touched.') + '</p>', 'Remove', true);
    if (ok) await call('removeExtension', x.id);
  },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ext]');
  if (b) Promise.resolve(EXT_ACTIONS[b.dataset.ext](extOf(b.dataset.id))).catch(() => {}); // call() has shown the error
});

/* ------------------------------------------------------------------- bridge */

const frameOf = (source) => [...document.querySelectorAll('iframe[data-frame]')].find((f) => f.contentWindow === source);
const extTheme = () => ({ '--tint': document.documentElement.style.getPropertyValue('--tint') });

window.addEventListener('message', async (e) => {
  const frame = e.data?.slop && frameOf(e.source);
  if (!frame) return;
  const { id, method, args, height, ready, key, show } = e.data;
  const reply = (m) => e.source.postMessage({ slop: 1, ...m }, '*'); // a sandboxed page has no origin to name
  if (ready) reply({ theme: extTheme() });
  // Zero means the page is hidden, not empty.
  if (height > 0 && frame.className === 'ext-frame') frame.style.height = `${Math.min(height, 20000)}px`;
  if (key === 'Escape' && S.selected && !$('.overlay, .menu')) ACTIONS.back();
  if (show && navigator.userActivation.isActive) {
    const x = extOf(frame.dataset.frame);
    if (show === 'page' && x.page) showView(`x:${x.id}`);
    if (show === 'game' && gameFor(x)) openDetail(gameFor(x).id);
  }
  if (!method) return;
  try {
    // Leaving the launcher and changing mods need a click, so a page cannot do it by itself.
    if ((method === 'open' || method === 'start' || (method === 'mods' && !['state', 'files', 'check', 'order'].includes(args?.[0]))) && !navigator.userActivation.isActive) throw new Error('Needs a click');
    reply({ id, result: await window.slop.call('askExtension', frame.dataset.frame, method, ...(Array.isArray(args) ? args : [])) });
  } catch (err) {
    reply({ id, error: String(err.message || err).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '') });
  }
});

// The accent colour follows the artwork; pass it on when it changes.
let sentTint = '';
new MutationObserver(() => {
  const theme = extTheme();
  if (theme['--tint'] === sentTint) return;
  sentTint = theme['--tint'];
  for (const f of document.querySelectorAll('iframe[data-frame]')) f.contentWindow?.postMessage({ slop: 1, theme }, '*');
}).observe(document.documentElement, { attributeFilter: ['style'] });
