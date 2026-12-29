/**
 * Mods for Deadlock, for the extension that asks for them.
 *
 * Mods live in a folder of their own, game/citadel/slop_addons, and one marked
 * line in gameinfo.gi makes the game look there. Playing without mods takes that
 * line out and comments out the ones of other mod managers, whose files are only
 * ever read. An extension names a file on GameBanana; where it goes, and whether
 * it is good to install, is decided here.
 */
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');

const APPID = 1422450;
const GAME = 20948; // Deadlock on GameBanana
const SKINS = 33295; // its category with one part for each hero
const FOLDER = 'slop_addons';
const MARK = '// Slop Launcher';
const PAUSED = '// paused by Slop Launcher: ';
const API = 'https://gamebanana.com/apiv11';
const MAX_SIZE = 4 * 1024 ** 3;
const SLOTS = 99; // the game reads pak01 to pak99. The lowest number wins when two change the same file
const AT_ONCE = 2; // downloads
const AGENT = { 'User-Agent': 'SlopLauncher/1.0' };
const sleep = (ms, signal) => new Promise((done, fail) => (setTimeout(done, ms), signal?.addEventListener('abort', () => fail(signal.reason), { once: true })));

/* -------------------------------------------------------------- gameinfo.gi */

/** Where the list of search paths begins and ends, or null. */
function searchPaths(text) {
  const m = /^[ \t]*"?SearchPaths"?[ \t]*(?:\/\/.*)?\r?\n[ \t]*\{/m.exec(text);
  if (!m) return null;
  const start = m.index + m[0].length;
  const end = text.indexOf('}', start);
  return end < 0 ? null : { start, end };
}

const dropPath = (text) => text.replace(new RegExp(`^.*${MARK}[ \\t]*\\r?\\n`, 'gm'), '');
const hasPath = (text) => new RegExp(`^[ \\t]*Game[ \\t]+citadel/${FOLDER}\\b`, 'm').test(text);

/** Adds the folder in front of the first place the game looks. Throws when the file is not as expected. */
function addPath(text) {
  const clean = dropPath(text);
  const at = searchPaths(clean);
  const inside = at && clean.slice(at.start, at.end);
  const first = inside && /^([ \t]*)Game[ \t]+\S+/m.exec(inside);
  if (!first) throw new Error('gameinfo.gi looks different than expected, so it was left alone.');
  const eol = clean.includes('\r\n') ? '\r\n' : '\n';
  const line = (key, value) => `${first[1]}${key}\t\t\t\t${value} ${MARK}${eol}`;
  let add = line('Game', `citadel/${FOLDER}`);
  // Without these two the game would take the first folder, ours, as its own place to write to.
  for (const key of ['Mod', 'Write']) if (!new RegExp(`^[ \\t]*${key}[ \\t]`, 'm').test(inside)) add += line(key, 'citadel');
  const pos = at.start + first.index;
  return clean.slice(0, pos) + add + clean.slice(pos);
}

/** The game itself only looks in citadel and core. Every folder below citadel was added for mods. */
const othersOn = (text) => new RegExp(`^[ \\t]*Game[ \\t]+citadel/(?!${FOLDER}\\b)\\S`, 'm').test(text);
const pauseOthers = (text) => text.replace(new RegExp(`^([ \\t]*)(Game[ \\t]+citadel/(?!${FOLDER}\\b)\\S)`, 'gm'), `$1${PAUSED}$2`);
const wakeOthers = (text) => text.replaceAll(PAUSED, '');

/** The file as it has to be for playing with or without mods. @param theirs whether the mods of other managers load too */
function gameinfoFor(text, mode, ours, theirs = true) {
  const clean = wakeOthers(dropPath(text));
  if (mode === 'vanilla') return pauseOthers(clean);
  const rest = theirs ? clean : pauseOthers(clean);
  return ours ? addPath(rest) : rest;
}
const fit = (text, data) => gameinfoFor(text, data.mode, Object.keys(data.mods).length > 0, data.withOthers);

/* --------------------------------------------------------------------- vpk */

/** The paths of all files in a VPK. Throws when it is not one. */
async function readVpk(file) {
  const h = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(28);
    const { bytesRead } = await h.read(head, 0, 28, 0);
    const version = head.readUInt32LE(4);
    const size = head.readUInt32LE(8);
    if (bytesRead < 12 || head.readUInt32LE(0) !== 0x55aa1234 || (version !== 1 && version !== 2) || size > 128 * 1024 * 1024) throw new Error('Not a VPK');
    const tree = Buffer.alloc(size);
    if ((await h.read(tree, 0, size, version === 1 ? 12 : 28)).bytesRead < size) throw new Error('Not a VPK');
    let o = 0;
    const word = () => {
      const end = tree.indexOf(0, o);
      if (end < 0) throw new Error('Not a VPK');
      const s = tree.toString('utf8', o, end);
      o = end + 1;
      return s;
    };
    const files = [];
    for (let ext; (ext = word()); )
      for (let dir; (dir = word()); )
        for (let name; (name = word()); ) {
          if (o + 18 > size) throw new Error('Not a VPK');
          o += 18 + tree.readUInt16LE(o + 4); // some files start inside the list itself
          files.push(`${dir === ' ' ? '' : `${dir}/`}${name}.${ext}`.toLowerCase());
        }
    return files;
  } finally {
    await h.close();
  }
}

