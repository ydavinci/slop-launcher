'use strict';
/** Turns what the services send into what the page shows. No page, no network. */

const MINUTE = 60e3;
const HOUR = 60 * MINUTE;

const TIERS = { VoidT1: 'Lith', VoidT2: 'Meso', VoidT3: 'Neo', VoidT4: 'Axi', VoidT5: 'Requiem', VoidT6: 'Omnia' };
const MISSIONS = {
  MT_ARENA: 'Rathuum',
  MT_ARTIFACT: 'Disruption',
  MT_ASSAULT: 'Assault',
  MT_ASSASSINATION: 'Assassination',
  MT_CAPTURE: 'Capture',
  MT_CORRUPTION: 'Void Flood',
  MT_DEFENSE: 'Defense',
  MT_DISRUPTION: 'Disruption',
  MT_EVACUATION: 'Defection',
  MT_EXCAVATE: 'Excavation',
  MT_EXTERMINATION: 'Extermination',
  MT_HIVE: 'Hive',
  MT_INTEL: 'Spy',
  MT_LANDSCAPE: 'Free Roam',
  MT_MOBILE_DEFENSE: 'Mobile Defense',
  MT_PURIFY: 'Infested Salvage',
  MT_RESCUE: 'Rescue',
  MT_RETRIEVAL: 'Hijack',
  MT_SABOTAGE: 'Sabotage',
  MT_SURVIVAL: 'Survival',
  MT_TERRITORY: 'Interception',
  MT_VOID_CASCADE: 'Void Cascade',
  MT_ASCENSION: 'Ascension',
  MT_ALCHEMY: 'Alchemy',
  MT_ENDLESS_CAPTURE: 'Legacyte Harvest',
  MT_CONVOY_DEFENSE: 'Convoy',
};
const FACTIONS = { FC_GRINEER: 'Grineer', FC_CORPUS: 'Corpus', FC_INFESTATION: 'Infested', FC_OROKIN: 'Corrupted', FC_SENTIENT: 'Sentient', FC_NARMER: 'Narmer', FC_MITW: 'The Murmur' };

