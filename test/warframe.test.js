const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../extensions/warframe/data.js');

const ms = (s) => Date.parse(s);
const date = (s) => ({ $date: { $numberLong: String(ms(s)) } });
const states = (w, t) => Object.fromEntries(D.cycles(w, ms(t)).map((c) => [c.place, `${c.state} ${new Date(c.end).toISOString().slice(11, 19)}`]));

test('the open areas change when they do in the game', () => {
  // Bounties as Warframe sent them; the states are those another service showed at the time.
  const w = { SyndicateMissions: ['CetusSyndicate', 'ZarimanSyndicate'].map((Tag) => ({ Tag, Expiry: date('2026-12-29T21:30:11Z') })) };
  const before = { Cetus: 'Night 19:00:11', 'Cambion Drift': 'Vome 19:00:11', 'Orb Vallis': 'Warm 19:00:08', Zariman: 'Grineer 19:00:11', Duviri: 'Fear 20:00:52' };
  assert.deepEqual(states(w, '2026-12-29T18:55:18Z'), before);
  const after = states(w, '2026-12-29T20:01:00Z');
  assert.equal(after.Cetus, 'Day 20:40:11');
  assert.equal(after.Zariman, 'Corpus 21:30:11');
  assert.equal(after['Orb Vallis'], 'Cold 20:13:28');
  assert.equal(states(w, '2026-12-29T21:31:00Z').Zariman, 'Grineer 00:00:11'); // counted on from old data
});

test('fissures are split by kind, and closed or coming ones are left out', () => {
  const f = (o) => ({ Activation: date('2026-01-01T10:00:00Z'), Expiry: date('2026-01-01T12:00:00Z'), Node: 'A', MissionType: 'MT_INTEL', Modifier: 'VoidT4', ...o });
  const w = { ActiveMissions: [f(), f({ Modifier: 'VoidT1' }), f({ Hard: true }), f({ Expiry: date('2026-01-01T10:30:00Z') }), f({ Activation: date('2026-01-01T11:30:00Z') })], VoidStorms: [{ ...f(), ActiveMissionTier: 'VoidT2' }] };
  const r = D.fissures(w, { A: { value: 'Ara (Mars)', type: 'Skirmish' } }, ms('2026-01-01T11:00:00Z'));
  assert.deepEqual(r.normal.map((x) => x.tier), ['Lith', 'Axi']);
  assert.equal(r.normal[0].mission, 'Spy');
  assert.equal(r.normal[0].place, 'Ara (Mars)');
  assert.equal(r.steel.length, 1);
  assert.equal(r.storms[0].mission, 'Skirmish');
});

test('Baro shows his goods only while he is there', () => {
  const w = { VoidTraders: [{ Activation: date('2026-01-02T00:00:00Z'), Expiry: date('2026-01-04T00:00:00Z'), Node: 'Hub', Manifest: [{ ItemType: '/Lotus/StoreItems/Weapons/X', PrimePrice: 300, RegularPrice: 5 }] }] };
  const names = { '/Lotus/Weapons/X': 'Prisma X' };
  assert.deepEqual(D.trader(w, {}, names, ms('2026-01-01T00:00:00Z')).goods, []);
  const here = D.trader(w, {}, names, ms('2026-01-03T00:00:00Z'));
  assert.deepEqual(here.goods, [{ name: 'Prisma X', ducats: 300, credits: 5 }]);
  assert.equal(D.trader(w, {}, names, ms('2026-01-05T00:00:00Z')), null);
});

test('rewards without a known name are summed up instead of showing internal codes', () => {
  const w = (r) => ({ Alerts: [{ Activation: date('2026-01-01T00:00:00Z'), Expiry: date('2026-01-02T00:00:00Z'), MissionInfo: { missionReward: r } }] });
  const read = (r) => D.alerts(w(r), {}, { '/Lotus/A': 'Forma' }, ms('2026-01-01T12:00:00Z'))[0].reward;
  assert.equal(read({ countedItems: [{ ItemType: '/Lotus/A', ItemCount: 2 }, { ItemType: '/Lotus/HMMedallionF', ItemCount: 150 }], credits: 1000 }), '2 Forma, event items, 1,000 credits');
  assert.equal(read({ items: ['/Lotus/X', '/Lotus/Types/Recipes/Weapons/DeraVandalBarrel'] }), 'Dera Vandal Barrel, event items');
});