/** Puts the parts of a split VPK together: x_dir.vpk with x_000.vpk, x_001.vpk … */
function groupVpks(files) {
  const groups = new Map();
  for (const f of files) {
    const m = /^(.*?)(?:_(dir|\d{3}))?\.vpk$/i.exec(f.path);
    const numbered = m[2] && m[2].toLowerCase() !== 'dir' && files.some((x) => x.path.toLowerCase() === `${m[1]}_dir.vpk`.toLowerCase());
    const key = numbered || m[2]?.toLowerCase() === 'dir' ? m[1] : f.path;
    if (!groups.has(key)) groups.set(key, { size: 0, parts: {} });
    const g = groups.get(key);
    g.parts[numbered ? m[2] : 'dir'] = f.path;
    g.size += f.size;
  }
  return [...groups.values()].filter((g) => g.parts.dir).sort((a, b) => a.parts.dir.localeCompare(b.parts.dir));
}

const PARTS = { models: 'Models', materials: 'Textures', particles: 'Effects', panorama: 'Interface', sounds: 'Sounds', soundevents: 'Sounds', maps: 'Maps', scripts: 'Scripts', resource: 'Text' };
/** What a mod changes, in words: [ 'Models', 'Sounds' ] */
const touches = (files) => [...new Set(files.map((f) => PARTS[f.split('/')[0]]).filter(Boolean))].sort();

/* ----------------------------------------------------------------- updates */

/** A file name without what changes from version to version, such as "skin_v2_d0d08.rar". */
const stem = (name) =>
  String(name || '')
    .toLowerCase()
    .replace(/\.\w{1,4}$/, '')
    .replace(/_[0-9a-f]{5}$/, '')
    .replace(/[\s_.-]*v?\d+([._]\d+)*/g, '')
    .replace(/[^a-z]/g, '');

/**
 * The newer version of an installed file among those the author offers now.
 * @returns {{ file: number|null, date: number } | null} no file: there is something new, but which one is for the person to say
 */
function successor(mine, files) {
  const newer = files.filter((f) => f._idRow !== mine.file && f._tsDateAdded * 1000 > mine.date).sort((a, b) => b._tsDateAdded - a._tsDateAdded);
  if (!newer.length) return null;
  const same = newer.find((f) => stem(f._sFile) === stem(mine.fileName) && (f._sDescription || '') === (mine.about || ''));
  const still = files.some((f) => f._idRow === mine.file && !f._bIsArchived);
  if (still) return same ? { file: same._idRow, date: same._tsDateAdded * 1000 } : null; // the others are other variants
  const next = same || newer.find((f) => stem(f._sFile) === stem(mine.fileName)) || (newer.length === 1 ? newer[0] : null);
  return { file: next?._idRow || null, date: (next || newer[0])._tsDateAdded * 1000 };
}

/* ----------------------------------------------------------------- archives */

const run = (exe, args, options) =>
  new Promise((resolve, reject) => execFile(exe, args, { windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...options }, (e, out) => (e ? reject(e) : resolve(out))));

/** Unpacks only the VPKs. Windows' own tar opens zip, and 7z and rar on Windows 11. */
async function unpack(file, dir, signal) {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const only = ['--include', '*.[vV][pP][kK]'];
  try {
    // Listed without the filter, because tar calls it an error when nothing fits.
    const list = (await run(tar, ['-tvf', file], { signal, timeout: 5 * 60e3 })).split(/\r?\n/).filter((l) => /\.vpk$/i.test(l));
    if (!list.length) return; // nothing for us inside
    const size = list.reduce((n, l) => n + (Number(l.trim().split(/\s+/)[4]) || 0), 0);
    if (size > MAX_SIZE) throw Object.assign(new Error('This mod is too large.'), { said: true });
    await run(tar, ['-xf', file, '-C', dir, ...only], { signal, timeout: 15 * 60e3 }); // refuses paths that lead outside
  } catch (e) {
    if (e.said || signal?.aborted) throw e;
    throw new Error(`Windows could not open this ${path.extname(file).slice(1) || 'archive'} file. Choose another version, or unpack it yourself and add the VPK under Downloads.`);
  }
}

