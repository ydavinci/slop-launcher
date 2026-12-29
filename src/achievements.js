/**
 * Achievements.
 *
 * The list of a game (names, texts, icons, how rare each one is) comes from
 * Steam's public web API, without an account or key. Who has what:
 *  - Steam games: read from the files the Steam client keeps on this PC.
 *    Read-only, nothing is ever unlocked on Steam.
 *  - Every other game: ticked off by the user, remembered here.
 * On top of that, any game can have achievements the user made up.
 */
const crypto = require('crypto');
const fsp = require('fs').promises;
const path = require('path');
const Store = require('./store');

const LIST_MAX_AGE = 30 * 86400e3;
const FRESH = 86400e3; // older unlocks are taken over without announcing them
const STATS_FILE = /^UserGameStats_(\d+)_(\d+)\.bin$/;

class RateLimited extends Error {}

/** Valve's binary KeyValues format -> nested objects. Throws on a damaged file. */
function parseBinary(buf) {
  let i = 0;
  const text = () => {
    const end = buf.indexOf(0, i);
    if (end < 0) throw new Error('Unterminated text');
    const s = buf.toString('utf8', i, end);
    i = end + 1;
    return s;
  };
  const number = (read, size) => {
    const v = buf[read](i);
    i += size;
    return v;
  };
  const block = () => {
    const out = {};
    while (i < buf.length) {
      const type = buf[i++];
      if (type === 8 || type === 11) break;
      const key = text();
      if (type === 0) out[key] = block();
      else if (type === 1) out[key] = text();
      else if (type === 2) out[key] = number('readUInt32LE', 4);
      else if (type === 3) out[key] = number('readFloatLE', 4);
      else if (type === 4 || type === 6) out[key] = number('readUInt32LE', 4);
      else if (type === 7) out[key] = Number(number('readBigUInt64LE', 8));
      else if (type === 10) out[key] = Number(number('readBigInt64LE', 8));
      else throw new Error(`Unknown field type ${type}`);
    }
    return out;
  };
  return block();
}

const statsDir = (root) => path.join(root, 'appcache', 'stats');
const inEnglish = (t) => String((t && typeof t === 'object' ? t.english || Object.values(t)[0] : t) || '');
const iconFile = (s) => (/^[\w-]+\.(jpg|jpeg|png|gif)$/i.test(s || '') ? s : null);

/** The achievements of a schema file, and where each one's bit is stored. */
function readSchema(buf) {
  const list = [];
  const bits = [];
  for (const [stat, s] of Object.entries(Object.values(parseBinary(buf))[0]?.stats || {})) {
    for (const [bit, a] of Object.entries(s?.bits || {})) {
      if (!a?.name) continue;
      list.push({ id: a.name, name: inEnglish(a.display?.name) || a.name, desc: inEnglish(a.display?.desc), icon: iconFile(a.display?.icon), hidden: Number(a.display?.hidden) === 1, pct: null });
      bits.push([a.name, stat, Number(bit)]);
    }
  }
  return { list, bits };
}

/**
 * What the Steam client on this PC knows about one game.
 * @param {string[]} accounts ids; several are merged, the earliest unlock counts
 * @returns null when Steam never loaded this game's achievements, otherwise
 *   { list, unlocked: id -> time in ms (1 when Steam has no date), found: an account has progress }
 */
async function readSteam(root, accounts, appid) {
  let schema;
  try {
    schema = readSchema(await fsp.readFile(path.join(statsDir(root), `UserGameStatsSchema_${Number(appid)}.bin`)));
  } catch {
    return null;
  }
  const unlocked = {};
  let found = false;
  for (const id of accounts) {
    let user;
    try {
      user = Object.values(parseBinary(await fsp.readFile(path.join(statsDir(root), `UserGameStats_${Number(id)}_${Number(appid)}.bin`))))[0] || {};
    } catch {
      continue; // never played by this account, or being written right now
    }
    found = true;
    for (const [name, stat, bit] of schema.bits) {
      const s = user[stat];
      if (!s || !(((s.data || 0) >>> bit) & 1)) continue;
      const at = (s.AchievementTimes?.[bit] || 0) * 1000 || 1;
      unlocked[name] = unlocked[name] ? Math.min(unlocked[name], at) : at;
    }
  }
  return { list: schema.list, unlocked, found };
}

