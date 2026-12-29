/**
 * Extensions: optional additions for single games, downloaded from this
 * project's own repository.
 *
 * An extension is a small web page shown on the page of its game, and if it wants
 * a second one with an entry of its own in the sidebar. Both run in a
 * sandboxed frame without access to the launcher, the PC or the network. All it
 * can do is ask for the few things in this file, and each request is checked
 * against the list in its catalogue entry, which people see before installing.
 */
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const Store = require('./store');
const { APPID: MOD_GAME } = require('./mods');

const API = 2; // what this launcher offers; an extension names the version it needs. 2 added mods and pages
const SOURCE = 'https://raw.githubusercontent.com/ydavinci/slop-launcher/main/extensions/';
const DAY = 86400e3;
const MAX_ANSWER = 16 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024;
const MAX_DATA = 8 * 1024 * 1024;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const ID = /^[a-z][a-z0-9-]{1,30}$/;
const FILE = /^[\w-]+\.(html|js|css|json|svg|png)$/;

const isPrefix = (u) => typeof u === 'string' && /^https:\/\/[\w.-]+\//.test(u) && !/[\s;,'"]/.test(u) && new URL(u).href === u;
const listOf = (v, ok) => v === undefined || (Array.isArray(v) && v.every(ok));

/** Throws when a catalogue entry is not something we want to run. */
function checkEntry(e) {
  const ok =
    e &&
    ID.test(e.id) &&
    e.id !== 'kit' && // the address of the shared styles
    typeof e.name === 'string' &&
    /^\d+\.\d+\.\d+$/.test(e.version) &&
    Number.isInteger(e.api) &&
    listOf(e.appids, Number.isInteger) &&
    listOf(e.connect, isPrefix) &&
    listOf(e.images, isPrefix) &&
    listOf(e.links, isPrefix) &&
    (e.mods === undefined || (e.mods === MOD_GAME && e.appids?.includes(MOD_GAME))) &&
    (e.page === undefined || (/^[\w .-]{1,24}$/.test(e.page.label) && /\.html$/.test(e.page.file) && Object.hasOwn(e.files || {}, e.page.file))) &&
    listOf(e.programs, (p) => /^[\w .-]+$/.test(p)) &&
    e.files?.['index.html'] &&
    Object.entries(e.files).every(([name, f]) => FILE.test(name) && /^[0-9a-f]{64}$/.test(f?.sha256) && f.size <= MAX_FILE);
  if (!ok) throw new Error('This extension’s description is damaged.');
  return e;
}

