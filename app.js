'use strict';
// The page: state, controls, canvas interaction, export.

const K = window.Corduroy;
const SAVE_KEY = 'corduroy-1';
const $ = (id) => document.getElementById(id);

const TOOLS = [
  { id: 'select', name: 'Select', key: 'V', hint: 'Click a block, ribbon or letter. Drag it to move (Shift: up and down), drag a handle to stretch it. Arrow keys nudge, ⌘D duplicates, Delete removes.' },
  { id: 'build', name: 'Build', key: 'B', hint: 'Click a face to add a block against it, or the ground to start one. Keep dragging to lay a row at the same level.' },
  { id: 'ribbon', name: 'Ribbon', key: 'D', hint: 'Drag to draw a folded band. [ and ] change its width, even mid-stroke.' },
  { id: 'style', name: 'Pattern', key: 'P', hint: 'Click a face to step through patterns for that block, ribbon or letter. Shift-click returns it to the panel setting.' },
  { id: 'erase', name: 'Erase', key: 'E', hint: 'Click or drag across blocks to remove them.' },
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
    recipe: 'ribbon',
    seed: 11,
    text: 'CORD',
    solids: [],
    center: [0, 0, 0],
    view: { proj: 'axo', theta: 45, elev: 35.264, obAngle: 45, obDepth: 0.7, zoom: 40, panX: 0, panY: 0 },
    faces: { x: 'nest', y: 'nest', z: 'nest' },
    lines: { density: 2.5, ink: 0.55, phase: 0, taper: 0 },
    anim: { on: true, flow: 0, wave: 0, turn: 0 },
    field: { mode: 'vertical', gap: 0.45, strength: 1, flows: false },
    color: { palette: p.name, paper: p.paper, ink: p.ink, shadeA: p.shade[0], shadeB: p.shade[1], body: 0 },
    tool: 'build',
    brush: [2, 2, 2],
    ribbon: { width: 4, step: 1 },
  };
}

let S = defaults();
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
  if (saved?.solids) S = merge(defaults(), saved);
  if (S.tool === 'move') S.tool = 'select';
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
  syncOpts();
  changed();
}
function redo() {
  if (!future.length) return;
  past.push(JSON.stringify(S.solids));
  S.solids = JSON.parse(future.pop());
  syncHistory();
  syncOpts();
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
let overlay = null; // what the pointer is over: { kind, ... }, drawn by decorate()
let sel = []; // the selected blocks, by reference (undo replaces them, which deselects)
let playing = S.anim.on && !matchMedia('(prefers-reduced-motion: reduce)').matches;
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
  decorate();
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
    return { p, s, axis: i, plane: f.plane, face: f.poly, hit };
  }
  const hit = toPlane(pt, 2, 0);
  if (!hit) return null;
  return { p: [Math.round(hit[0] - s[0] / 2), Math.round(hit[1] - s[1] / 2), 0], s, axis: 2, plane: 0, hit };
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

/** Nothing but the blocks in `skip` is in the way of b. */
const free = (b, skip = []) => !S.solids.some((o) => !skip.includes(o) && K.collide(o, b));

// ---------- pointer ----------
const pointers = new Map();
let gesture = null;
let spaceDown = false;
let lastPointer = null;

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
    lastPointer = pt;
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
  lastPointer = null;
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
  let cursor = 'crosshair';
  if (S.tool === 'build') {
    const c = candidate(pt);
    if (c) overlay = { kind: 'block', box: c, ok: free(c), face: c.face, grid: c.face ? null : { axis: 2, value: 0, at: c.hit } };
  } else if (S.tool === 'ribbon') {
    const r = ribbonStart(pt);
    if (r) overlay = { kind: 'ribbon', at: r.at, y: r.y, w: r.w, grid: { axis: 1, value: r.y, at: [r.at[0], r.y, r.at[1]] } };
  } else if (S.tool === 'select') {
    const h = handleAt(pt);
    if (h) {
      overlay = { kind: 'handle', i: h.i };
      cursor = 'grab';
    } else {
      const f = faceAt(pt);
      if (f) {
        const b = S.solids[f.si];
        cursor = 'move';
        if (!sel.includes(b)) overlay = { kind: 'outline', polys: groupOf(b).map(hullOf) };
      } else cursor = 'default';
    }
  } else {
    const f = faceAt(pt);
    if (f) overlay = S.tool === 'style' ? { kind: 'outline', polys: groupOf(S.solids[f.si]).map((b) => b === S.solids[f.si] ? f.poly : hullOf(b)), face: true } : { kind: 'outline', polys: [hullOf(S.solids[f.si])] };
  }
  canvas.style.cursor = cursor;
  draw();
}

