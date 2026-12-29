'use strict';
/**
 * Liquid glass for any element with [data-glass].
 *
 * The optics follow measurements of the system material in iOS 27 and macOS 27:
 *
 * - Only a rim bends light. It is a quarter of the short side wide and shows what
 *   lies up to half the short side further in, at most 20 px and 60 px. That is
 *   more than the rim is wide, so the picture turns back on itself at the outline.
 * - The bend follows a quarter circle: next to nothing at the inner end of the
 *   rim, very steep at the outline.
 * - There is no colour fringe. The system can draw one but never does.
 * - What shows through is the clear picture mixed with a frosted copy. The frosted
 *   copy also caps bright detail, so text behind the glass does not compete with
 *   ours.
 *
 * Each size gets one map of the bend (red = x, green = y) and an SVG filter that is
 * used as the element's backdrop-filter. The light on the edge is CSS.
 *
 * Mind the cost: Chromium works a filter step out again for every step that uses it,
 * and a second feDisplacementMap over the sidebar alone halves the frame rate while
 * scrolling on a 144 Hz screen. So: one bend, and as few reused results as possible.
 *
 * data-glass="thin"   floating controls: mostly clear
 * data-glass="thick"  sidebar, menus, dialogs: frosted so text stays readable
 */
const Glass = (() => {
  // Values for the three marks of the slider in Settings: matte, default, liquid.
  // Positions in between are mixed. The bend is the same everywhere: the slider
  // changes how much the glass scatters and how dark it is, not its shape.
  const RECIPES = {
    thin: {
      frost: [16, 8, 6], // blur of the frosted copy
      mix: [1, 0.35, 0.05], // its share
      calm: [1, 0.65, 0.2], // how strongly it caps bright detail
      soft: [6, 0.7, 0.45], // blur over everything; at least 0.45 hides the steps a bend leaves
      saturate: [1.2, 1.35, 1.4],
      white: [0.42, 0.54, 0.45], // how bright pure white may shine through
      smoke: [0.72, 0.4, 0.2], // the dark tint, used by the stylesheet
    },
    thick: {
      frost: [30, 13, 10],
      mix: [1, 0.6, 0.42],
      calm: [1, 0.85, 0.75],
      soft: [10, 1.2, 0.7],
      saturate: [1.2, 1.4, 1.5],
      white: [0.4, 0.5, 0.42],
      smoke: [0.82, 0.56, 0.32],
    },
    // The thumb of a slider or switch while it is held: a bare lens.
    knob: { frost: [0, 0, 0], mix: [0, 0, 0], calm: [0, 0, 0], soft: [0.45, 0.45, 0.45], saturate: [1, 1, 1], white: null },
  };
  /** Bright colours are held back more than dark ones. */
  const TONE = [0, 0.463, 0.76, 0.926, 1];
  const NS = 'http://www.w3.org/2000/svg';
  const cache = new Map(); // key -> filter
  const bound = new Map(); // element -> key
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  let enabled = localStorage.getItem('glass') !== 'off';
  let level = clamp01(parseFloat(localStorage.getItem('glass-level') ?? '0.5') || 0);
  let defs;
  let seq = 0;

  /** The value for the current slider position. */
  const at = ([matte, mid, liquid]) => (level < 0.5 ? matte + (mid - matte) * level * 2 : mid + (liquid - mid) * (level * 2 - 1));

  function host() {
    if (defs) return defs;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    defs = document.createElementNS(NS, 'defs');
    svg.appendChild(defs);
    document.body.appendChild(svg);
    return defs;
  }

  function el(name, attrs) {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  }

  /** The bend of a rounded rectangle, at every point. @param rim width of the bending zone */
  function rimMap(w, h, r, rim) {
    // Small controls get a map as fine as the screen, or curved edges look stepped.
    const k = w * h < 40000 ? Math.min(2, Math.ceil(devicePixelRatio)) : 1;
    [w, h, r, rim] = [w * k, h * k, r * k, rim * k];
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'rgb(128 128 128)'; // flat glass
    ctx.fillRect(0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const px = img.data;
    const hx = w / 2;
    const hy = h / 2;
    const band = Math.ceil(Math.max(r, rim));
    for (let y = 0; y < h; y++) {
      const wholeRow = y < band || y >= h - band;
      for (let x = 0; x < w; x++) {
        if (!wholeRow && x === band && w - band > x) x = w - band; // nothing happens in the middle
        const dx = x + 0.5 - hx;
        const dy = y + 0.5 - hy;
        const qx = Math.abs(dx) - (hx - r);
        const qy = Math.abs(dy) - (hy - r);
        let nx = 0;
        let ny = 0;
        let depth; // distance from the outline
        if (qx > 0 && qy > 0) {
          const l = Math.hypot(qx, qy) || 1;
          depth = r - l;
          nx = qx / l;
          ny = qy / l;
        } else if (qx > qy) {
          depth = r - qx;
          nx = 1;
        } else {
          depth = r - qy;
          ny = 1;
        }
        if (depth >= rim) continue;
        const t = Math.min(1, 1 - depth / rim);
        const bend = 1 - Math.sqrt(1 - t * t);
        const i = (y * w + x) * 4;
        // Offsets point inward: the rim shows what lies further inside.
        px[i] = Math.round(128 - Math.sign(dx) * nx * bend * 127);
        px[i + 1] = Math.round(128 - Math.sign(dy) * ny * bend * 127);
      }
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL();
  }

  /** The filter for one size. Its look is set by tune(), so the slider need not redraw maps. */
  function build(id, w, h, r, kind) {
    const side = Math.min(w, h);
    // Corners tighter than the rim would crease along their diagonals.
    const rim = Math.min(side / 4, 20, r || 20);
    const f = el('filter', {
      id,
      x: 0,
      y: 0,
      width: w,
      height: h,
      filterUnits: 'userSpaceOnUse',
      primitiveUnits: 'userSpaceOnUse',
      'color-interpolation-filters': 'sRGB',
    });
    const add = (name, attrs) => f.appendChild(el(name, attrs));
    const blur = (from, result) => add('feGaussianBlur', { in: from, edgeMode: 'duplicate', result });

    const frost = blur('SourceGraphic', 'frost');
    const milk = add('feComposite', { in: 'SourceGraphic', in2: 'frost', operator: 'arithmetic', k1: 0, k4: 0, result: 'milk' });
    const veil = add('feComponentTransfer', { in: 'frost', result: 'veil' });
    const calm = veil.appendChild(el('feFuncA', { type: 'linear' })); // a see-through layer darkens by that much
    add('feBlend', { in: 'veil', in2: 'milk', mode: 'darken', result: 'body' });

    add('feImage', { href: rimMap(w, h, r, rim), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' });
    const lens = add('feDisplacementMap', { in: 'body', in2: 'map', xChannelSelector: 'R', yChannelSelector: 'G', result: 'bent' });
    const soft = blur('bent', 'glass');

    const rich = add('feColorMatrix', { in: 'glass', type: 'saturate', result: 'rich' });
    const tone = add('feComponentTransfer', { in: 'rich' });
    const curves = ['R', 'G', 'B'].map((c) => tone.appendChild(el(`feFunc${c}`, { type: 'table' })));

    const c = { id, node: f, users: 0, kind, shift: Math.min(side / 2, 60), frost, milk, calm, lens, soft, rich, curves };
    tune(c);
    bendTo(c, 1);
    return c;
  }

  /** Sets one filter to the current slider position. */
  function tune(c) {
    const k = RECIPES[c.kind];
    const mix = at(k.mix);
    c.frost.setAttribute('stdDeviation', at(k.frost));
    c.milk.setAttribute('k2', 1 - mix);
    c.milk.setAttribute('k3', mix);
    c.calm.setAttribute('slope', at(k.calm));
    c.soft.setAttribute('stdDeviation', at(k.soft));
    c.rich.setAttribute('values', at(k.saturate));
    const curve = k.white ? TONE.map((v) => v * at(k.white)).join(' ') : '0 1';
    c.curves.forEach((n) => n.setAttribute('tableValues', curve));
  }

  /** @param amount 0 flat to 1 fully bent */
  function bendTo(c, amount) {
    c.lens.setAttribute('scale', 2 * c.shift * amount);
  }

  function smoke() {
    for (const kind of ['thin', 'thick']) document.documentElement.style.setProperty(`--smoke-${kind}`, at(RECIPES[kind].smoke).toFixed(3));
  }

  /** @param v 0 matte to 1 liquid */
  function setLevel(v) {
    level = clamp01(v);
    localStorage.setItem('glass-level', level);
    smoke();
    for (const c of cache.values()) tune(c);
  }

  function release(node) {
    const key = bound.get(node);
    if (!key) return;
    bound.delete(node);
    const c = cache.get(key);
    if (c) c.users--;
  }

  /** Unused maps are kept for a while: the same controls come back with every page change. */
  function trim() {
    if (cache.size <= 48) return;
    for (const [key, c] of cache) {
      if (c.users > 0) continue;
      c.node.remove();
      cache.delete(key);
      if (cache.size <= 32) return;
    }
  }

  function apply(node) {
    const w = Math.round(node.offsetWidth);
    const h = Math.round(node.offsetHeight);
    if (!w || !h) return;
    const kind = node.dataset.glass === 'thick' ? 'thick' : 'thin';
    const r = Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0, w / 2, h / 2);
    node.style.setProperty('--glass-r', `${r}px`); // the light on the edge follows the corners
    if (!enabled) {
      release(node);
      node.style.backdropFilter = 'none';
      return;
    }
    const key = `${kind}:${w}x${h}:${r}`;
    if (bound.get(node) === key) return;
    let c = cache.get(key);
    if (!c) {
      c = build(`glass-${++seq}`, w, h, r, kind);
      host().appendChild(c.node);
      cache.set(key, c);
      trim();
    }
    c.users++;
    release(node);
    bound.set(node, key);
    node.style.backdropFilter = `url(#${c.id})`;
  }

  const queued = new Set();
  const ro = new ResizeObserver((entries) => {
    if (!queued.size) {
      requestAnimationFrame(() => {
        for (const n of queued) if (n.isConnected) apply(n);
        queued.clear();
      });
    }
    for (const e of entries) queued.add(e.target);
  });

  /** Pick up new glass elements and let go of removed ones. */
  function scan() {
    for (const n of [...bound.keys()]) {
      if (!n.isConnected) {
        ro.unobserve(n);
        release(n);
      }
    }
    for (const n of document.querySelectorAll('[data-glass]')) {
      if (n._glass) continue;
      n._glass = true;
      apply(n);
      ro.observe(n);
    }
  }

  /** Glass arrives by starting to bend light rather than by fading in. For menus and dialogs as they open. */
  function materialize(node, duration = 420) {
    if (!enabled || reducedMotion.matches) return;
    const start = performance.now();
    const step = (now) => {
      const c = cache.get(bound.get(node)); // looked up each time: a resize swaps the filter
      const t = clamp01((now - start) / duration);
      const go = t < 1 && node.isConnected;
      if (c) bendTo(c, go ? 1 - (1 - t) ** 3 : 1);
      if (go) requestAnimationFrame(step);
    };
    step(start);
  }

  /** Glass is the app's own setting: Windows' transparency switch is often off for unrelated reasons. */
  function setEnabled(on) {
    enabled = on;
    localStorage.setItem('glass', on ? 'on' : 'off');
    document.documentElement.classList.toggle('solid', !on);
    document.querySelectorAll('[data-glass]').forEach(apply);
  }
  document.documentElement.classList.toggle('solid', !enabled);
  smoke();
  // Fixed ids, used by the stylesheet.
  host().append(build('glass-slider-knob', 24, 16, 8, 'knob').node, build('glass-switch-knob', 30, 22, 11, 'knob').node);

  return { scan, materialize, setEnabled, isEnabled: () => enabled, setLevel, getLevel: () => level };
})();