/** @returns the game's list, empty when it has no achievements on Steam */
async function fetchList(appid) {
  const res = await fetch(`https://api.steampowered.com/IPlayerService/GetGameAchievements/v1/?appid=${Number(appid)}&language=english`, {
    headers: { 'User-Agent': 'SlopLauncher/1.0' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 429 || res.status === 403) throw new RateLimited();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { response } = await res.json();
  if (!response) throw new Error('Unexpected answer');
  return (response.achievements || [])
    .filter((a) => a.internal_name && !a.archived)
    .map((a) => ({
      id: a.internal_name,
      name: a.localized_name || a.internal_name,
      desc: a.localized_desc || '',
      icon: iconFile(a.icon),
      hidden: !!a.hidden,
      pct: Number.isFinite(parseFloat(a.player_percent_unlocked)) ? parseFloat(a.player_percent_unlocked) : null,
    }));
}

const appidOf = (g) => g.steam?.appid || g.info?.appid || null;
const clean = (s, max) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, max);

class Achievements {
  /**
   * @param {string} file where to keep everything
   * @param {object} on { online(): may we ask Steam's servers, changed(), unlocked(game, items) }
   */
  constructor(file, on) {
    // game id -> { appid, at, list, own: id -> time, custom: [], steam: { appid, source, at: id -> time } }
    this.store = new Store(file, { version: 1, games: {} });
    this.on = on;
    this.stamps = new Map(); // game id -> which state of Steam's files was read last
    this.revs = new Map();
  }

  rec(id) {
    return this.store.data.games[id];
  }

  touch(id) {
    this.revs.set(id, (this.revs.get(id) || 0) + 1);
    this.store.save();
    this.on.changed();
  }

  /** Everything about a game's achievements, ready to show. */
  items(g) {
    const r = this.rec(g.id);
    if (!r) return [];
    const steam = !!g.steam;
    const got = (steam ? r.steam?.at : r.own) || {};
    const icons = this.on.online() ? `https://shared.steamstatic.com/community_assets/images/apps/${r.appid}/` : null;
    return [
      ...(r.custom || []).map((c) => ({ ...c, custom: true, mine: true, hidden: false, pct: null, icon: null, at: r.own?.[c.id] || null })),
      ...(r.list || []).map((a) => ({ ...a, mine: !steam, icon: icons && a.icon ? icons + a.icon : null, at: got[a.id] || null })),
    ];
  }

  /** @returns { got, total, rev } or null when there is nothing to count; rev changes with every change */
  summary(g) {
    const items = this.items(g);
    const rev = this.revs.get(g.id) || 0;
    return { got: items.filter((a) => a.at).length, total: items.length, rev };
  }

  /** The latest unlocks across these games. */
  recent(games, count = 6) {
    return games
      .flatMap((g) => this.items(g).filter((a) => a.at > 1).map((a) => ({ g: g.id, name: a.name, desc: a.desc, icon: a.icon, pct: a.pct, at: a.at, id: a.id })))
      .sort((a, b) => b.at - a.at)
      .slice(0, count);
  }

  /** Whether load() would ask Steam's servers. */
  due(g) {
    const appid = appidOf(g);
    const r = this.rec(g.id);
    return !!appid && this.on.online() && (r?.appid !== appid || !r.list || Date.now() - (r.at || 0) > LIST_MAX_AGE);
  }

  /** Fetch the list again next time. */
  expire(id) {
    const r = this.rec(id);
    if (r) r.at = 0;
  }

  /** Get the list of a game from Steam's servers. */
  async load(g) {
    const appid = appidOf(g);
    const list = await fetchList(appid);
    const r = (this.store.data.games[g.id] ||= {});
    if (r.appid !== appid) delete r.steam;
    Object.assign(r, { appid, list, at: Date.now() });
    this.touch(g.id);
  }

  /** Take over what Steam has unlocked. Cheap when its files have not changed. */
  async sync(g, root) {
    if (!g.steam || !root) return;
    const { appid, source } = g.steam;
    const accounts = String(source || '').split('+').filter(Boolean);
    const files = [`UserGameStatsSchema_${appid}.bin`, ...accounts.map((a) => `UserGameStats_${a}_${appid}.bin`)];
    const times = await Promise.all(files.map((f) => fsp.stat(path.join(statsDir(root), f)).then((s) => s.mtimeMs, () => 0)));
    const stamp = `${appid}|${source}|${times.join()}`;
    if (this.stamps.get(g.id) === stamp) return;
    const now = await readSteam(root, accounts, appid);
    if (!now) return;
    this.stamps.set(g.id, stamp);
    const r = (this.store.data.games[g.id] ||= {});
    const before = r.steam?.appid === appid && r.steam.source === source ? r.steam.at : null;
    if (r.appid !== appid || !r.list) Object.assign(r, { appid, list: now.list, at: 0 }); // until the servers answer
    if (!now.found && before) return; // Steam emptied its cache: keep what we know
    if (before && JSON.stringify(before) === JSON.stringify(now.unlocked)) return;
    r.steam = { appid, source, at: now.unlocked };
    this.touch(g.id);
    if (!before) return; // first look: all of this is old news
    const fresh = this.items(g).filter((a) => !a.custom && a.at && !before[a.id] && Date.now() - a.at < FRESH);
    if (fresh.length) this.on.unlocked(g, fresh);
  }

  /** Tick an achievement off, or take that back. */
  set(g, achId, on) {
    const a = this.items(g).find((x) => x.id === achId);
    if (!a) throw new Error('Achievement not found');
    if (!a.mine) throw new Error('Steam keeps track of this one. Unlock it in the game.');
    const own = (this.rec(g.id).own ||= {});
    if (on) own[achId] ||= Date.now();
    else delete own[achId];
    this.touch(g.id);
  }

  add(g, name, desc) {
    name = clean(name, 80);
    if (!name) throw new Error('Give the achievement a name');
    const r = (this.store.data.games[g.id] ||= {});
    const id = `own:${crypto.randomUUID().slice(0, 8)}`;
    (r.custom ||= []).push({ id, name, desc: clean(desc, 200) });
    this.touch(g.id);
    return id;
  }

  /** Only achievements the user made can be removed. */
  remove(g, achId) {
    const r = this.rec(g.id);
    if (!r?.custom?.some((c) => c.id === achId)) return;
    r.custom = r.custom.filter((c) => c.id !== achId);
    if (r.own) delete r.own[achId];
    this.touch(g.id);
  }

  forget(id) {
    delete this.store.data.games[id];
    this.stamps.delete(id);
    this.touch(id);
  }

  flush() {
    this.store.flush();
  }
}

module.exports = { Achievements, RateLimited, parseBinary, readSteam, fetchList, statsDir, STATS_FILE };