/** Where a ribbon drawn from `pt` would start: on the ground plane, or carrying on from a ribbon under the pointer. */
function ribbonStart(pt) {
  const f = faceAt(pt);
  const b = f && S.solids[f.si];
  const on = b && b.s.includes(0) ? b : null;
  const y = on ? on.p[1] : 0;
  const h = toPlane(pt, 1, y);
  if (!h) return null;
  const st = S.ribbon.step;
  return { at: [Math.round(h[0] / st) * st, Math.round(h[2] / st) * st], y, w: on ? on.s[1] : S.ribbon.width, g: on?.g };
}

function startTool(pt, e) {
  remember();
  const tool = S.tool;
  gesture = { kind: tool, dirty: false };
  if (tool === 'select') {
    const h = handleAt(pt);
    if (h) {
      // Pull a face: the selection grows or shrinks along that axis.
      const orig = sel.map((b) => [b.p[h.i], b.s[h.i]]);
      const n0 = sel[0].s[h.i];
      let at = n0;
      gesture.move = (q) => {
        const n = Math.max(1, n0 + Math.round(((q[0] - pt[0]) * h.u[0] + (q[1] - pt[1]) * h.u[1]) / h.px));
        if (n !== at && resize(h.i, n, h.side, orig)) {
          at = n;
          gesture.dirty = true;
          syncOpts();
          changed();
        }
      };
      return;
    }
    const f = faceAt(pt);
    if (!f) {
      sel = [];
      syncOpts();
      changed();
      return;
    }
    const b = S.solids[f.si];
    if (!sel.includes(b)) sel = groupOf(b);
    syncOpts();
    const origs = sel.map((x) => x.p.slice());
    const z = b.p[2];
    const from = toPlane(pt, 2, z);
    let at = '0,0,0';
    gesture.move = (q, ev) => {
      const d = [0, 0, 0];
      if (ev.shiftKey) d[2] = Math.round(-(q[1] - pt[1]) / (last.scale * Math.abs(last.cam.E[2][1] || 1)));
      else {
        const to = toPlane(q, 2, z);
        if (!from || !to) return;
        d[0] = Math.round(to[0] - from[0]);
        d[1] = Math.round(to[1] - from[1]);
      }
      if (d.join() !== at && shift(d, origs)) {
        at = d.join();
        gesture.dirty = true;
        changed();
      }
    };
    changed();
  } else if (tool === 'build') {
    const c = candidate(pt);
    if (!c) return;
    const place = (p) => {
      const nb = { p, s: c.s.slice() };
      if (!free(nb)) return false;
      S.solids.push(nb);
      gesture.dirty = true;
      return true;
    };
    if (!place(c.p)) toast('That space is taken.');
    changed();
    // Dragging lays more blocks on the same plane, in brush-sized steps from the first.
    gesture.move = (q) => {
      const hit = toPlane(q, c.axis, c.plane);
      if (!hit) return;
      const p = c.p.slice();
      for (const j of [0, 1, 2]) if (j !== c.axis) p[j] = c.p[j] + c.s[j] * Math.round((hit[j] - c.s[j] / 2 - c.p[j]) / c.s[j]);
      if (!S.solids.some((o) => K.sameBox(o, { p, s: c.s })) && place(p)) changed();
    };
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
    const now = b.st?.[a] ?? S.faces[a];
    const next = K.MODES[(K.MODES.indexOf(now) + 1) % K.MODES.length];
    for (const m of groupOf(b)) {
      if (e.shiftKey) {
        if (m.st) delete m.st[a];
      } else m.st = { ...m.st, [a]: next };
    }
    if (!e.shiftKey) toast(K.modeTitle(next, a));
    gesture.dirty = true;
    changed();
  } else if (tool === 'ribbon') {
    const r = ribbonStart(pt);
    if (!r) return;
    const { y } = r;
    let at = r.at;
    const g = r.g ?? nextGroup();
    const st = S.ribbon.step;
    // Follow the drag on screen: step along whichever axis (x or z, either
    // way) points most nearly where the pointer has moved, one step at a time.
    const E = last.cam.E;
    const dirs = [
      [st, 0, E[0]],
      [-st, 0, E[0].map((v) => -v)],
      [0, st, E[2]],
      [0, -st, E[2].map((v) => -v)],
    ];
    let anchor = P3([at[0], y, at[1]]); // the lattice point itself, not the pixel clicked
    gesture.move = (q) => {
      for (let guard = 0; guard < 40; guard++) {
        let best = null;
        let bestT = 0;
        for (const [dx, dz, u] of dirs) {
          const ux = u[0] * last.scale * st;
          const uy = u[1] * last.scale * st;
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
        // the width is read every step, so [ and ] mid-stroke change it from here on
        const seg = { ...K.segment(at, nx, y, S.ribbon.width), g };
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

// ---------- selection ----------
const AXIS_LETTER = ['W', 'D', 'H'];
const groupOf = (b) => (b.g ? S.solids.filter((o) => o.g === b.g) : [b]);
const nextGroup = () => S.solids.reduce((m, b) => Math.max(m, b.g ?? 0), 0) + 1;

/** Screen point of a world point. */
function P3(q) {
  const E = last.cam.E;
  return [last.origin[0] + last.scale * (q[0] * E[0][0] + q[1] * E[1][0] + q[2] * E[2][0]), last.origin[1] + last.scale * (q[0] * E[0][1] + q[1] * E[1][1] + q[2] * E[2][1])];
}

function bounds(list) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const b of list)
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], b.p[i]);
      hi[i] = Math.max(hi[i], b.p[i] + b.s[i]);
    }
  return { lo, hi };
}