/** "SORTIE_BOSS_LEPHANTIS" -> "Lephantis" */
const readable = (code, prefix) => {
  const s = String(code || '').replace(prefix, '').replaceAll('_', ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const at = (d) => Number(d?.$date?.$numberLong) || 0;
const live = (x, now) => at(x.Activation) <= now && at(x.Expiry) > now;
const mod = (a, b) => ((a % b) + b) % b;

/** The names of things. Blueprints missing from the list have a readable path; other new things do not. */
function itemName(path, names) {
  const p = String(path).replace('/StoreItems', '');
  if (names?.[p]) return names[p];
  if (p.endsWith('/UtilityUnlockerBlueprint')) return 'Exilus Adapter Blueprint';
  return p.includes('/Recipes/') ? p.split('/').pop().replace(/([a-z0-9])([A-Z])/g, '$1 $2') : 'Event item';
}

function reward(r, names) {
  const all = [...(r?.countedItems || []), ...(r?.items || []).map((i) => ({ ItemType: i, ItemCount: 1 }))].map((c) => ({ n: c.ItemCount, name: itemName(c.ItemType, names) }));
  const out = all.filter((i) => i.name !== 'Event item').map((i) => `${i.n > 1 ? `${i.n} ` : ''}${i.name}`);
  if (out.length < all.length) out.push(out.length ? 'event items' : 'Event items');
  if (r?.credits) out.push(`${r.credits.toLocaleString('en')} credits`);
  return out.join(', ');
}

/* -------------------------------------------------------------------- world */

/** Day and night in the open areas. Each: { place, state, end }. */
function cycles(world, now) {
  const turn = 150 * MINUTE;
  // When the current bounties end. Counted on from there if the data is older than that.
  const bounty = (tag) => {
    const end = at(world.SyndicateMissions?.find((s) => s.Tag === tag)?.Expiry);
    return end && now + (mod(end - now, turn) || turn);
  };
  const out = [];

  // Cetus and Deimos: 150 minutes that end with the bounties, the last 50 are night.
  let end = bounty('CetusSyndicate');
  if (end) {
    const night = end - 50 * MINUTE;
    const day = now < night;
    out.push({ place: 'Cetus', state: day ? 'Day' : 'Night', end: day ? night : end });
    out.push({ place: 'Cambion Drift', state: day ? 'Fass' : 'Vome', end: day ? night : end });
  }

  // Orb Vallis runs on its own clock: 400 seconds warm, 1200 cold.
  const loop = 1600e3;
  const since = mod(now - Date.UTC(2026, 1, 4, 19, 46, 48), loop);
  const warm = since < 400e3;
  out.push({ place: 'Orb Vallis', state: warm ? 'Warm' : 'Cold', end: now - since + (warm ? 400e3 : loop) });

  // The Zariman changes hands with every bounty. It is Corpus in the first half of five hours.
  end = bounty('ZarimanSyndicate');
  if (end) {
    // Asked for the middle of the turn, because bounties start some seconds late.
    const corpus = mod(end - turn / 2 - 1655182800000, 2 * turn) < turn;
    out.push({ place: 'Zariman', state: corpus ? 'Corpus' : 'Grineer', end });
  }

  const mood = mod(now - 52e3, 10 * HOUR);
  const n = Math.floor(mood / (2 * HOUR));
  out.push({ place: 'Duviri', state: ['Sorrow', 'Fear', 'Joy', 'Anger', 'Envy'][n], end: now - mood + (n + 1) * 2 * HOUR });
  return out;
}

/** @returns {{ normal, steel, storms }} lists of { tier, mission, place, end }, in the order of the tiers */
function fissures(world, nodes, now) {
  const entry = (tier, type, node, end) => ({
    tier: TIERS[tier] || tier,
    n: Object.keys(TIERS).indexOf(tier),
    mission: MISSIONS[type] || nodes[node]?.type || 'Mission',
    place: placeOf(node, nodes),
    end,
  });
  const sorted = (l) => l.sort((a, b) => a.n - b.n || a.end - b.end);
  const open = (world.ActiveMissions || []).filter((f) => live(f, now));
  const list = (hard) => sorted(open.filter((f) => !!f.Hard === hard).map((f) => entry(f.Modifier, f.MissionType, f.Node, at(f.Expiry))));
  return {
    normal: list(false),
    steel: list(true),
    storms: sorted((world.VoidStorms || []).filter((f) => live(f, now)).map((f) => entry(f.ActiveMissionTier, null, f.Node, at(f.Expiry)))),
  };
}

function placeOf(node, nodes) {
  const v = nodes[node]?.value;
  return v && v !== node ? v : '';
}

/** Where Baro is or will be: { here, place, end, goods } */
function trader(world, nodes, names, now) {
  const t = (world.VoidTraders || []).filter((x) => at(x.Expiry) > now).sort((a, b) => at(a.Activation) - at(b.Activation))[0];
  if (!t) return null;
  const here = at(t.Activation) <= now;
  return {
    here,
    place: placeOf(t.Node, nodes),
    end: at(here ? t.Expiry : t.Activation),
    goods: here ? (t.Manifest || []).map((m) => ({ name: itemName(m.ItemType, names), ducats: m.PrimePrice || 0, credits: m.RegularPrice || 0 })) : [],
  };
}

function hunts(world, nodes, now) {
  const one = (title, s, missions, mission) => s && { title, boss: readable(s.Boss, 'SORTIE_BOSS_'), end: at(s.Expiry), missions: missions.map(mission) };
  const sortie = (world.Sorties || []).find((s) => live(s, now));
  const archon = (world.LiteSorties || []).find((s) => live(s, now));
  const base = (m) => ({ mission: MISSIONS[m.missionType] || 'Mission', place: placeOf(m.node, nodes) });
  return [
    one('Sortie', sortie, sortie?.Variants || [], (m) => ({ ...base(m), extra: readable(m.modifierType, 'SORTIE_MODIFIER_') })),
    one('Archon Hunt', archon, archon?.Missions || [], base),
  ].filter(Boolean);
}

function alerts(world, nodes, names, now) {
  return (world.Alerts || [])
    .filter((a) => live(a, now))
    .map((a) => ({ mission: MISSIONS[a.MissionInfo?.missionType] || 'Mission', place: placeOf(a.MissionInfo?.location, nodes), reward: reward(a.MissionInfo?.missionReward, names), end: at(a.Expiry) }));
}

function invasions(world, nodes, names) {
  return (world.Invasions || [])
    .filter((i) => !i.Completed)
    .map((i) => ({
      place: placeOf(i.Node, nodes),
      sides: [
        { side: FACTIONS[i.Faction] || 'Attackers', reward: reward(i.AttackerReward, names) },
        { side: FACTIONS[i.DefenderFaction] || 'Defenders', reward: reward(i.DefenderReward, names) },
      ].filter((s) => s.reward),
    }));
}

/* ------------------------------------------------------------------ mastery */

const FOUNDERS = ['Excalibur Prime', 'Lato Prime', 'Skana Prime']; // sold in 2013, never again

/** Keeps the few parts of the item list that the page needs. */
function reduceItems(items) {
  const names = {};
  const gear = [];
  const vaulted = [];
  for (const i of items) {
    names[i.uniqueName] = i.name;
    if (i.category === 'Relics' && i.vaulted && i.name.endsWith(' Intact')) vaulted.push(i.name.slice(0, -7));
    if (!i.masterable) continue;
    const body = ['Warframes', 'Sentinels', 'Pets', 'Archwing'].includes(i.category) || i.type === 'K-Drive Component';
    const group = /Zaw|Kitgun|K-Drive/.test(i.type)
      ? 'Modular'
      : i.category === 'Sentinels' || i.category === 'Pets' || i.type === 'Companion Weapon'
        ? 'Companions'
        : i.category.startsWith('Arch')
          ? 'Archwing'
          : i.category;
    gear.push({ id: i.uniqueName, name: i.name, group, img: i.imageName, mr: i.masteryReq || 0, max: i.maxLevelCap || (i.type === 'Necramech' ? 40 : 30), body });
  }
  return { names, gear, vaulted };
}

/** Warframes and companions need twice the affinity of weapons for each rank. */
const rankOf = (xp, body, max) => Math.min(max, Math.floor(Math.sqrt((xp || 0) / (body ? 1000 : 500))));

/** Keeps the few parts of a public profile that the page needs. Throws when it is not one. */
function reduceProfile(p) {
  const r = p?.Results?.[0];
  if (!r) throw new Error('Not a profile');
  const xp = {};
  for (const x of r.LoadOutInventory?.XPInfo || []) xp[x.ItemType] = x.XP;
  // The name can end with an icon of the platform, which is no letter.
  return { name: String(r.DisplayName || '').replace(/[\uE000-\uF8FF]/g, ''), mr: r.PlayerLevel || 0, xp };
}

/** Every item with its rank: { ...gear, rank, state: 'done' | 'started' | 'missing' } */
function mastery(profile, gear) {
  return gear
    .filter((g) => profile.xp[g.id] || !FOUNDERS.includes(g.name))
    .map((g) => {
      const rank = rankOf(profile.xp[g.id], g.body, g.max);
      return { ...g, rank, state: rank >= g.max ? 'done' : g.id in profile.xp ? 'started' : 'missing' };
    });
}

/** The account number in whatever was pasted: the number itself or an address with it. */
const playerIdFrom = (text) => String(text).match(/(?:^|[^0-9a-f])([0-9a-f]{24})(?![0-9a-f])/i)?.[1].toLowerCase() || null;

/** "Mastery Rank 33", and above 30 the name the game uses. */
const rankName = (mr) => (mr > 30 ? `Legendary ${mr - 30}` : `Mastery Rank ${mr}`);

/* --------------------------------------------------------------- AlecaFrame */

/** The token in a share link from AlecaFrame, or the token itself. */
function tokenFrom(text) {
  const s = String(text).trim();
  if (!s) return null;
  if (!/^https?:/i.test(s)) return /^[^\s?&#]{8,}$/.test(s) ? s : null;
  try {
    const q = new URL(s).searchParams;
    return q.get('publicToken') || q.get('token');
  } catch {
    return null;
  }
}

const SHARED = { trades: 1, plat: 2, ducats: 4, endo: 8, credits: 16, account: 32, aya: 64, relics: 128 };

function reduceStats(s) {
  const parts = s.publicParts || 0;
  const points = (s.generalDataPoints || []).map((p) => ({ ...p, t: Date.parse(p.ts) })).sort((a, b) => a.t - b.t);
  const what = (l) => (l || []).map((i) => `${i.cnt > 1 ? `${i.cnt} ` : ''}${i.displayName || i.name || 'Item'}`).join(', ');
  const trades = (s.trades || [])
    .map((t) => ({ t: Date.parse(t.ts), type: t.type, plat: t.totalPlat || 0, gave: what(t.tx), got: what(t.rx), user: t.user || '' }))
    .sort((a, b) => b.t - a.t);
  return {
    has: Object.keys(SHARED).filter((k) => parts & SHARED[k]),
    points: points.map(({ t, plat, ducats, endo, credits, aya }) => ({ t, plat, ducats, endo, credits, aya })),
    trades,
    updated: Date.parse(s.lastUpdate) || 0,
  };
}

/** Platinum from trades since a moment. */
function traded(trades, since) {
  const recent = trades.filter((t) => t.t >= since);
  const total = (type) => recent.filter((t) => t.type === type).reduce((n, t) => n + t.plat, 0);
  return { count: recent.length, earned: total(0), spent: total(1) };
}

/* ------------------------------------------------------------------- relics */

const REFINED = ['Intact', 'Exceptional', 'Flawless', 'Radiant', 'Exceptional', 'Flawless', 'Radiant'];

/** The format is described at https://docs.alecaframe.com/api */
function parseRelics(text) {
  const bytes = Uint8Array.from(atob(String(text).trim().replace(/^"|"$/g, '')), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const n = bytes.length >= 4 ? view.getUint32(0, true) : 0;
  if (bytes.length < 4 + n * 9) throw new Error('Incomplete relic list');
  return Array.from({ length: n }, (_, i) => {
    const o = 4 + i * 9;
    return {
      tier: ['Lith', 'Meso', 'Neo', 'Axi', 'Requiem'][bytes[o]] || 'Other',
      state: REFINED[bytes[o + 1]] || 'Intact',
      name: String.fromCharCode(...bytes.subarray(o + 2, o + 5)).replace(/[\0\s]+/g, ''),
      count: view.getUint32(o + 5, true),
    };
  });
}

/** { "axi a1 intact": [[reward, chance], ...] } */
function reduceDrops(data) {
  const out = {};
  for (const r of data.relics) if (r.relicName) out[`${r.tier} ${r.relicName} ${r.state}`.toLowerCase()] = r.rewards.map((w) => [w.itemName, w.chance]);
  return out;
}

/** { "akstiletto prime barrel": [platinum, slug] }, from what was paid during the last day */
function reducePrices(items, ducats) {
  const paid = new Map(ducats.payload.previous_day.map((d) => [d.item, d.median]));
  const out = {};
  for (const i of items.data) if (paid.has(i.id)) out[i.i18n.en.name.toLowerCase()] = [paid.get(i.id), i.slug];
  return out;
}

const priceOf = (name, prices) => prices[name.toLowerCase()] || prices[name.toLowerCase().replace(/ blueprint$/, '')] || null;

/** Adds what is inside and what opening one brings on average, best first. */
function rateRelics(relics, drops, prices, vaulted) {
  const closed = new Set(vaulted);
  return relics
    .map((r) => {
      const inside = (drops[`${r.tier} ${r.name} ${r.state}`.toLowerCase()] || [])
        .map(([name, chance]) => {
          const p = priceOf(name, prices);
          return { name, chance, plat: p?.[0] ?? null, slug: p?.[1] || null };
        })
        .sort((a, b) => (b.plat || 0) - (a.plat || 0));
      return { ...r, inside, value: inside.reduce((n, i) => n + ((i.plat || 0) * i.chance) / 100, 0), vaulted: closed.has(`${r.tier} ${r.name}`) };
    })
    .sort((a, b) => b.value - a.value || b.count - a.count);
}

if (typeof module !== 'undefined')
  module.exports = { cycles, fissures, trader, hunts, alerts, invasions, itemName, reduceItems, reduceProfile, rankOf, mastery, playerIdFrom, rankName, tokenFrom, reduceStats, traded, parseRelics, reduceDrops, reducePrices, rateRelics };
