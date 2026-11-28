'use strict';
// The page: state, controls, canvas interaction, export.

const K = window.Corduroy;
const SAVE_KEY = 'corduroy-1';
const $ = (id) => document.getElementById(id);

const TOOLS = [
  { id: 'build', name: 'Build', key: 'B', hint: 'Click a face to add a block against it, or the ground to start a new one.' },
  { id: 'erase', name: 'Erase', key: 'E', hint: 'Click or drag across blocks to remove them.' },
  { id: 'style', name: 'Pattern', key: 'P', hint: 'Click a face to step through patterns for that block only. Shift-click returns it to the panel setting.' },
  { id: 'move', name: 'Move', key: 'M', hint: 'Drag a block across the ground. Hold Shift to lift or lower it.' },
  { id: 'ribbon', name: 'Ribbon', key: 'D', hint: 'Drag to draw a folded band. Its width is the brush depth.' },
];

const VIEWS = [
  { name: 'Isometric', v: { proj: 'axo', theta: 45, elev: 35.264 } },
  { name: 'Plan 45°', v: { proj: 'axo', theta: 45, elev: 60 } },
  { name: 'Low', v: { proj: 'axo', theta: 30, elev: 16 } },
  { name: 'Cabinet', v: { proj: 'oblique', obAngle: 45, obDepth: 0.5 } },
  { name: 'Steep', v: { proj: 'oblique', obAngle: 70, obDepth: 0.9 } },
];

function defaults() {
  const p = K.PALETTES[0];
  return {
    recipe: 'cascade',
    seed: 11,
    text: 'CORD',
    solids: [],
    center: [0, 0, 0],
    view: { proj: 'axo', theta: 45, elev: 35.264, obAngle: 45, obDepth: 0.7, zoom: 40, panX: 0, panY: 0 },
    faces: { x: 'nest', y: 'nest', z: 'nest' },
    lines: { density: 2.5, ink: 0.55, phase: 0, taper: 0 },
    anim: { flow: 0, wave: 0, turn: 0 },
    field: { mode: 'vertical', gap: 0.45, strength: 1, flows: false },
    color: { palette: p.name, paper: p.paper, ink: p.ink, shadeA: p.shade[0], shadeB: p.shade[1], body: 0 },
    tool: 'build',
    brush: [2, 2, 2],
  };
}

let S = defaults();
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
  if (saved?.solids) S = merge(defaults(), saved);
} catch {}
const fresh = !S.solids.length;

function merge(a, b) {
  for (const k of Object.keys(b)) {
    if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') merge(a[k], b[k]);
    else a[k] = b[k];
  }
  return a;
}
const getPath = (path) => path.split('.').reduce((o, k) => o[k], S);
const setPath = (path, v) => {
  const ks = path.split('.');
  const last = ks.pop();
  ks.reduce((o, k) => o[k], S)[last] = v;
};

let saveTimer = 0;
function changed({ save = true } = {}) {
  draw();
  if (save) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(S));
      } catch {}
    }, 400);
  }
}

// ---------- undo ----------
const past = [];
const future = [];
function remember() {
  past.push(JSON.stringify(S.solids));
  if (past.length > 120) past.shift();
  future.length = 0;
  syncHistory();
}
function undo() {
  if (!past.length) return;
  future.push(JSON.stringify(S.solids));
  S.solids = JSON.parse(past.pop());
  syncHistory();
  changed();
}
function redo() {
  if (!future.length) return;
  past.push(JSON.stringify(S.solids));
  S.solids = JSON.parse(future.pop());
  syncHistory();
  changed();
}
function syncHistory() {
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
}

// ---------- scenes ----------
function applyStyle(st) {
  if (st.faces) Object.assign(S.faces, st.faces);
  if (st.field) Object.assign(S.field, st.field);
  if (st.view) Object.assign(S.view, st.view);
  if (st.lines) Object.assign(S.lines, st.lines);
  if (st.palette) usePalette(K.PALETTES.find((p) => p.name === st.palette));
}

function usePalette(p) {
  Object.assign(S.color, { palette: p.name, paper: p.paper, ink: p.ink, shadeA: p.shade[0], shadeB: p.shade[1] });
}

function build(recipeId, { style = false, seed = S.seed } = {}) {
  remember();
  const r = K.RECIPES[recipeId];
  S.recipe = recipeId;
  S.seed = seed;
  S.solids = r.build(K.rng(seed), S.text);
  if (style) applyStyle(r.style);
  fit();
  syncControls();
  changed();
}