async function findVpks(dir) {
  const out = [];
  for (const f of await fsp.readdir(dir, { recursive: true })) {
    if (!/\.vpk$/i.test(f)) continue;
    const s = await fsp.lstat(path.join(dir, f));
    if (s.isFile()) out.push({ path: path.join(dir, f), size: s.size }); // no links
  }
  return out;
}

/* ---------------------------------------------------------------- the class */

const isGameBanana = (u) => u.protocol === 'https:' && (u.hostname === 'gamebanana.com' || u.hostname.endsWith('.gamebanana.com'));

const EMPTY = { mode: null, auto: true, withOthers: true, mods: {}, order: [], sets: [], history: [], updates: {}, checkedAt: 0 };
const asList = (v) => [].concat(v).map(String);

class Mods {
  /**
   * @param on { folder(): the game's folder or null, say?(message, kind), running?(): Promise<boolean>, pause?: ms }
   */
  constructor(on) {
    this.on = on;
    // What is being installed. step: wait, download, unpack, choose, or held while the game runs.
    this.jobs = [];
    this.lists = new Map(); // what is in which VPK, so it is read only once
    this.line = Promise.resolve();
    this.count = 0;
  }

  root() {
    const folder = this.on.folder();
    const root = folder && path.join(folder, 'game', 'citadel');
    if (!root || !fs.existsSync(path.join(root, 'gameinfo.gi'))) throw new Error('Deadlock was not found in your library.');
    return root;
  }

  dir() {
    return path.join(this.root(), FOLDER);
  }

  /* what we know, kept next to the mods: mods.json */

  async load() {
    try {
      return { ...structuredClone(EMPTY), ...JSON.parse(await fsp.readFile(path.join(this.dir(), 'mods.json'), 'utf8')) };
    } catch (e) {
      if (e.code === 'ENOENT') return structuredClone(EMPTY);
      throw e;
    }
  }

  /** Replaces a file in one step, so it is never half written. */
  async write(file, content) {
    await fsp.writeFile(`${file}.slop-tmp`, content);
    await fsp.rename(`${file}.slop-tmp`, file);
  }

  /** One change after the other. fn gets the data and may change it. */
  edit(fn) {
    const next = this.line.then(async () => {
      const data = await this.load();
      const result = await fn(data);
      await fsp.mkdir(this.dir(), { recursive: true });
      await this.write(path.join(this.dir(), 'mods.json'), JSON.stringify(data, null, 2));
      return result;
    });
    this.line = next.catch(() => {});
    return next;
  }

  /** A change to what the game loads. Not while it runs. */
  async change(fn) {
    if (await (this.on.running || isRunning)()) throw Object.assign(new Error('Close Deadlock first. It keeps its mods open while it runs.'), { running: true });
    return this.edit(async (data) => {
      const result = await fn(data);
      await this.point(data);
      return result;
    });
  }

  /* gameinfo.gi */

  info() {
    return fsp.readFile(path.join(this.root(), 'gameinfo.gi'), 'latin1'); // keeps every byte as it is
  }

  /** Makes gameinfo.gi fit the chosen mode. Until something was chosen it stays as it is. */
  async point(data) {
    if (!data.mode) return;
    const file = path.join(this.root(), 'gameinfo.gi');
    const before = await this.info();
    const after = fit(before, data);
    if (after === before) return;
    await fsp.copyFile(file, `${file}.before-slop`, fs.constants.COPYFILE_EXCL).catch((e) => e.code !== 'EEXIST' && Promise.reject(e));
    await this.write(file, Buffer.from(after, 'latin1'));
  }

  /** Game updates and other mod managers rewrite gameinfo.gi. Called before the game starts. */
  async ensure() {
    const data = await this.load();
    if (!data.mode) return;
    const info = await this.info();
    if (fit(info, data) !== info) await this.change(() => {});
  }

  /** @param mode 'mods' or 'vanilla', which also pauses the mods of other managers */
  async mode(mode) {
    if (mode !== 'mods' && mode !== 'vanilla') throw new Error('Unknown mode');
    return this.change((data) => void (data.mode = mode));
  }

  /** Whether the mods of other managers load together with ours. Vanilla pauses them either way. */
  async loadOthers(on) {
    return this.change((data) => {
      data.withOthers = !!on;
      data.mode ||= 'mods';
    });
  }