/** An axis the selection can be stretched along: every member spans the same range on it. */
const stretchable = (list, i) => list.length > 0 && list.every((b) => b.s[i] > 0 && b.p[i] === list[0].p[i] && b.s[i] === list[0].s[i]);

/** Stretch handles: one per visible face the selection can be pulled along. */
function handles() {
  sel = sel.filter((b) => S.solids.includes(b));
  if (!sel.length || !last) return [];
  const { lo, hi } = bounds(sel);
  const out = [];
  for (let i = 0; i < 3; i++) {
    const V = last.cam.V[i];
    if (!V || !stretchable(sel, i)) continue;
    const e = last.cam.E[i];
    const len = Math.hypot(e[0], e[1]);
    if (len < 0.2) continue;
    const side = V > 0 ? 1 : -1;
    const q = lo.map((v, n) => (v + hi[n]) / 2);
    q[i] = side > 0 ? hi[i] : lo[i];
    const u = [(e[0] / len) * side, (e[1] / len) * side];
    const from = P3(q);
    out.push({ i, side, from, at: [from[0] + u[0] * 26, from[1] + u[1] * 26], u, px: len * last.scale });
  }
  return out;
}
const handleAt = (pt) => handles().find((h) => Math.hypot(pt[0] - h.at[0], pt[1] - h.at[1]) < 12);

/** Set the selection's size on one axis, growing from the given side. False if it would collide. */
function resize(i, n, side, orig = sel.map((b) => [b.p[i], b.s[i]])) {
  n = Math.max(1, Math.min(40, n));
  const next = sel.map((b, k) => {
    const p = b.p.slice();
    const sz = b.s.slice();
    sz[i] = n;
    if (side < 0) p[i] = orig[k][0] + orig[k][1] - n;
    return { p, s: sz };
  });
  if (!next.every((nb) => free(nb, sel))) return false;
  sel.forEach((b, k) => {
    b.p = next[k].p;
    b.s = next[k].s;
  });
  return true;
}

/** Move the selection by a whole-unit offset. False if it would collide. */
function shift(d, origs = sel.map((b) => b.p.slice())) {
  const next = sel.map((b, k) => ({ p: origs[k].map((v, n) => v + d[n]), s: b.s }));
  if (next.some((nb) => nb.p[2] < 0) || !next.every((nb) => free(nb, sel))) return false;
  sel.forEach((b, k) => (b.p = next[k].p));
  return true;
}