function restyle() {
  const R = K.rng((Math.random() * 2 ** 32) >>> 0);
  const pool = ['nest', 'nest', 'echo', 'frame', 'u', 'v', 'diag', 'anti', 'off', 'solid'];
  const same = R.chance(0.35) ? R.pick(['nest', 'u', 'v', 'diag', 'frame']) : null;
  for (const a of K.AXES) S.faces[a] = same ?? R.pick(pool);
  if (K.AXES.every((a) => ['off', 'solid'].includes(S.faces[a]))) S.faces.z = 'nest';
  usePalette(R.pick(K.PALETTES));
  if (R.chance(0.2)) [S.color.paper, S.color.ink] = [S.color.ink, S.color.paper];
  S.field.mode = R.pick(['none', 'none', 'vertical', 'horizontal', 'x', 'y']);
  S.field.strength = R.pick([0.3, 0.6, 1]);
  S.field.gap = R.pick([0, 0.3, 0.6, 1]);
  S.lines.density = R.pick([2, 2.5, 3, 4, 5, 6]);
  S.lines.ink = 0.35 + R() * 0.3;
  S.lines.taper = R.chance(0.25) ? (R() - 0.5) * 1.4 : 0;
  S.color.body = R.chance(0.25) ? 0.4 + R() * 0.5 : 0;
  syncControls();
  changed();
}

/** Zoom and centre so the whole scene fits the canvas. */
function fit() {
  const W = canvas.clientWidth || 800;
  const H = canvas.clientHeight || 600;
  if (!S.solids.length) {
    S.center = [0, 0, 0];
    Object.assign(S.view, { zoom: 40, panX: 0, panY: 0 });
    return;
  }
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const b of S.solids)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], b.p[i]);
      hi[i] = Math.max(hi[i], b.p[i] + b.s[i]);
    }
  S.center = lo.map((v, i) => (v + hi[i]) / 2);
  const { E } = K.camera(S.view);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let n = 0; n < 8; n++) {
    const q = [n & 1 ? hi[0] : lo[0], n & 2 ? hi[1] : lo[1], n & 4 ? hi[2] : lo[2]].map((v, i) => v - S.center[i]);
    const x = q[0] * E[0][0] + q[1] * E[1][0] + q[2] * E[2][0];
    const y = q[0] * E[0][1] + q[1] * E[1][1] + q[2] * E[2][1];
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const narrow = W < 500;
  const z = Math.min((W * (narrow ? 0.86 : 0.74)) / Math.max(1, x1 - x0), (H * 0.7) / Math.max(1, y1 - y0));
  S.view.zoom = clampZoom(z);
  S.view.panX = -((x0 + x1) / 2) * S.view.zoom;
  S.view.panY = -((y0 + y1) / 2) * S.view.zoom - (narrow ? 10 : 0);
}
const clampZoom = (z) => Math.max(4, Math.min(400, z));

// ---------- canvas ----------
const canvas = $('cv');
const g = canvas.getContext('2d');
let last = null; // the last frame, for clicking
let overlay = null; // a hover outline or the ghost of the next block
let playing = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let t0 = performance.now();
let clock = 0;
let raf = 0;

function size() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }
  return { W, H, dpr };
}

const moving = () => playing && (S.anim.flow !== 0 || S.anim.turn !== 0 || (S.anim.wave !== 0 && S.anim.flow !== 0));

