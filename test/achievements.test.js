const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Achievements, RateLimited, parseBinary, readSteam } = require('../src/achievements');
const { tempDir, put } = require('./helpers');

/** Writes Valve's binary format: objects nest, text and whole numbers are stored as such. */
function binary(o) {
  const body = (x) =>
    Buffer.concat([
      ...Object.entries(x).map(([k, v]) => {
        const key = Buffer.from(`${k}\0`);
        if (typeof v === 'object') return Buffer.concat([Buffer.from([0]), key, body(v)]);
        if (typeof v === 'string') return Buffer.concat([Buffer.from([1]), key, Buffer.from(`${v}\0`)]);
        const n = Buffer.alloc(4);
        n.writeUInt32LE(v);
        return Buffer.concat([Buffer.from([2]), key, n]);
      }),
      Buffer.from([8]),
    ]);
  return body(o);
}

const SEC = 1700000000;
const schema = {
  10: {
    stats: {
      1: { type: 'ACHIEVEMENTS', bits: { 0: { name: 'A', display: { name: { english: 'First', german: 'Erster' }, desc: { english: 'Start' }, hidden: '0', icon: 'a.jpg' } }, 31: { name: 'B', display: { name: 'Last', hidden: '1', icon: '../evil.jpg' } } } },
      2: { type: 'INT', name: 'kills' },
    },
  },
};
const file = (root, name) => path.join(root, 'appcache', 'stats', name);
const progress = (root, account, data, times) => put(file(root, `UserGameStats_${account}_10.bin`), binary({ cache: { crc: 1, 1: { data, AchievementTimes: times } } }));

/** A small library of achievements with a fake server. */
function setup(t, answer = [{ internal_name: 'A', localized_name: 'First', icon: 'a.jpg', player_percent_unlocked: '81.6' }, { internal_name: 'B', localized_name: 'Last', hidden: true, player_percent_unlocked: '2.4' }, { internal_name: 'OLD', archived: true }]) {
  const root = tempDir(t);
  put(file(root, 'UserGameStatsSchema_10.bin'), binary(schema));
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(String(url));
    return typeof answer === 'number' ? { ok: false, status: answer } : { ok: true, status: 200, json: async () => ({ response: { achievements: answer } }) };
  });
  const news = [];
  const on = { online: () => true, changed() {}, unlocked: (g, items) => news.push(items.map((a) => a.id)) };
  const book = new Achievements(path.join(root, 'achievements.json'), on);
  t.after(() => clearTimeout(book.store.timer));
  return { root, asked, news, on, book };
}
const steamGame = { id: 's', name: 'Steam game', steam: { appid: 10, source: '1' } };
const ownGame = { id: 'm', name: 'Own game', info: { appid: 10 } };

test('binary files are read, damaged ones are refused', () => {
  assert.deepEqual(parseBinary(binary({ a: { b: 'x', c: 4294967295 } })), { a: { b: 'x', c: 4294967295 } });
  assert.throws(() => parseBinary(Buffer.from([1, 65, 66])));
  assert.throws(() => parseBinary(Buffer.from([99, 65, 0])));
});

test('reads unlocks of one or several accounts', async (t) => {
  const { root } = setup(t);
  progress(root, 1, 2 ** 31, { 31: SEC + 50 });
  progress(root, 2, 2 ** 31 + 1, { 31: SEC });
  const one = await readSteam(root, ['1'], 10);
  assert.deepEqual(one.unlocked, { B: (SEC + 50) * 1000 });
  assert.deepEqual(one.list.map((a) => [a.name, a.hidden, a.icon]), [['First', false, 'a.jpg'], ['Last', true, null]]);
  assert.deepEqual((await readSteam(root, ['1', '2'], 10)).unlocked, { A: 1, B: SEC * 1000 }); // no date for A
  assert.equal((await readSteam(root, ['3'], 10)).found, false);
  assert.equal(await readSteam(root, ['1'], 11), null);
});

test('Steam games: old unlocks arrive quietly, new ones are announced once', async (t) => {
  const { root, news, book } = setup(t);
  progress(root, 1, 1, { 0: SEC });
  await book.sync(steamGame, root);
  assert.deepEqual([book.summary(steamGame).got, book.summary(steamGame).total], [1, 2]); // works without the server
  assert.deepEqual(news, []);
  const now = Math.floor(Date.now() / 1000);
  progress(root, 1, 2 ** 31 + 1, { 0: SEC, 31: now });
  fs.utimesSync(file(root, 'UserGameStats_1_10.bin'), now + 5, now + 5);
  await book.sync(steamGame, root);
  await book.sync(steamGame, root);
  assert.deepEqual(news, [['B']]);
  // Steam cleared its cache: nothing is lost.
  fs.rmSync(file(root, 'UserGameStats_1_10.bin'));
  await book.sync(steamGame, root);
  assert.equal(book.summary(steamGame).got, 2);
  assert.throws(() => book.set(steamGame, 'A', false), /Steam keeps track/);
});

test('switching the Steam account is not news', async (t) => {
  const { root, news, book } = setup(t);
  progress(root, 1, 0, {});
  progress(root, 2, 1, { 0: Math.floor(Date.now() / 1000) });
  await book.sync(steamGame, root);
  await book.sync({ ...steamGame, steam: { appid: 10, source: '2' } }, root);
  assert.deepEqual(news, []);
});

test('other games: the list is loaded and ticked off by hand, and survives a restart', async (t) => {
  const { root, asked, on, book } = setup(t);
  assert.ok(book.due(ownGame));
  await book.load(ownGame);
  assert.ok(!book.due(ownGame));
  assert.match(asked[0], /appid=10&/);
  assert.deepEqual(book.items(ownGame).map((a) => [a.id, a.mine, a.pct]), [['A', true, 81.6], ['B', true, 2.4]]); // archived one left out
  assert.ok(book.items(ownGame)[0].icon.endsWith('/apps/10/a.jpg'));
  book.set(ownGame, 'A', true);
  book.set(ownGame, 'B', true);
  book.set(ownGame, 'B', false);
  assert.throws(() => book.set(ownGame, 'nope', true), /not found/);
  book.flush();
  const again = new Achievements(path.join(root, 'achievements.json'), on);
  assert.equal(again.summary(ownGame).got, 1);
  assert.deepEqual(again.recent([ownGame]).map((a) => a.name), ['First']);
});

test('own achievements work without any list', async (t) => {
  const { book, on } = setup(t);
  const g = { id: 'x', name: 'Unknown' };
  assert.deepEqual([book.summary(g).total, book.due(g)], [0, false]);
  assert.throws(() => book.add(g, '   '), /name/);
  const id = book.add(g, '  No   deaths ', '');
  assert.equal(book.items(g)[0].name, 'No deaths');
  book.set(g, id, true);
  assert.equal(book.summary(g).got, 1);
  book.remove(g, id);
  assert.deepEqual([book.summary(g).got, book.summary(g).total], [0, 0]);
  await book.load(ownGame);
  book.remove(ownGame, 'A'); // from Steam's list, stays
  assert.equal(book.summary(ownGame).total, 2);
  on.online = () => false; // lookups switched off: no request, no pictures from the net
  assert.ok(book.items(ownGame).every((a) => a.icon === null));
  assert.ok(!book.due(ownGame));
});

test('a throttled server is told apart from other errors', async (t) => {
  const { book } = setup(t, 429);
  await assert.rejects(book.load(ownGame), RateLimited);
  assert.ok(book.due(ownGame));
});
