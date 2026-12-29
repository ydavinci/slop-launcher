const { test, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Mods, addPath, dropPath, hasPath, gameinfoFor, readVpk, groupVpks, successor } = require('../src/mods');

const PLAIN = '"GameInfo"\r\n{\r\n\tFileSystem\r\n\t{\r\n\t\tSearchPaths\r\n\t\t{\r\n\t\t\t// language\r\n\t\t\tGame_LowViolence\tcitadel_lv\r\n\r\n\t\t\tGame\t\t\t\tcitadel\r\n\t\t\tGame\t\t\t\tcore\r\n\t\t}\r\n\t}\r\n}\r\n';
const MANAGED = PLAIN.replace('\t\t\tGame\t\t\t\tcitadel\r\n', '            Game                citadel/addons\r\n            Mod                 citadel\r\n            Write               citadel\r\n            Game                citadel\r\n');

/** A VPK that lists these files. */
function vpk(files) {
  const parts = [];
  for (const f of files) {
    const { dir, name, ext } = path.posix.parse(f);
    const entry = Buffer.alloc(18);
    entry.writeUInt16LE(3, 4); // three bytes start in the list
    parts.push(Buffer.from(`${ext.slice(1)}\0${dir || ' '}\0${name}\0`), entry, Buffer.from('abc'), Buffer.from('\0\0'));
  }
  const tree = Buffer.concat([...parts, Buffer.from('\0')]);
  const head = Buffer.alloc(28);
  head.writeUInt32LE(0x55aa1234, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(tree.length, 8);
  return Buffer.concat([head, tree]);
}

function archive(files, name = 'mod.zip') {
  const dir = fs.mkdtempSync(path.join(tmp, 'arc-'));
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, 'in', f)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'in', f), body);
  }
  execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', path.join(dir, name), '-C', path.join(dir, 'in'), '.']);
  return fs.readFileSync(path.join(dir, name));
}

let tmp, root, mods, running, web, said;

/** GameBanana with one mod, number 1, and these files. */
function offer(files, more = {}) {
  web = {
    _sName: 'Blue Haze',
    _aGame: { _idRow: 20948 },
    _aSubmitter: { _sName: 'Ann' },
    _aFiles: files.map(({ body, ...f }, i) => ({ _idRow: 10 + i, _sFile: 'mod.zip', _nFilesize: body.length, _tsDateAdded: 5, _sDownloadUrl: `https://gamebanana.com/dl/${10 + i}`, _sMd5Checksum: crypto.createHash('md5').update(body).digest('hex'), _sAvState: 'done', _sAvResult: 'clean', body, ...f })),
    ...more,
  };
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slop-mods-'));
  root = path.join(tmp, 'game', 'citadel');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'gameinfo.gi'), PLAIN);
  running = false;
  said = [];
  mods = new Mods({ folder: () => tmp, running: async () => running, say: (m) => said.push(m), pause: 20 });
  mock.method(globalThis, 'fetch', async (url) => {
    const u = new URL(url);
    if (u.pathname.startsWith('/apiv11/')) return Response.json(web);
    if (u.pathname.startsWith('/dl/')) return new Response(null, { status: 302, headers: { location: web.away || `https://files.gamebanana.com/mods/${u.pathname.split('/').pop()}` } });
    return new Response(web._aFiles.find((f) => u.pathname.endsWith(`/${f._idRow}`)).body);
  });
});
afterEach(() => {
  mock.restoreAll();
  fs.rmSync(tmp, { recursive: true, force: true });
});
/** Waits until nothing is being installed, or something waits for an answer. */
const done = async () => {
  for (let i = 0; mods.jobs.some((j) => j.step !== 'choose'); i++) {
    assert.ok(i < 500, 'still busy');
    await new Promise((r) => setTimeout(r, 10));
  }
  await mods.line;
};
const install = async (...a) => (mods.install(...a), await done());
const pak = (...f) => archive({ 'pak01_dir.vpk': vpk(f) });
/** Which file inside a VPK sits at which number, to see what really moved. */
const slots = async () => Object.fromEntries(await Promise.all(files().map(async (f) => [f.slice(0, 5), (await readVpk(path.join(root, 'slop_addons', f)))[0]])));
const info = () => fs.readFileSync(path.join(root, 'gameinfo.gi'), 'latin1');
const files = () => (fs.existsSync(path.join(root, 'slop_addons')) ? fs.readdirSync(path.join(root, 'slop_addons')).filter((f) => f.endsWith('.vpk')).sort() : []);