function draw() {
  if (!raf) raf = requestAnimationFrame(tick);
}
function tick(now) {
  raf = 0;
  const dt = Math.min(0.1, (now - t0) / 1000);
  t0 = now;
  if (moving()) {
    clock += dt;
    if (S.anim.turn) {
      if (S.view.proj === 'axo') S.view.theta = (((S.view.theta + S.anim.turn * dt * 24) % 360) + 360) % 360;
      else S.view.obAngle = ((((S.view.obAngle + S.anim.turn * dt * 24 + 180) % 360) + 360) % 360) - 180;
      syncRange('view.theta');
      syncRange('view.obAngle');
    }
  }
  const { W, H, dpr } = size();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  last = K.frame(S, W, H, clock);
  K.paintCanvas(g, last.ops, W, H);
  if (overlay) {
    g.save();
    g.lineWidth = 2;
    g.strokeStyle = S.color.ink;
    g.setLineDash(overlay.dash ? [5, 4] : []);
    g.beginPath();
    overlay.poly.forEach((p, n) => (n ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    g.closePath();
    g.globalCompositeOperation = 'difference';
    g.strokeStyle = '#ffffff';
    g.stroke();
    g.restore();
  }
  $('play').hidden = !(S.anim.flow || S.anim.turn);
  $('play').textContent = playing ? 'Pause' : 'Play';
  if (moving()) draw();
}

new ResizeObserver(() => draw()).observe(canvas);

// ---------- picking ----------
function toPlane(pt, axis, value) {
  if (!last) return null;
  const E = last.cam.E;
  const j = (axis + 1) % 3;
  const k = (axis + 2) % 3;
  const rx = (pt[0] - last.origin[0]) / last.scale - value * E[axis][0];
  const ry = (pt[1] - last.origin[1]) / last.scale - value * E[axis][1];
  const det = E[j][0] * E[k][1] - E[k][0] * E[j][1];
  if (Math.abs(det) < 1e-4) return null;
  const a = (rx * E[k][1] - ry * E[k][0]) / det;
  const b = (E[j][0] * ry - E[j][1] * rx) / det;
  const q = [0, 0, 0];
  q[axis] = value;
  q[j] = a;
  q[k] = b;
  return q;
}

function faceAt(pt) {
  if (!last) return null;
  for (let n = last.faces.length - 1; n >= 0; n--) if (K.inside(pt, last.faces[n].poly)) return last.faces[n];
  return null;
}

/** Where a new block would go if the user clicked at `pt`. */
function candidate(pt) {
  const s = S.brush.slice();
  const f = faceAt(pt);
  if (f) {
    const b = S.solids[f.si];
    const i = f.i;
    const hit = toPlane(pt, i, f.plane);
    if (!hit) return null;
    const out = b.s[i] === 0 ? (last.cam.V[i] > 0 ? 1 : -1) : f.plane === b.p[i] + b.s[i] ? 1 : -1;
    const p = [0, 0, 0];
    p[i] = out > 0 ? f.plane : f.plane - s[i];
    for (const j of [0, 1, 2]) if (j !== i) p[j] = Math.round(hit[j] - s[j] / 2);
    return { p, s };
  }
  const hit = toPlane(pt, 2, 0);
  if (!hit) return null;
  return { p: [Math.round(hit[0] - s[0] / 2), Math.round(hit[1] - s[1] / 2), 0], s };
}

function hullOf(b) {
  const pts = [];
  const E = last.cam.E;
  for (let n = 0; n < 8; n++) {
    const q = [b.p[0] + (n & 1 ? b.s[0] : 0), b.p[1] + (n & 2 ? b.s[1] : 0), b.p[2] + (n & 4 ? b.s[2] : 0)];
    pts.push([last.origin[0] + last.scale * (q[0] * E[0][0] + q[1] * E[1][0] + q[2] * E[2][0]), last.origin[1] + last.scale * (q[0] * E[0][1] + q[1] * E[1][1] + q[2] * E[2][1])]);
  }
  // convex hull
  pts.sort((a, c) => a[0] - c[0] || a[1] - c[1]);
  const cr = (o, a, c) => (a[0] - o[0]) * (c[1] - o[1]) - (a[1] - o[1]) * (c[0] - o[0]);
  const half = (list) => {
    const h = [];
    for (const q of list) {
      while (h.length >= 2 && cr(h.at(-2), h.at(-1), q) <= 0) h.pop();
      h.push(q);
    }
    return h;
  };
  const lower = half(pts);
  const upper = half(pts.slice().reverse());
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

const free = (b, except = -1) => !S.solids.some((o, n) => n !== except && K.collide(o, b));

// ---------- pointer ----------
const pointers = new Map();
let gesture = null;
let spaceDown = false;

function pos(e) {
  const r = canvas.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const pt = pos(e);
  pointers.set(e.pointerId, pt);
  overlay = null;
  if (pointers.size === 2) {
    // Two fingers: pinch and pan instead of whatever the first finger began.
    if (gesture?.undoable && gesture.dirty) gesture.commit?.();
    const [a, b] = [...pointers.values()];
    gesture = { kind: 'pinch', dist: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    return;
  }
  if (e.button === 1 || e.button === 2 || spaceDown) {
    gesture = { kind: 'pan', from: pt, pan: [S.view.panX, S.view.panY] };
    return;
  }
  startTool(pt, e);
});

canvas.addEventListener('pointermove', (e) => {
  const pt = pos(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pt);
  if (!gesture) {
    if (e.pointerType === 'mouse') hover(pt);
    return;
  }
  if (gesture.kind === 'pinch' && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    zoomAt(gesture.mid, dist / gesture.dist);
    S.view.panX += mid[0] - gesture.mid[0];
    S.view.panY += mid[1] - gesture.mid[1];
    gesture.dist = dist;
    gesture.mid = mid;
    changed();
  } else if (gesture.kind === 'pan') {
    S.view.panX = gesture.pan[0] + pt[0] - gesture.from[0];
    S.view.panY = gesture.pan[1] + pt[1] - gesture.from[1];
    changed();
  } else gesture.move?.(pt, e);
});

const end = (e) => {
  pointers.delete(e.pointerId);
  if (gesture && pointers.size === 0) {
    if (gesture.dirty === false) past.pop(), syncHistory(); // nothing happened: drop the undo step
    gesture = null;
    changed();
  }
};
canvas.addEventListener('pointerup', end);
canvas.addEventListener('pointercancel', end);
canvas.addEventListener('pointerleave', () => {
  if (!gesture && overlay) {
    overlay = null;
    draw();
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) zoomAt(pos(e), Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    else S.view.panX -= e.deltaX;
    changed();
  },
  { passive: false },
);

function zoomAt(pt, f) {
  const z = S.view.zoom;
  const nz = clampZoom(z * f);
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  S.view.panX = pt[0] - W / 2 - ((pt[0] - W / 2 - S.view.panX) * nz) / z;
  S.view.panY = pt[1] - H / 2 - ((pt[1] - H / 2 - S.view.panY) * nz) / z;
  S.view.zoom = nz;
}

function hover(pt) {
  overlay = null;
  if (!last) return;
  if (S.tool === 'build') {
    const c = candidate(pt);
    if (c && free(c)) overlay = { poly: hullOf(c), dash: true };
  } else if (S.tool !== 'ribbon') {
    const f = faceAt(pt);
    if (f) overlay = { poly: S.tool === 'style' ? f.poly : hullOf(S.solids[f.si]) };
  }
  draw();
}

function startTool(pt, e) {
  remember();
  const tool = S.tool;
  gesture = { kind: tool, dirty: false };
  if (tool === 'build') {
    const c = candidate(pt);
    if (c && free(c)) {
      S.solids.push(c);
      gesture.dirty = true;
    } else toast('That space is taken.');
    changed();
  } else if (tool === 'erase') {
    const rub = (q) => {
      const f = faceAt(q);
      if (!f) return;
      S.solids.splice(f.si, 1);
      gesture.dirty = true;
      changed();
      // refresh the frame now, so the next point picks from what is left
      last = K.frame(S, canvas.clientWidth, canvas.clientHeight, clock);
    };
    rub(pt);
    gesture.move = rub;
  } else if (tool === 'style') {
    const f = faceAt(pt);
    if (!f) return;
    const b = S.solids[f.si];
    const a = K.AXES[f.i];
    if (e.shiftKey) {
      if (b.st) delete b.st[a];
    } else {
      const now = b.st?.[a] ?? S.faces[a];
      b.st = { ...b.st, [a]: K.MODES[(K.MODES.indexOf(now) + 1) % K.MODES.length] };
      toast(K.modeTitle(b.st[a], a));
    }
    gesture.dirty = true;
    changed();
  } else if (tool === 'move') {
    const f = faceAt(pt);
    if (!f) return;
    const b = S.solids[f.si];
    const from = toPlane(pt, 2, b.p[2]);
    const orig = b.p.slice();
    gesture.move = (q, ev) => {
      let p = orig.slice();
      if (ev.shiftKey) p[2] = orig[2] + Math.round(-(q[1] - pt[1]) / (last.scale * Math.abs(last.cam.E[2][1] || 1)));
      else {
        const to = toPlane(q, 2, orig[2]);
        if (!from || !to) return;
        p[0] = orig[0] + Math.round(to[0] - from[0]);
        p[1] = orig[1] + Math.round(to[1] - from[1]);
      }
      const nb = { ...b, p };
      if (free(nb, f.si) && !p.every((v, n) => v === b.p[n])) {
        b.p = p;
        gesture.dirty = true;
        changed();
      }
    };
  } else if (tool === 'ribbon') {
    const y = 0;
    const W = S.brush[1];
    const lattice = (q) => {
      const h = toPlane(q, 1, y);
      return h && [Math.round(h[0]), Math.round(h[2])];
    };
    let at = lattice(pt);
    if (!at) return;
    // Follow the drag on screen: step along whichever axis (x or z, either
    // way) points most nearly where the pointer has moved, one unit at a time.
    const E = last.cam.E;
    const dirs = [
      [1, 0, E[0]],
      [-1, 0, E[0].map((v) => -v)],
      [0, 1, E[2]],
      [0, -1, E[2].map((v) => -v)],
    ];
    let anchor = pt.slice();
    // start from the lattice point itself, not the pixel that was clicked
    const P0 = [last.origin[0] + last.scale * (at[0] * E[0][0] + y * E[1][0] + at[1] * E[2][0]), last.origin[1] + last.scale * (at[0] * E[0][1] + y * E[1][1] + at[1] * E[2][1])];
    anchor = P0;
    gesture.move = (q) => {
      for (let guard = 0; guard < 40; guard++) {
        let best = null;
        let bestT = 0;
        for (const [dx, dz, u] of dirs) {
          const ux = u[0] * last.scale;
          const uy = u[1] * last.scale;
          const len2 = ux * ux + uy * uy;
          if (len2 < 4) continue;
          const t = ((q[0] - anchor[0]) * ux + (q[1] - anchor[1]) * uy) / len2;
          if (t > bestT) {
            bestT = t;
            best = [dx, dz, ux, uy];
          }
        }
        if (!best || bestT < 0.75) break;
        const nx = [at[0] + best[0], at[1] + best[1]];
        const seg = K.segment(at, nx, y, W);
        if (!S.solids.some((o) => K.sameBox(o, seg)) && free(seg)) {
          S.solids.push(seg);
          gesture.dirty = true;
        }
        at = nx;
        anchor = [anchor[0] + best[2], anchor[1] + best[3]];
      }
      changed();
    };
  }
}

// ---------- controls ----------
const fmt = {
  pct: (v) => Math.round(v * 100) + '%',
  signed: (v) => (v > 0 ? '+' : '') + (+v).toFixed(2),
  deg: (v) => Math.round(v) + '°',
  plain: (v) => +(+v).toFixed(2),
};

function syncRange(path) {
  const el = document.querySelector(`[data-bind="${path}"]`);
  if (!el) return;
  el.value = getPath(path);
  const out = el.parentElement.querySelector('output');
  if (out) out.textContent = (fmt[el.dataset.fmt] ?? fmt.plain)(getPath(path));
}

document.querySelectorAll('input[data-bind]').forEach((el) => {
  const path = el.dataset.bind;
  el.addEventListener('input', () => {
    let v = el.type === 'checkbox' ? el.checked : el.type === 'color' ? el.value : +el.value;
    setPath(path, v);
    if (el.type === 'range') syncRange(path);
    if (el.type === 'color') S.color.palette = null, syncSwatches();
    changed();
  });
});

document.querySelectorAll('.seg[data-bind]').forEach((el) => {
  const path = el.dataset.bind;
  el.innerHTML = el.dataset.opts
    .split(',')
    .map((o) => o.split(':'))
    .map(([v, label]) => `<button type="button" data-v="${v}">${label}</button>`)
    .join('');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    setPath(path, b.dataset.v);
    syncControls();
    changed();
  });
});

// Mini pictures of each pattern, made by the same band code that draws faces.
function modeIcon(mode, axis) {
  const parts = K.bands(mode, [1, 1], [0, 0], [true, true], { d: 3.5, r: 0.5, phase: 0, taper: 0 });
  const map = (p) => `${(p[0] * 16).toFixed(2)} ${(16 - p[1] * 16).toFixed(2)}`;
  const d = parts.map((part) => part.rings.map((r) => 'M' + r.map(map).join('L') + 'Z').join('')).join('');
  const eo = parts.some((p) => p.eo) ? ' fill-rule="evenodd"' : '';
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x=".5" y=".5" width="15" height="15" fill="none" stroke="currentColor" stroke-opacity=".35"/><path d="${d}" fill="currentColor"${eo}/></svg>`;
}

// A small cube with one face lit, to say which faces a row controls.
function cubeIcon(axis) {
  const faces = {
    z: '10,2 18,6 10,10 2,6',
    x: '10,10 18,6 18,15 10,19',
    y: '2,6 10,10 10,19 2,15',
  };
  return `<svg width="20" height="21" viewBox="0 0 20 21" aria-hidden="true">${Object.entries(faces)
    .map(([a, pts]) => `<polygon points="${pts}" fill="${a === axis ? 'currentColor' : 'none'}" stroke="currentColor" stroke-opacity=".5" stroke-linejoin="round"/>`)
    .join('')}</svg>`;
}

const FACE_LABEL = { z: 'Top', x: 'Side X', y: 'Side Y' };
$('faces').innerHTML = ['z', 'x', 'y']
  .map(
    (a) => `<div class="facerow"><span class="who">${cubeIcon(a)}${FACE_LABEL[a]}</span><div class="modes" data-axis="${a}" role="group" aria-label="${FACE_LABEL[a]} pattern">${K.MODES.map((m) => `<button type="button" data-m="${m}" title="${K.modeTitle(m, a)}" aria-label="${K.modeTitle(m, a)}">${modeIcon(m, a)}</button>`).join('')}</div></div>`,
  )
  .join('');
$('faces').style.cssText = 'display:flex;flex-direction:column;gap:8px';
$('faces').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-m]');
  if (!b) return;
  const a = b.closest('.modes').dataset.axis;
  S.faces[a] = b.dataset.m;
  // Choosing a pattern here also clears per-block choices for those faces.
  if (e.altKey) for (const s of S.solids) if (s.st) delete s.st[a];
  syncControls();
  changed();
});

$('recipes').innerHTML = Object.entries(K.RECIPES)
  .map(([id, r]) => `<button type="button" class="chip" data-r="${id}">${r.name}</button>`)
  .join('');
$('recipes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-r]');
  if (b) build(b.dataset.r, { style: true, seed: (Math.random() * 1e9) >>> 0 });
});
$('regen').onclick = () => build(S.recipe, { seed: (Math.random() * 1e9) >>> 0 });
$('restyle').onclick = restyle;
$('clear').onclick = () => {
  remember();
  S.solids = [];
  changed();
  toast('Cleared. Click the ground to place a block.');
};
let typing = 0;
$('glyph-text').addEventListener('input', (e) => {
  S.text = e.target.value || ' ';
  clearTimeout(typing);
  typing = setTimeout(() => build('glyph', { seed: S.seed }), 250);
});

$('palettes').innerHTML = K.PALETTES.map(
  (p) =>
    `<button type="button" data-p="${p.name}" style="background:repeating-linear-gradient(90deg, ${p.ink} 0 3px, ${p.paper} 3px 7px)" title="${p.name}"><span style="background:${p.paper};color:${p.ink};padding:0 3px">${p.name}</span></button>`,
).join('');
$('palettes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-p]');
  if (!b) return;
  usePalette(K.PALETTES.find((p) => p.name === b.dataset.p));
  syncControls();
  changed();
});
function syncSwatches() {
  document.querySelectorAll('#palettes button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.p === S.color.palette));
}

$('views').innerHTML = VIEWS.map((v, n) => `<button type="button" class="chip" data-v="${n}">${v.name}</button>`).join('');
$('views').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v]');
  if (!b) return;
  Object.assign(S.view, VIEWS[+b.dataset.v].v);
  fit();
  syncControls();
  changed();
});

$('brush').innerHTML = ['W', 'D', 'H']
  .map((l, i) => `<span class="stepper"><b>${l}</b><button type="button" data-b="${i}" data-d="-1" aria-label="Smaller ${l}">−</button><output id="brush-${i}"></output><button type="button" data-b="${i}" data-d="1" aria-label="Larger ${l}">+</button></span>`)
  .join('');
$('brush').addEventListener('click', (e) => {
  const b = e.target.closest('[data-b]');
  if (!b) return;
  S.brush[+b.dataset.b] = Math.max(1, Math.min(8, S.brush[+b.dataset.b] + +b.dataset.d));
  syncControls();
  changed();
});

$('tools').innerHTML = TOOLS.map((t) => `<button type="button" data-t="${t.id}" title="${t.hint}">${t.name}<kbd>${t.key}</kbd></button>`).join('');
$('tools').addEventListener('click', (e) => {
  const b = e.target.closest('[data-t]');
  if (b) setTool(b.dataset.t);
});
function setTool(id) {
  S.tool = id;
  overlay = null;
  syncControls();
  changed();
}

function syncControls() {
  document.querySelectorAll('input[type=range][data-bind]').forEach((el) => syncRange(el.dataset.bind));
  document.querySelectorAll('input[type=color][data-bind], input[type=checkbox][data-bind]').forEach((el) => {
    if (el.type === 'checkbox') el.checked = !!getPath(el.dataset.bind);
    else el.value = getPath(el.dataset.bind);
  });
  document.querySelectorAll('.seg[data-bind]').forEach((el) => {
    const v = getPath(el.dataset.bind);
    el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));
  });
  document.querySelectorAll('[data-show]').forEach((el) => (el.hidden = el.dataset.show !== S.view.proj));
  document.querySelectorAll('.modes').forEach((el) => el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === S.faces[el.dataset.axis])));
  document.querySelectorAll('#recipes [data-r]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.r === S.recipe));
  document.querySelectorAll('#tools [data-t]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === S.tool));
  S.brush.forEach((v, i) => ($('brush-' + i).textContent = v));
  $('recipe-note').textContent = K.RECIPES[S.recipe]?.note ?? '';
  $('glyph-text').hidden = S.recipe !== 'glyph';
  $('glyph-text').value = S.text;
  $('hint').textContent = TOOLS.find((t) => t.id === S.tool).hint;
  document.documentElement.style.setProperty('--accent', S.color.ink);
  // keep the accent readable when the ink is very dark
  const [r, gg, b] = [1, 3, 5].map((i) => parseInt(S.color.ink.slice(i, i + 2), 16));
  if (0.2126 * r + 0.7152 * gg + 0.0722 * b < 70) document.documentElement.style.setProperty('--accent', S.color.paper);
  syncSwatches();
}

$('undo').onclick = undo;
$('redo').onclick = redo;
$('fit').onclick = () => {
  fit();
  changed();
};
$('play').onclick = () => {
  playing = !playing;
  t0 = performance.now();
  draw();
};

addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === ' ') {
    e.preventDefault();
    spaceDown = true;
    if (S.anim.flow || S.anim.turn) $('play').click();
    return;
  }
  const t = TOOLS.find((x) => x.key.toLowerCase() === k);
  if (t) setTool(t.id);
  else if (k === 'f') $('fit').click();
  else if (k === 'n') $('regen').click();
  else if (k === 'r') restyle();
  else if (k === 'arrowleft' || k === 'arrowright') {
    const d = k === 'arrowleft' ? -15 : 15;
    if (S.view.proj === 'axo') S.view.theta = (S.view.theta + d + 360) % 360;
    else S.view.obAngle = Math.max(-180, Math.min(180, S.view.obAngle + d));
    syncControls();
    changed();
  }
});
addEventListener('keyup', (e) => {
  if (e.key === ' ') spaceDown = false;
});

// ---------- export ----------
async function save(filename, data) {
  let downloads = null;
  try {
    downloads = (await window.claude?.use?.('downloads')) ?? null;
  } catch {}
  if (downloads) {
    try {
      await downloads.save({ filename, data });
      toast('Saved ' + filename);
    } catch (err) {
      if (err?.code !== 'declined') toast('Saving isn’t available here.');
    }
    return;
  }
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'image/svg+xml' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const stamp = () => `corduroy-${S.recipe}-${S.seed}`;
$('svg').onclick = () => {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  save(stamp() + '.svg', K.toSVG(K.frame(S, W, H, clock).ops, W, H));
};
$('png').onclick = () => {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  const c = document.createElement('canvas');
  c.width = W * 3;
  c.height = H * 3;
  const cg = c.getContext('2d');
  cg.setTransform(3, 0, 0, 3, 0, 0);
  K.paintCanvas(cg, K.frame(S, W, H, clock).ops, W, H);
  c.toBlob((blob) => blob && save(stamp() + '.png', blob), 'image/png');
};

let toastTimer = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), 1600);
}

// ---------- start ----------
syncControls();
syncHistory();
requestAnimationFrame(() => {
  if (fresh) {
    S.solids = K.RECIPES.cascade.build(K.rng(S.seed), S.text);
    fit();
  }
  syncControls();
  changed({ save: !fresh });
});