/** Is version a newer than version b? */
function newer(a, b) {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

/** Whether an address lies below one of the allowed ones. "..", other hosts and look-alikes do not. */
function allowed(url, prefixes) {
  try {
    const { href } = new URL(url);
    return (prefixes || []).some((p) => href.startsWith(p));
  } catch {
    return false;
  }
}

async function download(url, max, options = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': 'SlopLauncher/1.0' }, signal: AbortSignal.timeout(30000), ...options });
  const parts = [];
  let size = 0;
  for await (const part of res.body || []) {
    size += part.length;
    if (size > max) throw new Error('The answer is too large.');
    parts.push(part);
  }
  return { status: res.status, body: Buffer.concat(parts.map((p) => Buffer.from(p))) };
}

class Extensions {
  /**
   * @param {string} root folder for everything this class keeps
   * @param {object} on { changed(), local: folder to take extensions from instead of the repository }
   */
  constructor(root, on) {
    this.root = root;
    this.on = on;
    fs.mkdirSync(root, { recursive: true });
    // installed: id -> catalogue entry as it was installed; catalogue: what the repository offers
    this.store = new Store(path.join(root, 'extensions.json'), { version: 1, installed: {}, catalogue: [], checkedAt: 0 });
  }

  entry(id) {
    const e = Object.hasOwn(this.store.data.installed, id) && this.store.data.installed[id];
    if (!e) throw new Error('This extension is not installed.');
    return e;
  }

  dir(id) {
    return path.join(this.root, 'installed', id);
  }

  dataDir(id) {
    return path.join(this.root, 'data', id);
  }

  /** Everything the window needs to know: what there is, and what is installed. */
  list() {
    const { installed, catalogue } = this.store.data;
    const ids = new Set([...catalogue.map((e) => e.id), ...Object.keys(installed)]);
    return [...ids].map((id) => {
      const offered = catalogue.find((e) => e.id === id);
      const mine = installed[id];
      const { files, ...shown } = mine || offered;
      return {
        ...shown,
        installed: !!mine,
        size: Object.values(files).reduce((n, f) => n + f.size, 0),
        update: mine && offered && offered.api <= API && newer(offered.version, mine.version) ? offered : null,
        fits: (mine || offered).api <= API,
      };
    });
  }

  async read(name, max) {
    if (this.on.local) return fsp.readFile(path.join(this.on.local, name));
    const { status, body } = await download(SOURCE + name, max, { cache: 'no-store' });
    if (status !== 200) throw new Error(`HTTP ${status}`);
    return body;
  }

  /** Look for new extensions and versions. Returns the list as it is afterwards. */
  async refresh() {
    const list = JSON.parse(await this.read('index.json', MAX_FILE)).extensions;
    this.store.data.catalogue = list.filter((e) => {
      try {
        return checkEntry(e);
      } catch {
        return false; // one bad entry must not hide the others
      }
    });
    this.store.data.checkedAt = Date.now();
    this.store.save();
    this.on.changed();
    return this.list();
  }

  due() {
    return Date.now() - this.store.data.checkedAt > DAY;
  }

  /** Also used to update. Nothing changes until every file has arrived intact. */
  async install(id) {
    const e = this.store.data.catalogue.find((x) => x.id === id);
    if (!e) throw new Error('This extension is no longer offered.');
    checkEntry(e);
    if (e.api > API) throw new Error('This extension needs a newer version of Slop Launcher.');
    const next = `${this.dir(id)}.new`;
    await fsp.rm(next, { recursive: true, force: true });
    await fsp.mkdir(next, { recursive: true });
    try {
      for (const [name, f] of Object.entries(e.files)) {
        const body = await this.read(`${id}/${name}`, MAX_FILE);
        if (crypto.createHash('sha256').update(body).digest('hex') !== f.sha256) throw new Error('A downloaded file does not match its checksum. If an update was just published, try again in a few minutes.');
        await fsp.writeFile(path.join(next, name), body);
      }
      await fsp.rm(this.dir(id), { recursive: true, force: true });
      await fsp.rename(next, this.dir(id));
    } catch (err) {
      await fsp.rm(next, { recursive: true, force: true });
      throw err;
    }
    this.store.data.installed[id] = e;
    this.store.save();
    this.on.changed();
  }

  /** Removes the extension and everything it has saved. */
  async remove(id) {
    this.entry(id);
    delete this.store.data.installed[id];
    this.store.save();
    await fsp.rm(this.dir(id), { recursive: true, force: true });
    await fsp.rm(this.dataDir(id), { recursive: true, force: true });
    this.on.changed();
  }

  /** A file of an installed extension, with rules for the page it belongs to. */
  async serve(id, name) {
    const e = this.entry(id);
    if (!Object.hasOwn(e.files, name)) throw new Error('No such file');
    const own = `slopext://${id}/ slopext://kit/`;
    return {
      body: await fsp.readFile(path.join(this.dir(id), name)),
      headers: {
        'Content-Type': `${TYPES[path.extname(name)]}; charset=utf-8`,
        'Content-Security-Policy': `sandbox allow-scripts; default-src 'none'; form-action 'none'; script-src ${own}; style-src ${own} 'unsafe-inline'; font-src slopext://kit/; img-src ${own} data: ${(e.images || []).join(' ')}`,
        'X-Content-Type-Options': 'nosniff',
      },
    };
  }

  /* What an extension may ask for. */

  /** Read an address from its list. No cookies, no redirects, nothing is sent along. */
  async fetch(id, url) {
    if (!allowed(url, this.entry(id).connect)) throw new Error('This extension may not connect to that address.');
    const { status, body } = await download(url, MAX_ANSWER, { redirect: 'error', credentials: 'omit' });
    return { status, text: body.toString('utf8') };
  }

  dataFile(id, key) {
    this.entry(id);
    if (!/^[\w-]{1,40}$/.test(key)) throw new Error('Invalid name');
    return path.join(this.dataDir(id), `${key}.json`);
  }

  async get(id, key) {
    const file = this.dataFile(id, key);
    try {
      return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch {
      return null;
    }
  }

  /** @param value anything JSON can hold; null deletes it */
  async set(id, key, value) {
    const file = this.dataFile(id, key);
    if (value == null) return fsp.rm(file, { force: true });
    const text = JSON.stringify(value);
    if (text.length > MAX_DATA) throw new Error('Too much to save');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${crypto.randomUUID().slice(0, 8)}.tmp`; // two saves at once must not share one
    await fsp.writeFile(tmp, text);
    await fsp.rename(tmp, file);
  }

  link(id, url) {
    if (!allowed(url, this.entry(id).links)) throw new Error('This extension may not open that address.');
    return new URL(url).href;
  }

  /** Throws unless the extension was installed with the right to manage mods. */
  mods(id) {
    if (!this.entry(id).mods) throw new Error('This extension may not manage mods.');
  }

  /** The shortcut of a program from its list, or null when it is not installed. */
  async program(id, name, folders) {
    if (!(this.entry(id).programs || []).includes(name)) throw new Error('This extension may not start that program.');
    for (const folder of folders) {
      const files = await fsp.readdir(folder, { recursive: true }).catch(() => []);
      const hit = files.find((f) => path.basename(f).toLowerCase() === `${name.toLowerCase()}.lnk`);
      if (hit) return path.join(folder, hit);
    }
    return null;
  }
}

module.exports = { Extensions, checkEntry, allowed, newer, API, TYPES, FILE, ID };