test('mastery follows the affinity each kind of item needs', () => {
  assert.equal(D.rankOf(449999, false, 30), 29);
  assert.equal(D.rankOf(450000, false, 30), 30);
  assert.equal(D.rankOf(450000, true, 30), 21);
  assert.equal(D.rankOf(900000, true, 30), 30);
  assert.equal(D.rankOf(800000, false, 40), 40);
  const item = (name, category, o = {}) => ({ uniqueName: name, name, category, type: category, masterable: true, imageName: 'x.png', ...o });
  const { gear } = D.reduceItems([item('Ash', 'Warframes'), item('Kuva Bramma', 'Primary', { maxLevelCap: 40 }), item('Voidrig', 'Warframes', { type: 'Necramech' }), item('Lato Prime', 'Secondary'), item('Braton', 'Primary'), item('Rock', 'Misc', { masterable: false })]);
  const p = D.reduceProfile({ Results: [{ DisplayName: 'Me\uE000', PlayerLevel: 31, LoadOutInventory: { XPInfo: [{ ItemType: 'Ash', XP: 900000 }, { ItemType: 'Kuva Bramma', XP: 450000 }] } }] });
  assert.equal(p.name, 'Me');
  assert.deepEqual(D.mastery(p, gear).map((g) => [g.name, g.state, g.rank]), [['Ash', 'done', 30], ['Kuva Bramma', 'started', 30], ['Voidrig', 'missing', 0], ['Braton', 'missing', 0]]);
  assert.equal(gear[2].max, 40);
  assert.equal(D.rankName(31), 'Legendary 1');
  assert.throws(() => D.reduceProfile({}));
});

test('account IDs and links are found in what people paste', () => {
  const id = '0123456789abcdef01234567';
  assert.equal(D.playerIdFrom(` ${id.toUpperCase()} `), id);
  assert.equal(D.playerIdFrom(`https://x/?playerId=${id}&a=1`), id);
  assert.equal(D.playerIdFrom(`${id}8`), null);
  assert.equal(D.tokenFrom('https://stats.alecaframe.com/stats?publicToken=ab%2Bc%3D%3D'), 'ab+c==');
  assert.equal(D.tokenFrom('  AbCdEf123456 '), 'AbCdEf123456');
  for (const bad of ['', 'hello there', 'https://stats.alecaframe.com/']) assert.equal(D.tokenFrom(bad), null);
});

test('the relic list is read as documented', () => {
  const b = Buffer.alloc(4 + 18);
  b.writeUInt32LE(2, 0);
  b.set([3, 3, 65, 49, 0], 4); // Axi A1 Radiant
  b.writeUInt32LE(300, 9);
  b.set([0, 4, 66, 50, 49], 13); // Lith B21 Exceptional
  b.writeUInt32LE(1, 18);
  const want = [{ tier: 'Axi', state: 'Radiant', name: 'A1', count: 300 }, { tier: 'Lith', state: 'Exceptional', name: 'B21', count: 1 }];
  assert.deepEqual(D.parseRelics(`"${b.toString('base64')}"`), want);
  assert.deepEqual(D.parseRelics(b.toString('base64')), want);
  assert.throws(() => D.parseRelics(b.subarray(0, 15).toString('base64')), /Incomplete/);
});

test('relics are ranked by what opening one brings', () => {
  const drops = D.reduceDrops({ relics: [{ tier: 'Axi', relicName: 'A1', state: 'Intact', rewards: [{ itemName: 'Ash Prime Blueprint', chance: 10 }, { itemName: 'Forma Blueprint', chance: 90 }] }, { tier: 'Requiem', state: 'Intact', rewards: [] }] });
  const prices = D.reducePrices({ data: [{ id: 'a', slug: 'ash_prime', i18n: { en: { name: 'Ash Prime' } } }] }, { payload: { previous_day: [{ item: 'a', median: 50 }] } });
  const mine = [{ tier: 'Neo', name: 'Z9', state: 'Intact', count: 9 }, { tier: 'Axi', name: 'A1', state: 'Intact', count: 1 }];
  const [best, unknown] = D.rateRelics(mine, drops, prices, ['Axi A1']);
  assert.equal(best.value, 5);
  assert.equal(best.vaulted, true);
  assert.equal(best.inside[0].slug, 'ash_prime');
  assert.equal(unknown.value, 0);
});

test('trades are added up by kind', () => {
  const s = D.reduceStats({ publicParts: 3, lastUpdate: '2026-01-02T00:00:00Z', generalDataPoints: null, trades: [{ ts: '2026-01-01T00:00:00Z', type: 0, totalPlat: 40, tx: [{ displayName: 'Ash Prime Set', cnt: 2 }], rx: null }, { ts: '2026-01-02T00:00:00Z', type: 1, totalPlat: 15, tx: [], rx: [{ name: 'Mod', cnt: 1 }] }] });
  assert.deepEqual(s.has, ['trades', 'plat']);
  assert.equal(s.trades[1].gave, '2 Ash Prime Set');
  assert.deepEqual(D.traded(s.trades, 0), { count: 2, earned: 40, spent: 15 });
});