test('gameinfo.gi gets our folder first and is restored exactly', () => {
  for (const before of [PLAIN, MANAGED, PLAIN.replaceAll('\r\n', '\n')]) {
    const after = addPath(before);
    const paths = after.match(/^[ \t]*(Game|Mod|Write)[ \t]+\S+/gm).map((l) => l.trim().split(/\s+/).join(' '));
    assert.equal(paths[0], 'Game citadel/slop_addons');
    assert.equal(paths.filter((p) => p === 'Mod citadel').length, 1);
    assert.equal(paths.filter((p) => p === 'Write citadel').length, 1);
    assert.ok(hasPath(after) && !hasPath(before));
    assert.equal(addPath(after), after); // twice changes nothing
    assert.equal(dropPath(after), before);
    assert.equal(/[^\r]\n/.test(after), /[^\r]\n/.test(before));
  }
  assert.throws(() => addPath('"GameInfo"\n{\n}\n'), /left alone/);
  assert.throws(() => addPath('SearchPaths\n{\n}\n'), /left alone/);
});

test('VPK lists are read, other files are refused', async () => {
  const f = path.join(tmp, 'a.vpk');
  fs.writeFileSync(f, vpk(['models/Haze.vmdl_c', 'readme.txt']));
  assert.deepEqual(await readVpk(f), ['models/haze.vmdl_c', 'readme.txt']);
  for (const bad of [Buffer.from('MZ this is a program, not a mod, whatever its name says'), Buffer.alloc(0), vpk(['a/b.c']).subarray(0, 40)]) {
    fs.writeFileSync(f, bad);
    await assert.rejects(readVpk(f));
  }
});

test('the parts of a split VPK stay together', () => {
  const g = groupVpks(['x/pak01_dir.vpk', 'x/pak01_000.vpk', 'x/pak01_001.vpk', 'y/pak01_dir.vpk', 'skin.vpk', 'top_100.vpk', 'mod_v2.vpk'].map((p) => ({ path: p, size: 1 })));
  assert.deepEqual(g.map((x) => Object.keys(x.parts).sort().join()), ['dir', 'dir', 'dir', '000,001,dir', 'dir']);
});

test('playing without mods pauses every mod manager, and can be undone exactly', () => {
  for (const before of [PLAIN, MANAGED]) {
    const vanilla = gameinfoFor(before, 'vanilla', true);
    const paths = vanilla.match(/^[ \t]*Game[ \t]+\S+/gm).map((l) => l.trim().split(/\s+/)[1]);
    assert.deepEqual(paths, ['citadel', 'core']);
    assert.equal(gameinfoFor(vanilla, 'vanilla', true), vanilla);
    assert.equal(gameinfoFor(vanilla, 'mods', false), before);
    assert.equal(gameinfoFor(vanilla, 'mods', true), addPath(before));
  }
});