  /* files */

  names(slot, key, parts) {
    const base = slot ? `pak${String(slot).padStart(2, '0')}` : key; // the game ignores every other name
    return Object.fromEntries(parts.map((p) => [p, path.join(this.dir(), `${base}_${p}.vpk`)]));
  }

  /** Renames files, all or none. @param moves [from, to][] */
  async move(moves) {
    const done = [];
    try {
      for (const [from, to] of moves) {
        if (fs.existsSync(to)) throw new Error(`${path.basename(to)} is in the way.`);
        await fsp.rename(from, to);
        done.push([to, from]);
      }
    } catch (e) {
      for (const [from, to] of done.reverse()) await fsp.rename(from, to).catch(() => {});
      throw /EBUSY|EPERM|EACCES/.test(e.code) ? new Error('Windows would not let the mod be moved. Close Deadlock and other mod managers, then try again.') : e;
    }
  }

  /** Numbers the switched on mods in their order. The first one wins. */
  async arrange(data, on) {
    const want = new Set(on);
    const mine = new Set();
    for (const [key, m] of Object.entries(data.mods)) if (m.slot) for (const f of Object.values(this.names(m.slot, key, m.parts))) mine.add(f);
    const free = [];
    for (let n = 1; n <= SLOTS; n++) {
      const file = this.names(n, '', ['dir']).dir;
      if (mine.has(file) || !fs.existsSync(file)) free.push(n); // someone may have put a file of their own there
    }
    const list = data.order.filter((k) => want.has(k) && data.mods[k]);
    if (list.length > free.length) throw new Error(`Deadlock loads at most ${free.length} mods. Turn some off first.`);
    const next = new Map(list.map((k, i) => [k, free[i]]));
    const changed = Object.entries(data.mods).filter(([k, m]) => (next.get(k) || null) !== m.slot);
    const step = (from, to) =>
      changed.flatMap(([k, m]) => {
        const [a, b] = [from, to].map((slot) => this.names(slot(k, m), k, m.parts));
        return m.parts.filter((p) => a[p] !== b[p]).map((p) => [a[p], b[p], k]);
      });
    const there = new Set(changed.filter(([k, m]) => Object.values(this.names(m.slot, k, m.parts)).every((f) => fs.existsSync(f))).map(([k]) => k));
    // First out of the way, then to the new place, or two mods could not swap.
    const moves = [...step((_, m) => m.slot, () => null), ...step(() => null, (k) => next.get(k) || null)].filter(([, , k]) => there.has(k));
    await this.move(moves);
    for (const [k, m] of changed) m.slot = next.get(k) || null;
  }

  onNow(data) {
    return data.order.filter((k) => data.mods[k]?.slot);
  }

  known(data, key) {
    const m = Object.hasOwn(data.mods, key) && data.mods[key];
    if (!m) throw new Error('This mod is not installed.');
    return m;
  }

  /** @param keys one or several */
  set(keys, on) {
    return this.change(async (data) => {
      const some = new Set(asList(keys));
      for (const k of some) this.known(data, k);
      await this.arrange(data, on ? [...this.onNow(data), ...some] : this.onNow(data).filter((k) => !some.has(k)));
    });
  }

  /** @param keys all mods in their new order; the first wins */
  order(keys) {
    return this.change(async (data) => {
      const next = [...new Set(asList(keys))].filter((k) => Object.hasOwn(data.mods, k));
      data.order = [...next, ...data.order.filter((k) => !next.includes(k))];
      await this.arrange(data, this.onNow(data));
    });
  }

  async forget(data, key) {
    const m = this.known(data, key);
    for (const f of Object.values(this.names(m.slot, key, m.parts))) await fsp.rm(f, { force: true });
    delete data.mods[key];
    delete data.updates[key];
    data.order = data.order.filter((k) => k !== key);
  }

  remove(keys) {
    return this.change(async (data) => {
      for (const k of asList(keys)) {
        await this.forget(data, k);
        for (const s of data.sets) s.keys = s.keys.filter((x) => x !== k);
      }
    });
  }

  rename(key, name) {
    return this.edit((data) => void (this.known(data, key).label = String(name).trim().slice(0, 80)));
  }

  /** Whether new mods are switched on right away. */
  auto(on) {
    return this.edit((data) => void (data.auto = !!on));
  }

  /* sets: which mods are on, under a name */

  setOf(data, id) {
    const s = data.sets.find((x) => x.id === id);
    if (!s) throw new Error('This set no longer exists.');
    return s;
  }

