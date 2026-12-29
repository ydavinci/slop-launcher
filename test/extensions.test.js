const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Extensions, checkEntry, allowed, newer } = require('../src/extensions');
const { catalogue, root: published } = require('../scripts/extensions');

let tmp, offer, ext;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Offers an extension with these files, as the repository would. */
function publish(files, more = {}) {
  const entry = { id: 'demo', name: 'Demo', version: '1.0.0', api: 1, appids: [1], connect: ['https://api.example.com/v1/'], links: ['https://example.com/'], programs: ['Helper'], files: {}, ...more };
  fs.mkdirSync(path.join(offer, 'demo'), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(offer, 'demo', name), text);
    entry.files[name] = { sha256: sha(text), size: text.length };
  }
  fs.writeFileSync(path.join(offer, 'index.json'), JSON.stringify({ extensions: [entry] }));
  return entry;
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slop-ext-'));
  offer = path.join(tmp, 'offer');
  ext = new Extensions(path.join(tmp, 'mine'), { changed() {}, local: offer });
});
afterEach(() => {
  clearTimeout(ext.store.timer);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the published catalogue matches the files next to it', () => {
  assert.equal(fs.readFileSync(path.join(published, 'index.json'), 'utf8'), catalogue(), 'run "npm run extensions"');
});

test('an extension is installed, updated and removed with its data', async () => {
  publish({ 'index.html': 'one' });
  await ext.refresh();
  assert.equal(ext.list()[0].installed, false);
  await assert.rejects(ext.serve('demo', 'index.html'), /not installed/);
  await ext.install('demo');
  const page = await ext.serve('demo', 'index.html');
  assert.equal(page.body.toString(), 'one');
  assert.match(page.headers['Content-Security-Policy'], /^sandbox allow-scripts; default-src 'none'/);

  await ext.set('demo', 'account', { a: 1 });
  publish({ 'index.html': 'two' }, { version: '1.0.10' });
  await ext.refresh();
  assert.equal(ext.list()[0].update.version, '1.0.10');
  await ext.install('demo');
  assert.equal((await ext.serve('demo', 'index.html')).body.toString(), 'two');
  assert.deepEqual(await ext.get('demo', 'account'), { a: 1 });
  assert.equal(ext.list()[0].update, null);

  await ext.remove('demo');
  assert.equal(fs.existsSync(ext.dir('demo')) || fs.existsSync(ext.dataDir('demo')), false);
  await assert.rejects(ext.get('demo', 'account'), /not installed/);
});

test('a file that was changed on the way is refused and the old version stays', async () => {
  publish({ 'index.html': 'one' });
  await ext.refresh();
  await ext.install('demo');
  publish({ 'index.html': 'two' }, { version: '1.1.0' });
  await ext.refresh();
  fs.writeFileSync(path.join(offer, 'demo', 'index.html'), 'evil');
  await assert.rejects(ext.install('demo'), /checksum/);
  assert.equal((await ext.serve('demo', 'index.html')).body.toString(), 'one');
  assert.equal(ext.list()[0].version, '1.0.0');
});

test('extensions made for a newer launcher are shown but not installed', async () => {
  publish({ 'index.html': 'x' }, { api: 99 });
  await ext.refresh();
  assert.equal(ext.list()[0].fits, false);
  await assert.rejects(ext.install('demo'), /newer version/);
});

test('damaged entries are dropped', async () => {
  const good = publish({ 'index.html': 'x' });
  const bad = [{ id: '../up' }, { id: 'kit' }, { connect: ['http://example.com/'] }, { connect: ["https://a.com/ 'unsafe-eval'"] }, { images: ['https://*/'] }, { programs: ['..\\cmd'] }, { mods: 730 }, { mods: 1422450 }, { page: { label: 'x', file: 'gone.html' } }, { page: { label: '<b>', file: 'index.html' } }, { files: { ...good.files, '../../x.js': good.files['index.html'] } }, { files: {} }];
  for (const b of bad) assert.throws(() => checkEntry({ ...good, ...b }), /damaged/, JSON.stringify(b));
  fs.writeFileSync(path.join(offer, 'index.json'), JSON.stringify({ extensions: [{ ...good, id: '../up' }, good, null] }));
  await ext.refresh();
  assert.deepEqual(ext.list().map((e) => e.id), ['demo']);
});

test('only listed addresses are reached', async (t) => {
  const list = ['https://api.example.com/v1/'];
  assert.ok(allowed('https://api.example.com/v1/x?y=1', list));
  for (const url of ['https://api.example.com/v2/', 'https://api.example.com/v1/../admin', 'https://api.example.com.evil.net/v1/', 'https://api.example.com@evil.net/v1/', 'http://api.example.com/v1/', 'file:///c:/', 'nonsense']) assert.equal(allowed(url, list), false, url);

  publish({ 'index.html': 'x' });
  await ext.refresh();
  await ext.install('demo');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, o) => (calls.push([url, o]), new Response('{"ok":1}', { status: 200 })));
  assert.deepEqual(await ext.fetch('demo', 'https://api.example.com/v1/a'), { status: 200, text: '{"ok":1}' });
  assert.equal(calls[0][1].redirect, 'error');
  await assert.rejects(ext.fetch('demo', 'https://evil.net/'), /may not connect/);
  assert.equal(calls.length, 1);
  assert.throws(() => ext.link('demo', 'https://evil.net/'), /may not open/);
  assert.throws(() => ext.link('demo', 'file:///c:/windows'), /may not open/);
});

test('an extension cannot leave its folder or start other programs', async () => {
  publish({ 'index.html': 'x' });
  await ext.refresh();
  await ext.install('demo');
  await assert.rejects(ext.set('demo', '../../library', {}), /Invalid name/);
  await assert.rejects(ext.serve('demo', '../../extensions.json'), /No such file/);
  await assert.rejects(ext.serve('demo', 'constructor'), /No such file/);
  await assert.rejects(ext.get('constructor', 'a'), /not installed/);
  await assert.rejects(ext.program('demo', 'cmd', [tmp]), /may not start/);
  assert.equal(await ext.program('demo', 'Helper', [tmp]), null);
  fs.mkdirSync(path.join(tmp, 'menu', 'Sub'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'menu', 'Sub', 'helper.lnk'), '');
  assert.equal(await ext.program('demo', 'Helper', [path.join(tmp, 'menu')]), path.join(tmp, 'menu', 'Sub', 'helper.lnk'));
});

test('only an extension with that right manages mods', async () => {
  publish({ 'index.html': 'x' });
  await ext.refresh();
  await ext.install('demo');
  assert.throws(() => ext.mods('demo'), /may not manage mods/);
  publish({ 'index.html': 'x' }, { appids: [1422450], mods: 1422450, version: '1.0.1' });
  await ext.refresh();
  await ext.install('demo');
  ext.mods('demo');
});

test('versions are compared as numbers', () => {
  assert.ok(newer('1.0.10', '1.0.9') && newer('2.0.0', '1.9.9'));
  assert.ok(!newer('1.0.0', '1.0.0') && !newer('1.9.0', '1.10.0'));
});