test('a mod is installed, switched and removed', async () => {
  offer([{ body: archive({ 'folder/pak07_dir.vpk': vpk(['models/b.vmdl_c', 'sounds/x.vsnd_c']), 'run.exe': 'MZ', 'read me.txt': 'hi' }) }], { _aSuperCategory: { _idRow: 33295, _sName: 'Skins' }, _aCategory: { _idRow: 1, _sName: 'Haze' } });
  await install(1, 10);
  assert.deepEqual(files(), ['pak01_dir.vpk']);
  assert.ok(hasPath(info()));
  assert.equal(fs.readFileSync(path.join(root, 'gameinfo.gi.before-slop'), 'latin1'), PLAIN);
  assert.deepEqual(said, ['“Blue Haze” is installed']);
  let s = await mods.state();
  assert.deepEqual([s.mode, s.jobs.length, s.mods.length], ['mods', 0, 1]);
  assert.deepEqual([s.mods[0].name, s.mods[0].by, s.mods[0].hero, s.mods[0].kind, s.mods[0].on, s.mods[0].touches], ['Blue Haze', 'Ann', 'Haze', 'Skins', true, ['Models', 'Sounds']]);
  assert.deepEqual([s.history[0].name, s.history[0].error], ['Blue Haze', null]);
  assert.deepEqual(await mods.files('10-0'), ['models/b.vmdl_c', 'sounds/x.vsnd_c']);

  await mods.set('10-0', false);
  assert.deepEqual(files(), ['10-0_dir.vpk']);
  await install(1, 10); // again: replaces itself, and stays off
  assert.deepEqual(files(), ['10-0_dir.vpk']);
  await mods.set('10-0', true);
  assert.deepEqual(files(), ['pak01_dir.vpk']);
  await mods.rename('10-0', ' My Haze ');
  assert.equal((await mods.state()).mods[0].name, 'My Haze');

  await mods.mode('vanilla');
  assert.equal(info(), PLAIN);
  assert.equal((await mods.state()).mode, 'vanilla');
  await mods.mode('mods');
  assert.ok(hasPath(info()));
  await assert.rejects(mods.mode('other'), /Unknown/);
  await mods.remove('10-0');
  assert.deepEqual(files(), []);
  assert.equal(info(), PLAIN); // nothing to look for any more
  await assert.rejects(mods.remove('10-0'), /not installed/);
  await assert.rejects(mods.set('constructor', true), /not installed/);
  await mods.clear();
  assert.equal(fs.existsSync(path.join(root, 'slop_addons')), false);
});

test('the order decides the numbers, and mods can swap', async () => {
  offer(['a', 'b', 'c'].map((n) => ({ body: pak(`${n}.x`), _sFile: `${n}.zip` })));
  for (const f of [10, 11, 12]) await install(1, f);
  assert.deepEqual(await slots(), { pak01: 'c.x', pak02: 'b.x', pak03: 'a.x' }); // new ones first
  await mods.order(['10-0', '12-0', '11-0']);
  assert.deepEqual(await slots(), { pak01: 'a.x', pak02: 'c.x', pak03: 'b.x' });
  await mods.set(['10-0', '11-0'], false);
  assert.deepEqual(await slots(), { '10-0_': 'a.x', '11-0_': 'b.x', pak01: 'c.x' });
  await mods.set(['11-0', '10-0'], true); // back to their places
  assert.deepEqual(await slots(), { pak01: 'a.x', pak02: 'c.x', pak03: 'b.x' });
  // A file someone else put there keeps its number.
  await mods.set('10-0', false);
  await mods.set('12-0', false);
  await mods.set('11-0', false);
  fs.writeFileSync(path.join(root, 'slop_addons', 'pak01_dir.vpk'), vpk(['mine.x']));
  await mods.set(['10-0', '11-0'], true);
  assert.deepEqual(await slots(), { '12-0_': 'c.x', pak01: 'mine.x', pak02: 'a.x', pak03: 'b.x' });
  await mods.clear();
  assert.deepEqual(files(), ['pak01_dir.vpk']);
});