  saveSet(name, id) {
    return this.edit((data) => {
      const title = String(name || '').trim().slice(0, 60);
      if (id) {
        const s = this.setOf(data, id);
        if (title) s.name = title; // a new name, or the mods that are on now
        else s.keys = this.onNow(data);
        return id;
      }
      if (!title) throw new Error('Give the set a name.');
      const s = { id: crypto.randomUUID().slice(0, 8), name: title, keys: this.onNow(data), at: Date.now() };
      data.sets.push(s);
      return s.id;
    });
  }

  useSet(id) {
    return this.change((data) => this.arrange(data, this.setOf(data, id).keys));
  }

  removeSet(id) {
    return this.edit((data) => void (data.sets = data.sets.filter((s) => s.id !== id)));
  }

  /** Back to how it was before the first mod. */
  async clear() {
    if (!this.on.folder() || !fs.existsSync(path.join(this.on.folder(), 'game', 'citadel', FOLDER))) return;
    for (const j of [...this.jobs]) this.cancel(j.id);
    await this.change(async (data) => {
      for (const k of Object.keys(data.mods)) await this.forget(data, k);
      data.mode = 'mods';
      data.withOthers = true; // wakes them
    });
    const dir = this.dir();
    await fsp.rm(path.join(dir, 'mods.json'), { force: true });
    await fsp.rm(path.join(dir, 'work'), { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
    await fsp.rmdir(dir).catch(() => {}); // someone put something else in there: leave it
  }

  /* looking */

  async inside(file) {
    const s = await fsp.stat(file);
    const stamp = `${s.size}-${s.mtimeMs}`;
    if (this.lists.get(file)?.stamp !== stamp) this.lists.set(file, { stamp, files: await readVpk(file) });
    return this.lists.get(file).files;
  }

  /** The files a mod changes. */
  async files(key) {
    const m = this.known(await this.load(), key);
    return this.inside(this.names(m.slot, key, m.parts).dir);
  }

  /** What other mod managers have put into the game, with their number on GameBanana where it is known. */
  async others(root) {
    const dir = path.join(root, 'addons');
    const paks = (await fsp.readdir(dir).catch(() => [])).filter((f) => /^pak\d\d_dir\.vpk$/i.test(f)).sort();
    const known = new Map();
    try {
      // Deadlock Mod Manager keeps a list next to its mods.
      const list = JSON.parse(await fsp.readFile(path.join(dir, '.dmm.json'), 'utf8')).mods;
      for (const [id, m] of Object.entries(list)) for (const f of m.currentVpks || []) if (/^\d+$/.test(id)) known.set(String(f).toLowerCase(), Number(id));
    } catch {}
    return paks.map((f) => ({ pak: f, file: path.join(dir, f), mod: known.get(f.toLowerCase()) || null }));
  }

  /** Everything the pages show. */
  async state() {
    const root = this.root();
    const data = await this.load();
    const info = await this.info();
    const others = await this.others(root);
    const list = [];
    const owners = new Map(); // file inside a VPK -> who brings it, the winner first
    const claim = (files, who) => {
      for (const f of files) owners.has(f) ? owners.get(f).push(who) : owners.set(f, [who]);
    };
    for (const key of data.order) {
      const { slot, parts, ...about } = data.mods[key];
      const file = this.names(slot, key, parts).dir;
      const files = await this.inside(file).catch(() => null);
      if (files && slot) claim(files, key);
      const update = data.updates[key] || null;
      list.push({ key, ...about, name: about.label || about.name, on: !!slot, gone: !files, touches: touches(files || []), clash: [], update });
    }
    // Those that are switched off cannot get in the way.
    for (const o of data.withOthers ? others : []) claim(await this.inside(o.file).catch(() => []), o);

    const byKey = new Map(list.map((m) => [m.key, m]));
    const pairs = new Map(); // key -> Map(other -> clash)
    for (const who of owners.values()) {
      if (who.length < 2) continue;
      who.forEach((k, i) => {
        if (typeof k !== 'string') return;
        who.forEach((o, j) => {
          if (o === k) return;
          if (!pairs.has(k)) pairs.set(k, new Map());
          const p = pairs.get(k);
          if (!p.has(o)) p.set(o, typeof o === 'string' ? { key: o, name: byKey.get(o).name, variant: byKey.get(o).variant, files: 0, wins: i < j } : { pak: o.pak, mod: o.mod, files: 0, wins: i < j });
          p.get(o).files++;
        });
      });
    }
    for (const [k, p] of pairs) byKey.get(k).clash = [...p.values()].sort((a, b) => b.files - a.files);

    const on = new Set(this.onNow(data));
    const sets = data.sets.map((s) => ({ ...s, keys: s.keys.filter((k) => data.mods[k]), active: s.keys.length === on.size && s.keys.every((k) => on.has(k)) }));
    const free = await fsp.statfs(root).then((d) => d.bavail * d.bsize, () => null);
    return {
      mode: data.mode || (othersOn(info) || hasPath(info) ? 'mods' : 'vanilla'),
      auto: data.auto,
      withOthers: data.withOthers,
      mods: list,
      sets,
      others: others.map(({ pak, mod }) => ({ pak, mod })),
      history: data.history,
      checkedAt: data.checkedAt,
      free,
      jobs: this.jobs.map(({ abort, dir, groups, meta, source, ...j }) => j),
    };
  }

  /* updates */

  /** Asks GameBanana about every installed mod. @returns how many have something new */
  async check() {
    const { mods } = await this.load();
    const ids = [...new Set(Object.values(mods).map((m) => m.mod).filter(Boolean))];
    const found = {};
    const one = async () => {
      for (let id; (id = ids.shift()); ) {
        const now = await this.profile(id).catch(() => null);
        for (const [key, m] of Object.entries(mods)) {
          if (m.mod !== id) continue;
          if (now) found[key] = now._bIsTrashed || now._bIsWithheld ? null : successor(m, now._aFiles || []);
          else found[key] = undefined; // not reached: keep what we knew
        }
      }
    };
    await Promise.all([one(), one(), one(), one()]);
    return this.edit((data) => {
      for (const [key, u] of Object.entries(found)) {
        if (!data.mods[key] || u === undefined) continue;
        if (u) data.updates[key] = u;
        else delete data.updates[key];
      }
      if (!Object.keys(found).length || Object.values(found).some((u) => u !== undefined)) data.checkedAt = Date.now();
      else throw new Error('GameBanana could not be reached. Try again later.');
      return Object.keys(data.updates).length;
    });
  }

  async profile(id, signal) {
    const timeout = AbortSignal.timeout(30e3);
    const res = await fetch(`${API}/Mod/${Number(id)}/ProfilePage`, { headers: AGENT, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (res.status !== 200) throw new Error(`GameBanana did not answer (HTTP ${res.status}).`);
    return res.json();
  }

  /* installing */

  job(about) {
    if (!this.jobs.length) this.tidy = fsp.rm(path.join(this.dir(), 'work'), { recursive: true, force: true }).catch(() => {}); // left from a crash
    const id = `j${++this.count}`;
    this.jobs.push({ id, mod: null, file: null, name: '', image: null, step: 'wait', done: 0, total: 0, speed: 0, at: Date.now(), abort: new AbortController(), dir: path.join(this.dir(), 'work', id), ...about });
    this.pump();
    return id;
  }

  /**
   * Puts a file from GameBanana in the queue.
   * @param replace key of the installed mod it takes the place of
   * @param name what to call it until GameBanana has answered
   */
  install(mod, file, replace = null, name = '') {
    const same = this.jobs.find((j) => j.file === Number(file));
    return same ? same.id : this.job({ mod: Number(mod), file: Number(file), replace, name: String(name).slice(0, 200) });
  }

  /** Files from this PC. */
  add(files) {
    return files.map((f) => this.job({ name: path.basename(f).replace(/(_dir)?\.\w+$/, ''), source: f }));
  }

  pump() {
    const busy = this.jobs.filter((j) => ['download', 'unpack', 'held'].includes(j.step)).length;
    for (const j of this.jobs.filter((x) => x.step === 'wait').slice(0, Math.max(0, AT_ONCE - busy))) {
      j.step = 'download';
      this.run(j);
    }
  }

  find(id) {
    const j = this.jobs.find((x) => x.id === id);
    if (!j) throw new Error('This download is already finished.');
    return j;
  }

  cancel(id) {
    const j = this.find(id);
    j.abort.abort();
    if (j.step === 'wait' || j.step === 'choose') this.finish(j, new Error('Cancelled'));
  }

  async run(job) {
    try {
      await this.tidy;
      const out = path.join(job.dir, 'out');
      await fsp.mkdir(out, { recursive: true });
      const archive = job.source ? await this.takeLocal(job, out) : await this.takeOnline(job);
      const { signal } = job.abort;
      signal.throwIfAborted();
      job.step = 'unpack';
      if (archive) {
        if (/\.vpk$/i.test(archive)) await fsp.rename(archive, path.join(out, 'mod.vpk'));
        else await unpack(archive, out, signal);
        if (!job.source) await fsp.rm(archive, { force: true });
      }
      job.groups = groupVpks(await findVpks(out));
      if (!job.groups.length) throw new Error('There is no VPK in this file, so it cannot be installed automatically. The mod’s page on GameBanana explains what to do.');
      for (const g of job.groups) await readVpk(g.parts.dir).catch(() => Promise.reject(new Error('A file in this mod is damaged, so it was not installed.')));
      let picks = [0];
      if (job.groups.length > 1) {
        const names = job.groups.map((g) => path.relative(out, g.parts.dir).replace(/\\/g, '/').replace(/(_dir)?\.vpk$/i, ''));
        const short = names.map((n) => n.replace(/\/?pak\d\d$/i, '')); // the folder says more than pak01
        const best = short.every(Boolean) && new Set(short).size === short.length ? short : names;
        job.choices = job.groups.map((g, i) => ({ name: best[i], size: g.size }));
        // An update takes the same variant as before.
        const before = job.replace && (await this.load()).mods[job.replace]?.variant;
        picks = before && best.includes(before) ? [best.indexOf(before)] : null;
      }
      if (picks) return await this.place(job, picks);
      job.step = 'choose';
      this.on.say?.(`“${job.name}” contains several versions. Choose one under Downloads.`);
      this.pump();
    } catch (e) {
      await this.finish(job, e);
    }
  }

  async takeLocal(job, out) {
    const { size } = await fsp.stat(job.source);
    job.total = job.done = size;
    job.meta = { mod: null, file: null, name: job.name, by: '', image: null, date: Date.now() };
    if (!/\.vpk$/i.test(job.source)) return job.source;
    // The other parts of a split VPK lie next to it.
    const base = /^(.*)_dir\.vpk$/i.exec(path.basename(job.source))?.[1].toLowerCase();
    const dir = path.dirname(job.source);
    const files = base === undefined ? [] : (await fsp.readdir(dir)).filter((f) => f.toLowerCase().startsWith(`${base}_`) && /^_\d{3}\.vpk$/i.test(f.slice(base.length)));
    for (const f of [path.basename(job.source), ...files]) await fsp.copyFile(path.join(dir, f), path.join(out, f));
    return null;
  }

  async takeOnline(job) {
    const { signal } = job.abort;
    const mod = await this.profile(job.mod, signal);
    const file = mod._aFiles?.find((f) => f._idRow === job.file);
    if (mod._aGame?._idRow !== GAME || !file) throw new Error('This file is no longer offered, or not for Deadlock.');
    const img = mod._aPreviewMedia?._aImages?.[0];
    const image = img ? `${img._sBaseUrl}/${img._sFile220 || img._sFile}` : null;
    const skin = mod._aSuperCategory?._idRow === SKINS;
    job.meta = {
      mod: job.mod,
      file: file._idRow,
      fileName: String(file._sFile),
      about: String(file._sDescription || ''),
      name: String(mod._sName),
      by: String(mod._aSubmitter?._sName || ''),
      image,
      date: file._tsDateAdded * 1000,
      kind: String((skin ? mod._aSuperCategory : mod._aCategory)?._sName || ''),
      hero: skin ? String(mod._aCategory._sName) : '',
    };
    Object.assign(job, { name: job.meta.name, about: job.meta.about, image, total: file._nFilesize });
    if (file._sAvState !== 'done' || file._sAvResult !== 'clean') throw new Error('GameBanana’s virus scan has not cleared this file, so it was not installed.');
    if (!(file._nFilesize <= MAX_SIZE)) throw new Error('This mod is too large.');
    const disk = await fsp.statfs(this.root());
    if (disk.bavail * disk.bsize < file._nFilesize * 3) throw new Error('There is not enough free space on the drive with Deadlock.');
    const archive = path.join(job.dir, `mod${/\.\w{1,4}$/.exec(file._sFile)?.[0].toLowerCase() || ''}`);
    await this.download(job, file._sDownloadUrl, archive, file._sMd5Checksum);
    return archive;
  }

  async download(job, url, file, md5) {
    const { signal } = job.abort;
    let u = new URL(url);
    let res;
    for (let i = 0; i < 5; i++) {
      if (!isGameBanana(u)) throw new Error('The download leads away from GameBanana, so it was stopped.');
      res = await fetch(u, { redirect: 'manual', headers: AGENT, signal });
      if (res.status < 300 || res.status > 399) break;
      u = new URL(res.headers.get('location'), u);
    }
    if (res.status !== 200) throw new Error(`GameBanana did not send the file (HTTP ${res.status}).`);
    const hash = crypto.createHash('md5'); // the only checksum GameBanana has
    const out = await fsp.open(file, 'wx');
    let last;
    let mark = { t: Date.now(), done: 0 };
    const alive = () => {
      clearTimeout(last);
      last = setTimeout(() => job.abort.abort(new Error('The download stopped. Try again.')), 45e3);
    };
    try {
      alive();
      for await (const part of res.body) {
        alive();
        job.done += part.length;
        if (job.done > job.total) throw new Error('The file is larger than announced, so it was not installed.');
        const dt = Date.now() - mark.t;
        if (dt > 1000) {
          const now = ((job.done - mark.done) / dt) * 1000;
          job.speed = Math.round(job.speed ? job.speed * 0.6 + now * 0.4 : now); // bytes a second, smoothed
          mark = { t: Date.now(), done: job.done };
        }
        hash.update(part);
        await out.write(part);
      }
    } finally {
      clearTimeout(last);
      await out.close();
    }
    if (job.done !== job.total || (md5 && hash.digest('hex') !== md5.toLowerCase())) throw new Error('The file did not arrive intact. Try again.');
  }

  /** Continues an install with the chosen variants. */
  async choose(id, picks) {
    const job = this.find(id);
    if (job.step !== 'choose') throw new Error('Nothing to choose.');
    const valid = [...new Set(asList(picks).map(Number))].filter((i) => job.groups[i]);
    if (!valid.length) throw new Error('Choose at least one.');
    job.step = 'unpack';
    this.place(job, valid).catch((e) => this.finish(job, e)); // may take long: the game could be running
  }

  async place(job, picks) {
    const { signal } = job.abort;
    const put = async (data) => {
      signal.throwIfAborted();
      const on = this.onNow(data);
      const old = job.replace && data.mods[job.replace];
      const local = crypto.randomUUID().slice(0, 8);
      for (const [n, i] of picks.entries()) {
        const g = job.groups[i];
        const key = `${job.meta.file || local}-${i}`;
        const gone = [...new Set([data.mods[key] && key, !n && old && job.replace])].filter(Boolean);
        const was = data.mods[gone[0]];
        const at = was ? Math.max(0, data.order.indexOf(gone.at(-1))) : 0; // new ones first, so they show
        const use = was ? gone.some((k) => on.includes(k)) : data.auto;
        for (const k of gone) await this.forget(data, k);
        const parts = Object.keys(g.parts);
        const to = this.names(null, key, parts);
        await this.move(parts.map((p) => [g.parts[p], to[p]]));
        data.mods[key] = { ...job.meta, label: was?.label, variant: job.choices ? job.choices[i].name : '', added: Date.now(), size: g.size, slot: null, parts };
        data.order.splice(at, 0, key);
        if (use) on.push(key);
        for (const s of data.sets) s.keys = [...new Set(s.keys.map((k) => (gone.includes(k) ? key : k)))];
      }
      data.mode ||= 'mods';
      await this.arrange(data, on);
    };
    for (;;) {
      try {
        await this.change(put);
        break;
      } catch (e) {
        if (!e.running) throw e;
        job.step = 'held'; // goes on by itself once the game is closed
        await sleep(this.on.pause || 8000, signal);
      }
    }
    await this.finish(job);
  }

  async finish(job, error) {
    if (!this.jobs.includes(job)) return;
    this.jobs = this.jobs.filter((j) => j !== job);
    this.pump();
    const { reason, aborted } = job.abort.signal;
    const why = aborted ? (reason instanceof Error && reason.name !== 'AbortError' ? reason : null) : error;
    fsp.rm(job.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    if ((aborted || error) && !why) return; // cancelled
    this.on.say?.(why ? `“${job.name || 'The mod'}” was not installed: ${why.message}` : `“${job.name}” is installed`, why ? 'error' : 'info');
    const { mod, file, name, about, image, total } = job;
    const entry = { mod, file, name, about, image, size: total, at: Date.now(), error: why?.message || null };
    await this.edit((data) => void (data.history = [entry, ...data.history].slice(0, 60))).catch(() => {});
  }

  forgetHistory() {
    return this.edit((data) => void (data.history = []));
  }
}

async function isRunning() {
  const out = await run('tasklist.exe', ['/FI', 'IMAGENAME eq deadlock.exe', '/NH', '/FO', 'CSV'], { timeout: 10e3 }).catch(() => '');
  return /^"deadlock\.exe"/im.test(out);
}

module.exports = { Mods, APPID, FOLDER, addPath, dropPath, hasPath, gameinfoFor, readVpk, groupVpks, successor };