function duplicate() {
  if (!sel.length) return;
  remember();
  const { lo, hi } = bounds(sel);
  // Step out along whichever ground axis points most to the right on screen.
  const E = last.cam.E;
  const a = Math.abs(E[0][0]) >= Math.abs(E[1][0]) ? 0 : 1;
  const dir = E[a][0] >= 0 ? 1 : -1;
  const g = sel[0].g ? nextGroup() : undefined;
  for (let n = 1; n < 30; n++) {
    const d = [0, 0, 0];
    d[a] = dir * n * Math.max(1, hi[a] - lo[a] + 1);
    const copies = sel.map((b) => ({ ...JSON.parse(JSON.stringify(b)), p: b.p.map((v, m) => v + d[m]), ...(g ? { g } : {}) }));
    if (copies.every((c) => free(c))) {
      S.solids.push(...copies);
      sel = copies;
      changed();
      syncOpts();
      return;
    }
  }
  past.pop();
  syncHistory();
  toast('No room for a copy.');
}

function removeSelection() {
  if (!sel.length) return;
  remember();
  S.solids = S.solids.filter((b) => !sel.includes(b));
  sel = [];
  changed();
  syncOpts();
}

/** Arrow keys: step along the ground axis that best matches the arrow on screen. */
function nudge(key, lift) {
  const d = [0, 0, 0];
  if (lift) d[2] = key === 'arrowup' ? 1 : key === 'arrowdown' ? -1 : 0;
  else {
    const want = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    let best = -Infinity;
    for (const a of [0, 1])
      for (const sgn of [1, -1]) {
        const e = last.cam.E[a];
        const l = Math.hypot(e[0], e[1]) || 1;
        const dot = ((e[0] * want[0] + e[1] * want[1]) / l) * sgn;
        if (dot > best) {
          best = dot;
          d.fill(0);
          d[a] = sgn;
        }
      }
  }
  if (!d.some(Boolean)) return;
  remember();
  if (!shift(d)) {
    past.pop();
    syncHistory();
    toast('Blocked.');
  }
  changed();
}

