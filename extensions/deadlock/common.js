'use strict';
/** Shared by the overview on the game's page and the manager. */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = (n) => (n || 0).toLocaleString('en');
const size = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 1024 ** 2 ? `${Math.round(b / 1024 ** 2)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
const date = (t) => new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' });
const count = (n, one) => `${num(n)} ${one}${n === 1 ? '' : 's'}`;
const thumb = (src) => (src ? `<img src="${esc(src)}" alt="" loading="lazy" draggable="false">` : '<span class="noimg"></span>');

/** Changes what differs and leaves the rest, so pictures don't flicker and the keyboard stays where it is. data-k names a node. */
function morph(el, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  sync(el, t.content);
}
function sync(old, next) {
  const named = new Map([...old.children].filter((c) => c.dataset.k).map((c) => [c.dataset.k, c]));
  let at = old.firstChild;
  for (const n of [...next.childNodes]) {
    const k = n.dataset?.k;
    const m = k ? named.get(k) : at && !at.dataset?.k ? at : null;
    if (!m || m.nodeName !== n.nodeName) {
      old.insertBefore(n, at);
      continue;
    }
    if (m === at) at = at.nextSibling;
    else old.insertBefore(m, at);
    if (m.nodeType !== 1) {
      if (m.nodeValue !== n.nodeValue) m.nodeValue = n.nodeValue;
      continue;
    }
    for (const a of [...m.attributes]) if (!n.hasAttribute(a.name) && !(a.name === 'open' && m.nodeName === 'DETAILS')) m.removeAttribute(a.name);
    for (const a of n.attributes) if (m.getAttribute(a.name) !== a.value) m.setAttribute(a.name, a.value);
    sync(m, n);
    if (m.nodeName === 'SELECT') m.value = n.dataset.value;
    else if (m.type === 'checkbox') {
      if (m.dataset.pick === undefined) m.checked = n.hasAttribute('checked');
    } else if (m.nodeName === 'INPUT' && document.activeElement !== m) m.value = n.getAttribute('value') || '';
  }
  while (at) {
    const gone = at;
    at = at.nextSibling;
    gone.remove();
  }
}
const options = (list) => list.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
/** A list to choose from. morph() sets the value, so it is written once here. */
const select = (id, label, value, inner) => `<select class="select" id="${id}" aria-label="${label}" data-value="${esc(value)}">${inner.replace(`value="${esc(value)}"`, '$& selected')}</select>`;

const modeHtml = (mode) => `<div class="seg" role="group" aria-label="How to play">
  ${[
    ['mods', 'With mods'],
    ['vanilla', 'Vanilla'],
  ]
    .map(([k, v]) => `<button class="${mode === k ? 'on' : ''}" aria-pressed="${mode === k}" data-mode="${k}">${v}</button>`)
    .join('')}</div>`;

/** How many mods of other managers load. Launchers before 1.7 cannot switch them off and do not say. */
const othersIn = (state) => (state.withOthers === false ? 0 : state.others.length);

/** Runs fn each time the page comes into view: the launcher keeps it loaded behind others. */
const onShow = (fn) => new IntersectionObserver((e) => e.at(-1).isIntersecting && fn()).observe(document.body);

// A picture that does not exist leaves an empty place, not a broken one.
document.addEventListener('error', (e) => e.target.matches?.('img') && (e.target.style.visibility = 'hidden'), true);
