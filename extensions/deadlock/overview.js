'use strict';
/** The short version on Deadlock's own page: what will load, and the way to the manager. */

let state = null;
let problem = '';
let timer;

function draw() {
  if (!state) return morph($('#view'), `<div class="cells"><div class="cell quiet">${problem ? esc(problem) : '<span class="spinner"></span>Looking at your mods'}</div></div>`);
  const { mode, mods, sets, jobs } = state;
  const theirs = othersIn(state);
  const on = mods.filter((m) => m.on).length;
  const news = mods.filter((m) => m.update).length;
  const load = [on && count(on, 'mod'), theirs && `${num(theirs)} from another mod manager`].filter(Boolean).join(' and ');
  const none = mods.length || state.others.length ? 'Deadlock starts without any mods' : 'No mods yet. Find some under Browse';
  const line = mode === 'vanilla' || !load ? none : `Deadlock starts with ${load}`;
  const more = [jobs.length && `${count(jobs.length, 'download')} running`, news && `${count(news, 'update')} available`].filter(Boolean).join(', ');
  morph(
    $('#view'),
    `<div class="panel over">
      <div class="row wrap">${modeHtml(mode)}
        ${sets.length ? select('set', 'Set of mods', sets.find((s) => s.active)?.id || '', `<option value="">${sets.some((s) => s.active) ? 'No set' : 'Choose a set'}</option>${options(sets.map((s) => [s.id, s.name]))}`) : ''}
        <span class="grow"></span><button class="chip tinted" data-show>Manage mods</button></div>
      <p>${line}</p>${more ? `<p class="s">${more}</p>` : ''}
      ${problem ? `<p class="problem" role="alert">${esc(problem)}</p>` : ''}</div>`
  );
}

async function refresh() {
  clearTimeout(timer);
  try {
    state = await Slop.mods('state');
  } catch (e) {
    problem = e.message;
  }
  draw();
  if (state?.jobs.length) timer = setTimeout(refresh, 1500);
}
async function act(...args) {
  problem = '';
  try {
    await Slop.mods(...args);
  } catch (e) {
    problem = e.message;
  }
  await refresh();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.mode) act('mode', b.dataset.mode);
  if (b?.hasAttribute('data-show')) Slop.show('page');
});
document.addEventListener('change', (e) => e.target.id === 'set' && (e.target.value ? act('useSet', e.target.value) : draw()));
draw();
onShow(refresh);