test('when a file cannot be moved, nothing is moved', async () => {
  offer(['a', 'b'].map((n) => ({ body: pak(`${n}.x`), _sFile: `${n}.zip` })));
  for (const f of [10, 11]) await install(1, f);
  const before = await slots();
  const real = fs.promises.rename;
  let n = 0;
  mock.method(fs.promises, 'rename', (a, b) => (b.endsWith('.vpk') && ++n === 3 ? Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' })) : real(a, b)));
  await assert.rejects(mods.order(['10-0', '11-0']), /Windows would not let/);
  assert.deepEqual(await slots(), before);
  assert.deepEqual((await mods.load()).order, ['11-0', '10-0']);
});

test('sets remember which mods are on', async () => {
  offer(['a', 'b'].map((n) => ({ body: pak(`${n}.x`), _sFile: `${n}.zip` })));
  for (const f of [10, 11]) await install(1, f);
  const all = await mods.saveSet('All');
  await mods.set('10-0', false);
  const one = await mods.saveSet('One');
  let { sets } = await mods.state();
  assert.deepEqual(sets.map((s) => [s.name, s.keys.length, s.active]), [['All', 2, false], ['One', 1, true]]);
  await mods.useSet(all);
  assert.deepEqual((await mods.state()).mods.map((m) => m.on), [true, true]);
  await mods.useSet(one);
  assert.deepEqual((await mods.state()).mods.map((m) => m.on), [true, false]);
  await mods.saveSet('Only b', one);
  await mods.saveSet(null, all); // now what is on
  await mods.remove('11-0');
  ({ sets } = await mods.state());
  assert.deepEqual(sets.map((s) => [s.name, s.keys]), [['All', []], ['Only b', []]]);
  await mods.removeSet(one);
  await assert.rejects(mods.useSet(one), /no longer exists/);
  await assert.rejects(mods.saveSet('  '), /name/);
});

test('of several versions only the chosen ones are installed', async () => {
  offer([{ body: archive({ 'Red/pak01_dir.vpk': vpk(['a.b']), 'Red/pak01_000.vpk': 'data', 'Blue/pak01_dir.vpk': vpk(['a.b']) }) }]);
  await install(1, 10);
  const [job] = (await mods.state()).jobs;
  assert.deepEqual(job.choices.map((c) => c.name), ['Blue', 'Red']);
  assert.ok(!JSON.stringify(job).includes(path.basename(tmp))); // no paths for the page
  assert.equal(mods.install(1, 10), job.id); // not twice
  await assert.rejects(mods.choose(job.id, [7]), /at least one/);
  running = true;
  await mods.choose(job.id, [1]);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal((await mods.state()).jobs[0].step, 'held'); // waits for the game to close
  assert.deepEqual(files(), []);
  running = false;
  await done();
  assert.deepEqual(files(), ['pak01_000.vpk', 'pak01_dir.vpk']);
  assert.equal((await mods.state()).mods[0].variant, 'Red');
});

test('several mods are fetched, two at a time, and one can be cancelled', async () => {
  offer(['a', 'b', 'c', 'd'].map((n) => ({ body: pak(`${n}.x`), _sFile: `${n}.zip` })));
  const ids = [10, 11, 12, 13].map((f) => mods.install(1, f));
  assert.deepEqual(mods.jobs.map((j) => j.step), ['download', 'download', 'wait', 'wait']);
  mods.cancel(ids[3]);
  mods.cancel(ids[0]);
  await done();
  assert.deepEqual((await mods.state()).mods.map((m) => m.key).sort(), ['11-0', '12-0']);
  assert.deepEqual((await mods.state()).history.map((h) => h.error), [null, null]); // cancelled ones are not kept
  assert.throws(() => mods.cancel(ids[0]), /already finished/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'slop_addons', 'work')), []);
  await mods.forgetHistory();
  assert.deepEqual((await mods.state()).history, []);
});

test('nothing is installed that is unchecked, changed, foreign or not a mod', async () => {
  const body = pak('a.b');
  const cases = [
    [[{ body, _sAvResult: 'infected' }], {}, /virus scan/],
    [[{ body, _sAvState: 'pending', _sAvResult: undefined }], {}, /virus scan/],
    [[{ body, _sMd5Checksum: '0'.repeat(32) }], {}, /intact/],
    [[{ body, _nFilesize: 10 }], {}, /larger than announced/],
    [[{ body }], { away: 'https://evil.example/mod.zip' }, /away from GameBanana/],
    [[{ body }], { away: 'http://files.gamebanana.com/mods/10' }, /away from GameBanana/],
    [[{ body }], { _aGame: { _idRow: 1 } }, /not for Deadlock/],
    [[{ body: archive({ 'setup.exe': 'MZ' }) }], {}, /no VPK/],
    [[{ body: archive({ 'pak01_dir.vpk': 'MZ not a vpk at all, but it has the name' }) }], {}, /damaged/],
    [[{ body: Buffer.from('not an archive') }], {}, /could not open/],
  ];
  for (const [f, more, why] of cases) {
    offer(f, more);
    await install(1, 10);
    const s = await mods.state();
    assert.match(s.history[0].error, why);
    assert.match(said.at(-1), why);
    assert.deepEqual([files(), s.mods, info()], [[], [], PLAIN]);
  }
});

