'use strict';
/**
 * The bridge between an extension and the launcher. Loaded by every extension
 * from slopext://kit/kit.js.
 *
 *   await Slop.json(url)          read an address from the extension's "connect" list
 *   await Slop.get(key)           something saved earlier, or null
 *   await Slop.set(key, value)    save it; null deletes
 *   await Slop.open(url)          open an address from "links" in the browser
 *   await Slop.start(name)        start a program from "programs"; false when it is not installed
 *   await Slop.mods(what, ...)    manage mods, see modWays in main.js
 *   Slop.show('page' | 'game')    go to the extension's own page, or to that of its game
 */
const Slop = (() => {
  let n = 0;
  const waiting = new Map();
  const post = (m) => parent.postMessage({ slop: 1, ...m }, '*');
  const ask = (method, ...args) =>
    new Promise((resolve, reject) => {
      waiting.set(++n, { resolve, reject });
      post({ id: n, method, args });
    });

  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data?.slop) return;
    const { id, theme, result, error } = e.data;
    for (const [k, v] of Object.entries(theme || {})) document.documentElement.style.setProperty(k, v);
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    if (error) w.reject(new Error(error));
    else w.resolve(result);
  });
  // On a game's page there is no scroll bar: the launcher makes the frame as tall as its content.
  // A page of its own fills the window and scrolls by itself. It has <html class="full">.
  addEventListener('DOMContentLoaded', () => {
    if (!document.documentElement.classList.contains('full')) new ResizeObserver(() => post({ height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(document.body);
    post({ ready: true });
  });
  addEventListener('keydown', (e) => e.key === 'Escape' && !e.defaultPrevented && post({ key: 'Escape' }));

  return {
    fetch: (url) => ask('fetch', url),
    async json(url) {
      const { status, text } = await ask('fetch', url);
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (status !== 200 || data === null) throw Object.assign(new Error(`HTTP ${status}`), { status, text });
      return data;
    },
    get: (key) => ask('get', key),
    set: (key, value) => ask('set', key, value),
    open: (url) => ask('open', url),
    start: (name) => ask('start', name),
    show: (where) => post({ show: where }),
    mods: (what, ...args) => ask('mods', what, ...args),
  };
})();