// ---------- guides drawn over the scene ----------
function decorate() {
  const hs = S.tool === 'select' ? handles() : [];
  const o = overlay;
  if (!o && !sel.length) return;
  g.save();
  const ink = (w, dash = []) => {
    g.lineWidth = w;
    g.setLineDash(dash);
    g.strokeStyle = '#ffffff';
    g.fillStyle = '#ffffff';
    g.globalCompositeOperation = 'difference';
  };
  const path = (poly) => {
    g.beginPath();
    poly.forEach((p, n) => (n ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
    g.closePath();
  };
  const line = (a, b) => {
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.lineTo(b[0], b[1]);
    g.stroke();
  };

  // A patch of grid on the plane being worked on, fading out from the pointer.
  if (o?.grid) {
    const { axis, value, at, r = 5 } = o.grid;
    const j = (axis + 1) % 3;
    const k = (axis + 2) % 3;
    const cj = Math.round(at[j]);
    const ck = Math.round(at[k]);
    g.lineWidth = 1;
    g.globalCompositeOperation = 'difference';
    for (const [u, v] of [
      [j, k],
      [k, j],
    ]) {
      const c = u === j ? cj : ck;
      const cv = u === j ? ck : cj;
      for (let n = -r; n <= r; n++) {
        const a = [0, 0, 0];
        const b = [0, 0, 0];
        a[axis] = b[axis] = value;
        a[u] = b[u] = c + n;
        a[v] = cv - r;
        b[v] = cv + r;
        const fade = 1 - Math.abs(n) / (r + 1);
        g.strokeStyle = `rgba(255,255,255,${(0.4 * fade).toFixed(3)})`;
        line(P3(a), P3(b));
      }
    }
  }

  if (o?.kind === 'block') {
    // The ghost of the next block, its footprint on the ground and lines down to it.
    const c = o.box;
    const ok = o.ok;
    if (c.p[2] > 0) {
      const foot = [
        [c.p[0], c.p[1], 0],
        [c.p[0] + c.s[0], c.p[1], 0],
        [c.p[0] + c.s[0], c.p[1] + c.s[1], 0],
        [c.p[0], c.p[1] + c.s[1], 0],
      ];
      g.globalAlpha = 0.18;
      ink(1);
      path(foot.map(P3));
      g.fill();
      g.globalAlpha = 0.6;
      ink(1, [2, 3]);
      for (const q of foot) line(P3(q), P3([q[0], q[1], c.p[2]]));
      g.globalAlpha = 1;
    }
    ink(2, ok ? [5, 4] : [2, 4]);
    path(hullOf(c));
    g.stroke();
    if (o.face) {
      g.globalAlpha = 0.25;
      ink(1);
      path(o.face);
      g.fill();
      g.globalAlpha = 1;
    }
    label(P3([c.p[0] + c.s[0] / 2, c.p[1] + c.s[1] / 2, c.p[2] + c.s[2]]), ok ? `${c.s.join(' × ')}  ·  level ${c.p[2]}` : 'Taken');
  } else if (o?.kind === 'ribbon') {
    // Where the band will start, and how wide it will be.
    const { at, y, w } = o;
    const a = P3([at[0], y, at[1]]);
    const b = P3([at[0], y + w, at[1]]);
    ink(3);
    line(a, b);
    for (const q of [a, b]) {
      g.beginPath();
      g.arc(q[0], q[1], 3.5, 0, Math.PI * 2);
      g.fill();
    }
    label([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], `Width ${w}  ·  [ ]`);
  } else if (o?.kind === 'outline') {
    ink(o.face ? 2 : 1.5, [4, 3]);
    for (const poly of o.polys) {
      path(poly);
      g.stroke();
    }
  }

  if (sel.length) {
    ink(1.5);
    for (const b of sel) {
      path(hullOf(b));
      g.stroke();
    }
    for (const h of hs) {
      ink(1.5);
      line(h.from, h.at);
      g.beginPath();
      g.arc(h.at[0], h.at[1], 6.5, 0, Math.PI * 2);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#0d0d0c';
      g.fill();
      g.strokeStyle = '#e7e1d4';
      g.setLineDash([]);
      g.stroke();
      const hot = o?.kind === 'handle' && o.i === h.i;
      if (hot) {
        g.fillStyle = '#e7e1d4';
        g.fill();
      }
      label([h.at[0] + h.u[0] * 22, h.at[1] + h.u[1] * 22], `${AXIS_LETTER[h.i]} ${sel[0].s[h.i]}`);
    }
  }
  g.restore();

  function label(at, text) {
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.setLineDash([]);
    g.font = '500 11px Jobbing, system-ui, sans-serif';
    const w = g.measureText(text).width + 12;
    const x = Math.round(at[0] - w / 2);
    const y = Math.round(at[1] - 26);
    g.fillStyle = '#0d0d0cdd';
    g.beginPath();
    g.roundRect(x, y, w, 18, 3);
    g.fill();
    g.fillStyle = '#e7e1d4';
    g.textBaseline = 'middle';
    g.fillText(text, x + 6, y + 9.5);
    g.restore();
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
    if (path.startsWith('anim.') && !playing) {
      playing = S.anim.on = true;
      t0 = performance.now();
      syncMotion();
    }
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

// The options for the tool in hand, floating above the tool bar.
const stepper = (op, label, value, title) =>
  `<span class="stepper" title="${title}"><b>${label}</b><button type="button" data-op="${op}" data-d="-1" aria-label="Less ${title}">−</button><output>${value}</output><button type="button" data-op="${op}" data-d="1" aria-label="More ${title}">+</button></span>`;
function syncOpts() {
  const el = $('opts');
  let html = '';
  if (S.tool === 'build') html = ['width', 'depth', 'height'].map((t, i) => stepper('brush' + i, AXIS_LETTER[i], S.brush[i], 'block ' + t)).join('');
  else if (S.tool === 'ribbon') html = stepper('rwidth', 'Width', S.ribbon.width, 'ribbon width') + stepper('rstep', 'Fold', S.ribbon.step, 'fold length');
  else if (S.tool === 'select') {
    sel = sel.filter((b) => S.solids.includes(b));
    if (!sel.length) html = '<span class="muted">Click a block, ribbon or letter</span>';
    else {
      const what = sel.length > 1 ? (sel.some((b) => b.s.includes(0)) ? 'Ribbon' : 'Group') : 'Block';
      html =
        `<span class="muted">${what}</span>` +
        [0, 1, 2]
          .filter((i) => stretchable(sel, i))
          .map((i) => stepper('size' + i, sel.some((b) => b.s.includes(0)) && i === 1 ? 'Width' : AXIS_LETTER[i], sel[0].s[i], ['width', 'depth', 'height'][i]))
          .join('') +
        '<button type="button" class="act" data-act="dup" title="Duplicate (⌘D)">Copy</button><button type="button" class="act" data-act="del" title="Delete (⌫)">Delete</button>';
    }
  }
  el.innerHTML = html;
  el.hidden = !html;
}
$('opts').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.act === 'dup') return duplicate();
  if (b.dataset.act === 'del') return removeSelection();
  bump(b.dataset.op, +b.dataset.d);
});
/** Step one option; shared by the option bar and the [ ] keys. */
function bump(op, d) {
  if (op.startsWith('brush')) S.brush[+op[5]] = K.clamp(S.brush[+op[5]] + d, 1, 12);
  else if (op === 'rwidth') S.ribbon.width = K.clamp(S.ribbon.width + d, 1, 24);
  else if (op === 'rstep') S.ribbon.step = K.clamp(S.ribbon.step + d, 1, 4);
  else if (op.startsWith('size')) {
    const i = +op[4];
    if (!sel.length || !stretchable(sel, i)) return;
    remember();
    if (!resize(i, sel[0].s[i] + d, 1)) {
      past.pop();
      syncHistory();
      toast('Blocked.');
    }
  }
  syncOpts();
  if (last && !gesture && lastPointer) hover(lastPointer);
  changed();
}

$('tools').innerHTML = TOOLS.map((t) => `<button type="button" data-t="${t.id}" title="${t.hint}">${t.name}<kbd>${t.key}</kbd></button>`).join('');
$('tools').addEventListener('click', (e) => {
  const b = e.target.closest('[data-t]');
  if (b) setTool(b.dataset.t);
});
function setTool(id) {
  S.tool = id;
  overlay = null;
  if (id !== 'select') sel = [];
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
  syncOpts();
  syncMotion();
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
/** Motion on or off. Off freezes the stripes where they are (handy before exporting). */
function setPlaying(on) {
  playing = on;
  S.anim.on = on;
  // Switching on with nothing set would do nothing visible, so start a gentle flow.
  if (on && !S.anim.flow && !S.anim.turn) S.anim.flow = 0.4;
  t0 = performance.now();
  syncControls();
  changed();
}
function syncMotion() {
  $('play').textContent = playing ? 'Motion off' : 'Motion on';
  $('play').setAttribute('aria-pressed', playing);
  document.querySelectorAll('#motion button').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.on === '1') === playing));
  document.body.classList.toggle('motion-off', !playing);
}
$('play').onclick = () => setPlaying(!playing);
$('motion').addEventListener('click', (e) => {
  const b = e.target.closest('[data-on]');
  if (b) setPlaying(b.dataset.on === '1');
});

addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea')) return;
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') {
    e.preventDefault();
    e.shiftKey ? redo() : undo();
    return;
  }
  if ((e.metaKey || e.ctrlKey) && k === 'd' && sel.length) {
    e.preventDefault();
    duplicate();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === ' ') {
    e.preventDefault();
    spaceDown = true;
    setPlaying(!playing);
    return;
  }
  const t = TOOLS.find((x) => x.key.toLowerCase() === k) ?? (k === 'm' ? TOOLS[0] : null);
  if (t) setTool(t.id);
  else if (k === '[' || k === ']') {
    const d = k === '[' ? -1 : 1;
    if (S.tool === 'ribbon') bump('rwidth', d);
    else if (S.tool === 'build') [0, 1, 2].forEach((i) => bump('brush' + i, d));
    else if (S.tool === 'select' && sel.length) {
      const i = [1, 2, 0].find((a) => stretchable(sel, a));
      if (i !== undefined) bump('size' + i, d);
    }
  } else if ((k === 'backspace' || k === 'delete') && sel.length) {
    e.preventDefault();
    removeSelection();
  } else if (k === 'escape' && sel.length) {
    sel = [];
    syncOpts();
    changed();
  } else if (k.startsWith('arrow') && S.tool === 'select' && sel.length) {
    e.preventDefault();
    nudge(k, e.shiftKey);
  }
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
    S.solids = K.RECIPES[S.recipe].build(K.rng(S.seed), S.text);
    applyStyle(K.RECIPES[S.recipe].style);
    fit();
  }
  syncControls();
  changed({ save: !fresh });
});