test('files from this PC, also in parts', async () => {
  const dir = path.join(tmp, 'mine');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'cool_dir.vpk'), vpk(['a.b']));
  fs.writeFileSync(path.join(dir, 'cool_000.vpk'), 'data');
  fs.writeFileSync(path.join(dir, 'other_000.vpk'), 'not mine');
  fs.writeFileSync(path.join(dir, 'Zipped.zip'), pak('c.d'));
  mods.add([path.join(dir, 'cool_dir.vpk'), path.join(dir, 'Zipped.zip')]);
  await done();
  assert.deepEqual((await mods.state()).mods.map((m) => m.name).sort(), ['Zipped', 'cool']);
  assert.equal(files().length, 3);
  assert.equal(fs.readdirSync(dir).length, 4); // copied, not moved
});

test('newer versions are found', () => {
  const f = (_idRow, _sFile, day, _sDescription = '') => ({ _idRow, _sFile, _tsDateAdded: day, _sDescription });
  const mine = { file: 1, fileName: 'haze_red_v1_d0d08.rar', about: '', date: 1000 };
  assert.equal(successor(mine, [f(1, 'haze_red_v1_d0d08.rar', 1)]), null);
  assert.deepEqual(successor(mine, [f(1, 'haze_red_v1_d0d08.rar', 1), f(2, 'haze_red_v2_aaaaa.rar', 5)]), { file: 2, date: 5000 });
  assert.equal(successor(mine, [f(1, 'haze_red_v1_d0d08.rar', 1), f(2, 'haze_blue_v1_aaaaa.rar', 5)]), null); // another variant
  assert.deepEqual(successor(mine, [f(3, 'haze_blue.rar', 6), f(2, 'haze_red_1.2.zip', 5)]), { file: 2, date: 5000 });
  assert.deepEqual(successor(mine, [f(2, 'final.zip', 5)]), { file: 2, date: 5000 });
  assert.deepEqual(successor(mine, [f(2, 'one.zip', 5), f(3, 'two.zip', 6)]), { file: null, date: 6000 }); // the person decides
});

test('an update takes the place, state and variant of the old version', async () => {
  const both = (x) => archive({ 'Red/pak01_dir.vpk': vpk([`red${x}.x`]), 'Blue/pak01_dir.vpk': vpk([`blue${x}.x`]) });
  offer([{ body: both(1), _sFile: 'skin_v1.zip' }, { body: pak('b.x'), _sFile: 'other.zip' }]);
  await install(1, 10);
  await mods.choose(mods.jobs[0].id, [1]);
  await done();
  await install(1, 11);
  const set = await mods.saveSet('Mine');
  assert.equal(await mods.check(), 0);
  offer([{ body: both(1) }, { body: pak('b.x'), _sFile: 'other.zip' }, { body: both(2), _sFile: 'skin_v2.zip', _tsDateAdded: 9 }]);
  web._aFiles.shift();
  assert.equal(await mods.check(), 1);
  const old = (await mods.state()).mods.find((m) => m.update);
  assert.deepEqual([old.key, old.update.file], ['10-1', 12]);
  await install(1, 12, old.key);
  assert.deepEqual(await slots(), { pak01: 'b.x', pak02: 'red2.x' });
  const s = await mods.state();
  assert.deepEqual(s.mods.map((m) => [m.key, m.variant, m.update]), [['11-0', '', null], ['12-1', 'Red', null]]);
  assert.deepEqual([s.sets[0].id, s.sets[0].active], [set, true]);

  mock.method(globalThis, 'fetch', async () => Promise.reject(new Error('offline')));
  await assert.rejects(mods.check(), /could not be reached/);
});

test('mods that change the same files are pointed out, also those of other managers', async () => {
  fs.writeFileSync(path.join(root, 'gameinfo.gi'), MANAGED);
  fs.mkdirSync(path.join(root, 'addons'));
  fs.writeFileSync(path.join(root, 'addons', 'pak03_dir.vpk'), vpk(['x.y', 'both.z']));
  fs.writeFileSync(path.join(root, 'addons', '55_pak03_dir.vpk'), vpk(['a.b'])); // switched off there
  fs.writeFileSync(path.join(root, 'addons', '.dmm.json'), JSON.stringify({ mods: { 77: { currentVpks: ['pak03_dir.vpk'] } } }));
  offer([{ body: pak('a.b', 'both.z') }, { body: pak('a.b'), _sFile: 'red.zip' }]);
  await install(1, 10);
  web._sName = 'Red Haze';
  await install(1, 11);
  const s = await mods.state();
  const of = (n) => s.mods.find((m) => m.name === n).clash;
  assert.deepEqual(s.others, [{ pak: 'pak03_dir.vpk', mod: 77 }]);
  assert.deepEqual(of('Blue Haze'), [
    { key: '11-0', name: 'Red Haze', variant: '', files: 1, wins: false },
    { pak: 'pak03_dir.vpk', mod: 77, files: 1, wins: true },
  ]);
  assert.deepEqual(of('Red Haze').map((c) => [c.key, c.wins]), [['10-0', true]]);
  await mods.set('11-0', false);
  assert.deepEqual((await mods.state()).mods.map((m) => m.clash.length), [0, 1]);
  await mods.mode('vanilla');
  assert.ok(!/^\s*Game\s+citadel\//m.test(info()));
  await mods.clear();
  assert.equal(fs.readdirSync(path.join(root, 'addons')).length, 3); // theirs are untouched
  assert.equal(info(), MANAGED);
});

test('the mods of other managers can be switched off while ours stay on', async () => {
  fs.writeFileSync(path.join(root, 'gameinfo.gi'), MANAGED);
  fs.mkdirSync(path.join(root, 'addons'));
  fs.writeFileSync(path.join(root, 'addons', 'pak03_dir.vpk'), vpk(['a.b']));
  offer([{ body: pak('a.b') }]);
  await install(1, 10);
  const both = info();
  const paths = () => (info().match(/^[ \t]*Game[ \t]+citadel\/\S+/gm) || []).map((l) => l.trim().split(/\s+/)[1]);
  assert.ok(paths().length > 1);
  assert.equal((await mods.state()).mods[0].clash.length, 1);

  await mods.loadOthers(false);
  assert.deepEqual(paths(), ['citadel/slop_addons']);
  let s = await mods.state();
  assert.deepEqual([s.withOthers, s.others.length, s.mods[0].clash.length, s.mode], [false, 1, 0, 'mods']);
  await mods.mode('vanilla');
  assert.deepEqual(paths(), []);
  await mods.mode('mods'); // does not bring them back
  assert.deepEqual(paths(), ['citadel/slop_addons']);
  fs.writeFileSync(path.join(root, 'gameinfo.gi'), MANAGED); // their manager puts its lines back
  await mods.ensure();
  assert.deepEqual(paths(), ['citadel/slop_addons']);

  running = true;
  await assert.rejects(mods.loadOthers(true), /Close Deadlock/);
  running = false;
  assert.equal((await mods.state()).withOthers, false);
  await mods.loadOthers(true);
  assert.equal(info(), both);

  await mods.loadOthers(false);
  await mods.clear();
  assert.equal(info(), MANAGED);
  assert.equal(fs.readdirSync(path.join(root, 'addons')).length, 1);
});

test('before the game starts, gameinfo.gi is made to fit again', async () => {
  await mods.ensure();
  assert.equal(info(), PLAIN); // nothing was ever chosen
  offer([{ body: pak('a.b') }]);
  await install(1, 10);
  fs.writeFileSync(path.join(root, 'gameinfo.gi'), PLAIN); // a game update
  await mods.ensure();
  assert.ok(hasPath(info()));
  await mods.mode('vanilla');
  fs.writeFileSync(path.join(root, 'gameinfo.gi'), MANAGED); // another manager
  await mods.ensure();
  assert.ok(!/^\s*Game\s+citadel\//m.test(info()));
  running = true;
  await assert.rejects(mods.set('10-0', false), /Close Deadlock/);
});

test('a download that hangs can be cancelled', async () => {
  offer([{ body: pak('a.b') }]);
  const real = globalThis.fetch;
  mock.method(globalThis, 'fetch', async (url, o) => {
    if (!String(url).includes('files.')) return real(url, o);
    return new Response(new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array(5)), o.signal.addEventListener('abort', () => c.error(o.signal.reason))) }));
  });
  const id = mods.install(1, 10);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(mods.jobs[0].done, 5);
  mods.cancel(id);
  await done();
  assert.deepEqual([files(), said], [[], []]);
});
