'use strict';
// Corduroy: solids on an axonometric grid, every face filled with stripes.
//
// The scene is a list of boxes with whole-number positions and sizes. A box
// with zero size on one axis is a flat sheet (the ribbon tool makes these).
// Each frame: project the world, sort the boxes back to front, then for every
// visible face generate stripe bands in the face's own coordinates, clip them
// to the face and map them to the screen. Drawing goes into a list of
// operations so the same frame can be painted to the canvas or written as SVG.

const rad = (d) => (d * Math.PI) / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const AXES = ['x', 'y', 'z'];

// ---------- seeded random ----------
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.chance = (p) => next() < p;
  return next;
}

// ---------- colour ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c) => '#' + c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));

const PALETTES = [
  { name: 'Gilt', paper: '#121211', ink: '#e8bf57', shade: [0.38, 0.6] },
  { name: 'Oxblood', paper: '#3a110f', ink: '#ff3a1f', shade: [0.12, 0.28] },
  { name: 'Riso', paper: '#efe9dd', ink: '#2343d0', shade: [0.3, 0.55] },
  { name: 'Verdigris', paper: '#0e2724', ink: '#8fe0bf', shade: [0.35, 0.6] },
  { name: 'Bone', paper: '#ece6d8', ink: '#161514', shade: [0.25, 0.5] },
  { name: 'Peony', paper: '#ffd8dc', ink: '#cf1140', shade: [0.25, 0.5] },
  { name: 'Signal', paper: '#ff6418', ink: '#1a1d86', shade: [0.2, 0.42] },
  { name: 'Slate', paper: '#1d2430', ink: '#f2efe6', shade: [0.35, 0.62] },
];

// ---------- face patterns ----------
// For a face whose normal is axis i, its two edges run along j = i+1 and
// k = i+2 (x→ y,z · y→ z,x · z→ x,y). Patterns are described in those terms.
const MODES = ['off', 'solid', 'u', 'v', 'diag', 'anti', 'nest', 'echo', 'frame'];
const MODE_NAMES = {
  off: 'Blank',
  solid: 'Solid',
  u: 'Lines along ',
  v: 'Lines along ',
  diag: 'Diagonal',
  anti: 'Other diagonal',
  nest: 'Nested toward the near corner',
  echo: 'Nested toward the far corner',
  frame: 'Concentric frames',
};
const modeTitle = (m, axis) => {
  const i = AXES.indexOf(axis);
  if (m === 'u') return MODE_NAMES.u + AXES[(i + 1) % 3].toUpperCase();
  if (m === 'v') return MODE_NAMES.v + AXES[(i + 2) % 3].toUpperCase();
  return MODE_NAMES[m];
};

/** Keep the part of polygon `poly` where the linear function f is ≥ 0. */
function clip(poly, f) {
  const out = [];
  for (let n = 0; n < poly.length; n++) {
    const a = poly[n];
    const b = poly[(n + 1) % poly.length];
    const fa = f(a);
    const fb = f(b);
    if (fa >= 0) out.push(a);
    if (fa >= 0 !== fb >= 0) {
      const t = fa / (fa - fb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}
const clipRect = (poly, w, h) => clip(clip(clip(clip(poly, (p) => p[0]), (p) => w - p[0]), (p) => p[1]), (p) => h - p[1]);
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/**
 * The ink bands of one face, in face coordinates (s along j, t along k).
 * @param mode   a name from MODES
 * @param L      [length along j, length along k]
 * @param off    the face corner's world position along j and k, so plain
 *               stripes line up across neighbouring faces
 * @param near   for each edge, whether the viewer-side corner is at its far end
 * @param o      {d: stripes per unit, r: ink share 0–1, phase 0–1, taper −1–1}
 * @returns list of {rings, eo}: polygons, even-odd filled when eo is set
 */
function bands(mode, L, off, near, o) {
  const [W, H] = L;
  const { d, r, phase, taper } = o;
  const ink = (f) => clamp(r * (1 + taper * (f * 2 - 1)), 0.03, 0.97);
  const out = [];
  if (mode === 'off' || W <= 0 || H <= 0) return out;
  if (mode === 'solid') return [{ rings: [square(0, 0, W, H)] }];

  if (mode === 'u' || mode === 'v') {
    // u: lines run along j, so the bands step across t; v the other way.
    const c = mode === 'u' ? 1 : 0;
    const len = L[c];
    const o0 = off[c];
    for (let k = Math.floor(o0 * d - phase) - 1; k <= Math.ceil((o0 + len) * d - phase) + 1; k++) {
      const a0 = (k + phase) / d - o0;
      const a1 = a0 + ink(clamp((a0 + 0.5 / d) / len, 0, 1)) / d;
      const a = Math.max(0, a0);
      const b = Math.min(len, a1);
      if (b - a < 1e-6) continue;
      out.push({ rings: [c === 1 ? square(0, a, W, b) : square(a, 0, b, H)] });
    }
    return out;
  }

  if (mode === 'diag' || mode === 'anti') {
    const sg = mode === 'diag' ? 1 : -1;
    const g = (p) => off[0] + p[0] + sg * (off[1] + p[1]);
    const rect = square(0, 0, W, H);
    const gs = rect.map(g);
    const lo = Math.min(...gs);
    const hi = Math.max(...gs);
    for (let k = Math.floor(lo * d - phase) - 1; k <= Math.ceil(hi * d - phase) + 1; k++) {
      const g0 = (k + phase) / d;
      const g1 = g0 + ink(clamp((g0 - lo) / (hi - lo), 0, 1)) / d;
      const poly = clip(clip(rect, (p) => g(p) - g0), (p) => g1 - g(p));
      if (poly.length >= 3) out.push({ rings: [poly] });
    }
    return out;
  }

  if (mode === 'nest' || mode === 'echo') {
    // L-shaped bands around one corner: squares measured from that corner.
    const flipS = mode === 'nest' ? near[0] : !near[0];
    const flipT = mode === 'nest' ? near[1] : !near[1];
    const back = (p) => [flipS ? W - p[0] : p[0], flipT ? H - p[1] : p[1]];
    const M = Math.max(W, H);
    for (let k = -1; (k + phase) / d < M; k++) {
      const m0 = (k + phase) / d;
      const m1 = m0 + ink(clamp(m0 / M, 0, 1)) / d;
      if (m1 <= 0) continue;
      const a = Math.max(0, m0);
      const shape = a <= 0 ? square(0, 0, m1, m1) : [[a, 0], [m1, 0], [m1, m1], [0, m1], [0, a], [a, a]];
      const poly = clipRect(shape, W, H);
      if (poly.length >= 3) out.push({ rings: [poly.map(back)] });
    }
    return out;
  }

  if (mode === 'frame') {
    const cx = W / 2;
    const cy = H / 2;
    const M = Math.max(W, H) / 2;
    for (let k = -1; (k + phase) / d < M; k++) {
      const m0 = (k + phase) / d;
      const m1 = m0 + ink(clamp(m0 / M, 0, 1)) / d;
      if (m1 <= 0) continue;
      const outer = clipRect(square(cx - m1, cy - m1, cx + m1, cy + m1), W, H);
      if (outer.length < 3) continue;
      const rings = [outer];
      if (m0 > 0) {
        const inner = clipRect(square(cx - m0, cy - m0, cx + m0, cy + m0), W, H);
        if (inner.length >= 3) rings.push(inner);
      }
      out.push({ rings, eo: true });
    }
    return out;
  }
  return out;
}

// ---------- geometry helpers ----------
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 1e-9) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let n = p.length - 1; n >= 0; n--) {
    const q = p[n];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 1e-9) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Do two convex polygons overlap by more than a sliver? */
function overlaps(A, B, eps = 0.5) {
  for (const P of [A, B]) {
    for (let n = 0; n < P.length; n++) {
      const a = P[n];
      const b = P[(n + 1) % P.length];
      const nx = a[1] - b[1];
      const ny = b[0] - a[0];
      const len = Math.hypot(nx, ny);
      if (len < 1e-9) continue;
      let amin = Infinity;
      let amax = -Infinity;
      let bmin = Infinity;
      let bmax = -Infinity;
      for (const q of A) {
        const v = (q[0] * nx + q[1] * ny) / len;
        amin = Math.min(amin, v);
        amax = Math.max(amax, v);
      }
      for (const q of B) {
        const v = (q[0] * nx + q[1] * ny) / len;
        bmin = Math.min(bmin, v);
        bmax = Math.max(bmax, v);
      }
      if (amax - eps <= bmin || bmax - eps <= amin) return false;
    }
  }
  return true;
}

function inside(pt, poly) {
  let c = false;
  for (let n = 0, m = poly.length - 1; n < poly.length; m = n++) {
    const a = poly[n];
    const b = poly[m];
    if (a[1] > pt[1] !== b[1] > pt[1] && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Two boxes share interior space (touching faces don't count). */
function collide(a, b) {
  for (let i = 0; i < 3; i++) {
    if (!(a.p[i] < b.p[i] + b.s[i] && b.p[i] < a.p[i] + a.s[i])) {
      // Sheets lie in a plane: one inside a box's span still collides.
      const flatA = a.s[i] === 0 && a.p[i] > b.p[i] && a.p[i] < b.p[i] + b.s[i];
      const flatB = b.s[i] === 0 && b.p[i] > a.p[i] && b.p[i] < a.p[i] + a.s[i];
      const same = a.s[i] === 0 && b.s[i] === 0 && a.p[i] === b.p[i];
      if (!flatA && !flatB && !same) return false;
    }
  }
  return true;
}
const sameBox = (a, b) => a.p.every((v, i) => v === b.p[i]) && a.s.every((v, i) => v === b.s[i]);

// ---------- the camera ----------
/** Screen directions of the three world axes, and the direction toward the viewer. */
function camera(v) {
  let ex;
  let ey;
  let ez;
  if (v.proj === 'oblique') {
    const a = rad(v.obAngle);
    ex = [1, 0];
    ey = [v.obDepth * Math.cos(a), -v.obDepth * Math.sin(a)];
    ez = [0, -1];
  } else {
    const t = rad(v.theta);
    const e = rad(v.elev);
    ex = [Math.cos(t), Math.sin(t) * Math.sin(e)];
    ey = [-Math.sin(t), Math.cos(t) * Math.sin(e)];
    ez = [0, -Math.cos(e)];
  }
  // The viewing direction is whatever the projection flattens to a point.
  const r1 = [ex[0], ey[0], ez[0]];
  const r2 = [ex[1], ey[1], ez[1]];
  let V = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  if (V[2] < 0 || (V[2] === 0 && V[1] + V[0] < 0)) V = V.map((x) => -x);
  const n = Math.hypot(...V) || 1;
  V = V.map((x) => (Math.abs(x / n) < 1e-6 ? 0 : x / n));
  return { E: [ex, ey, ez], V };
}

/** Back-to-front order: box A goes first when it sits wholly behind B on some axis. */
function order(solids, cam, hulls) {
  const n = solids.length;
  const depth = solids.map((b) => b.p.reduce((sum, p, i) => sum + (p + b.s[i] / 2) * cam.V[i], 0));
  const after = Array.from({ length: n }, () => []);
  const need = new Array(n).fill(0);
  const bb = hulls.map((h) => {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const [x, y] of h) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
    return [x0, y0, x1, y1];
  });
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const A = bb[a];
      const B = bb[b];
      if (A[2] <= B[0] || B[2] <= A[0] || A[3] <= B[1] || B[3] <= A[1]) continue;
      if (!overlaps(hulls[a], hulls[b])) continue;
      let first = null;
      for (let i = 0; i < 3 && first === null; i++) {
        const V = cam.V[i];
        if (!V) continue;
        const sa = solids[a];
        const sb = solids[b];
        if (sa.p[i] + sa.s[i] <= sb.p[i]) first = V > 0 ? a : b;
        else if (sb.p[i] + sb.s[i] <= sa.p[i]) first = V > 0 ? b : a;
      }
      if (first === null) first = depth[a] <= depth[b] ? a : b;
      const second = first === a ? b : a;
      after[first].push(second);
      need[second]++;
    }
  }
  // Kahn's sort, taking the farthest ready box each time; a cycle (rare,
  // from odd camera angles) is broken by depth.
  const done = new Array(n).fill(false);
  const out = [];
  while (out.length < n) {
    let pick = -1;
    for (let k = 0; k < n; k++) if (!done[k] && need[k] === 0 && (pick < 0 || depth[k] < depth[pick])) pick = k;
    if (pick < 0) for (let k = 0; k < n; k++) if (!done[k] && (pick < 0 || depth[k] < depth[pick])) pick = k;
    done[pick] = true;
    out.push(pick);
    for (const m of after[pick]) need[m]--;
  }
  return out;
}

// ---------- the renderer ----------
/**
 * Draw one frame into a list of operations.
 * @returns {ops, faces, origin, scale, cam}: faces are kept for clicking
 */
function frame(S, W, H, time = 0) {
  const cam = camera(S.view);
  const [ex, ey, ez] = cam.E;
  const scale = S.view.zoom;
  const c = S.center;
  const pc = [c[0] * ex[0] + c[1] * ey[0] + c[2] * ez[0], c[0] * ex[1] + c[1] * ey[1] + c[2] * ez[1]];
  const origin = [W / 2 + S.view.panX - pc[0] * scale, H / 2 + S.view.panY - pc[1] * scale];
  const P = (q) => [origin[0] + scale * (q[0] * ex[0] + q[1] * ey[0] + q[2] * ez[0]), origin[1] + scale * (q[0] * ex[1] + q[1] * ey[1] + q[2] * ez[1])];

  const C = S.color;
  const L = S.lines;
  const ops = [{ k: 'bg', c: C.paper }];
  const tone = [mix(C.ink, C.paper, C.shadeA), mix(C.ink, C.paper, C.shadeB), C.ink];
  const body = [0.1, 0.18, 0.28].map((t) => mix(C.paper, C.ink, t * C.body));
  const flow = (time * S.anim.flow) % 1;

  field(S, ops, cam, origin, scale, W, H, flow);

  const solids = S.solids;
  const corners = solids.map((b) => {
    const pts = [];
    for (let n = 0; n < 8; n++) pts.push(P([b.p[0] + (n & 1 ? b.s[0] : 0), b.p[1] + (n & 2 ? b.s[1] : 0), b.p[2] + (n & 4 ? b.s[2] : 0)]));
    return hull(pts);
  });
  const seq = order(solids, cam, corners);
  const faces = [];
  const gap = S.field.gap * (scale / L.density) * 2;

  seq.forEach((si, rank) => {
    const b = solids[si];
    const flat = b.s.indexOf(0);
    const h = corners[si];
    if (h.length >= 3) {
      if (gap > 0.2 && flat < 0) ops.push({ k: 'stroke', ring: h, c: C.paper, w: gap });
      // Blank out what's behind, pulled in half a pixel so the edge doesn't
      // nick the stripes of a neighbouring block (which would show as a seam).
      const cx = h.reduce((t, q) => t + q[0], 0) / h.length;
      const cy = h.reduce((t, q) => t + q[1], 0) / h.length;
      const inset = gap > 0.2 ? h : h.map(([x, y]) => {
        const l = Math.hypot(x - cx, y - cy) || 1;
        return [x + ((cx - x) / l) * 0.35, y + ((cy - y) / l) * 0.35];
      });
      ops.push({ k: 'fill', rings: [inset], c: C.paper });
    }
    const wave = S.anim.wave * (rank / Math.max(1, seq.length - 1));
    const phase = (((L.phase + flow + wave) % 1) + 1) % 1;
    for (let i = 0; i < 3; i++) {
      if (flat >= 0 && flat !== i) continue;
      if (!cam.V[i]) continue;
      const j = (i + 1) % 3;
      const k = (i + 2) % 3;
      const base = b.p.slice();
      base[i] = flat === i ? b.p[i] : cam.V[i] > 0 ? b.p[i] + b.s[i] : b.p[i];
      const ej = [0, 0, 0];
      const ek = [0, 0, 0];
      ej[j] = 1;
      ek[k] = 1;
      const to = (st) => P([base[0] + st[0] * ej[0] + st[1] * ek[0], base[1] + st[0] * ej[1] + st[1] * ek[1], base[2] + st[0] * ej[2] + st[1] * ek[2]]);
      const Lf = [b.s[j], b.s[k]];
      if (flat < 0 && covered(solids, si, i, base[i], cam.V[i] > 0 ? 1 : -1, b, j, k)) continue;
      const poly = square(0, 0, Lf[0], Lf[1]).map(to);
      faces.push({ si, i, plane: base[i], poly });
      const mode = b.st?.[AXES[i]] ?? S.faces[AXES[i]];
      if (C.body > 0) ops.push({ k: 'fill', rings: [poly], c: body[i] });
      const parts = bands(mode, Lf, [b.p[j], b.p[k]], [cam.V[j] > 0, cam.V[k] > 0], { d: L.density, r: L.ink, phase, taper: L.taper });
      for (const part of parts) ops.push({ k: 'fill', rings: part.rings.map((r) => r.map(to)), c: tone[i], eo: part.eo });
    }
  });
  return { ops, faces, origin, scale, cam, seq };
}

/**
 * Is this face buried against neighbouring boxes? Checked cell by cell, since
 * everything sits on whole units. Buried faces are skipped: drawn, their edges
 * would show as faint seams between blocks.
 */
function covered(solids, si, i, plane, side, b, j, k) {
  const touching = solids.filter((o, n) => n !== si && !o.s.includes(0) && (side > 0 ? o.p[i] === plane : o.p[i] + o.s[i] === plane));
  if (!touching.length) return false;
  for (let u = b.p[j]; u < b.p[j] + b.s[j]; u++)
    for (let v = b.p[k]; v < b.p[k] + b.s[k]; v++)
      if (!touching.some((o) => o.p[j] <= u && u < o.p[j] + o.s[j] && o.p[k] <= v && v < o.p[k] + o.s[k])) return false;
  return true;
}

/** The ground behind everything: plain, or stripes lined up with the grid. */
function field(S, ops, cam, origin, scale, W, H, flow) {
  const F = S.field;
  if (F.mode === 'none') return;
  const [ex, ey, ez] = cam.E;
  const unit = (v) => {
    const n = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / n, v[1] / n];
  };
  // Lines run along `a`; one stripe step is the projected axis `b` over the density.
  const pairs = { vertical: [[0, 1], ex], horizontal: [[1, 0], ez], x: [ex, ey], y: [ey, ex] };
  const [aRaw, b] = pairs[F.mode];
  const a = unit(aRaw);
  const nrm = [-a[1], a[0]];
  const step = (Math.abs(b[0] * nrm[0] + b[1] * nrm[1]) * scale) / S.lines.density;
  if (step < 1.2) return;
  const dist = (p) => (p[0] - origin[0]) * nrm[0] + (p[1] - origin[1]) * nrm[1];
  const cs = [[0, 0], [W, 0], [W, H], [0, H]].map(dist);
  const lo = Math.min(...cs);
  const hi = Math.max(...cs);
  const far = W + H;
  const col = mix(S.color.paper, S.color.ink, F.strength);
  const phase = S.lines.phase + (F.flows ? flow : 0);
  for (let k = Math.floor(lo / step - phase) - 1; k <= Math.ceil(hi / step - phase) + 1; k++) {
    const d0 = (k + phase) * step;
    const d1 = d0 + S.lines.ink * step;
    const at = (d, t) => [origin[0] + nrm[0] * d + a[0] * t, origin[1] + nrm[1] * d + a[1] * t];
    ops.push({ k: 'fill', rings: [[at(d0, -far * 2), at(d0, far * 2), at(d1, far * 2), at(d1, -far * 2)]], c: col });
  }
}

// ---------- painting ----------
function paintCanvas(g, ops, W, H) {
  for (const op of ops) {
    if (op.k === 'bg') {
      g.fillStyle = op.c;
      g.fillRect(0, 0, W, H);
      continue;
    }
    g.beginPath();
    const rings = op.k === 'stroke' ? [op.ring] : op.rings;
    for (const r of rings) {
      g.moveTo(r[0][0], r[0][1]);
      for (let n = 1; n < r.length; n++) g.lineTo(r[n][0], r[n][1]);
      g.closePath();
    }
    if (op.k === 'stroke') {
      g.strokeStyle = op.c;
      g.lineWidth = op.w;
      g.lineJoin = 'miter';
      g.stroke();
    } else {
      g.fillStyle = op.c;
      g.fill(op.eo ? 'evenodd' : 'nonzero');
      // A hairline of the same colour closes antialiasing seams between boxes.
      if (op.seam) {
        g.strokeStyle = op.c;
        g.lineWidth = 0.8;
        g.stroke();
      }
    }
  }
}

function toSVG(ops, W, H) {
  const f = (v) => Math.round(v * 100) / 100;
  const ring = (r) => 'M' + r.map((p) => f(p[0]) + ' ' + f(p[1])).join('L') + 'Z';
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
  let run = null;
  const flush = () => {
    if (run) out.push(`<path fill="${run.c}"${run.eo ? ' fill-rule="evenodd"' : ''} d="${run.d.join('')}"/>`);
    run = null;
  };
  for (const op of ops) {
    if (op.k === 'bg') {
      flush();
      out.push(`<rect width="${W}" height="${H}" fill="${op.c}"/>`);
    } else if (op.k === 'stroke') {
      flush();
      out.push(`<path fill="none" stroke="${op.c}" stroke-width="${f(op.w)}" stroke-linejoin="miter" d="${ring(op.ring)}"/>`);
    } else {
      const d = op.rings.map(ring).join('');
      // Neighbouring fills of the same colour share one path element.
      if (run && run.c === op.c && !op.eo && !run.eo) run.d.push(d);
      else {
        flush();
        run = { c: op.c, eo: op.eo, d: [d] };
      }
    }
  }
  flush();
  out.push('</svg>');
  return out.join('\n');
}

// ---------- recipes: scenes to start from ----------
const box = (p, s, st) => (st ? { p, s, st } : { p, s });

/** Place a box if it doesn't collide with anything already placed. */
function place(list, b) {
  if (list.some((o) => collide(o, b))) return false;
  list.push(b);
  return true;
}

// 3×5 capitals and figures, for the Glyph recipe. Rows top to bottom.
const FONT = {
  A: '010101111101101', B: '110101110101110', C: '011100100100011', D: '110101101101110', E: '111100110100111',
  F: '111100110100100', G: '011100101101011', H: '101101111101101', I: '111010010010111', J: '001001001101010',
  K: '101101110101101', L: '100100100100111', M: '101111111101101', N: '110101101101101', O: '111101101101111',
  P: '110101110100100', Q: '010101101110011', R: '110101110101101', S: '011100010001110', T: '111010010010010',
  U: '101101101101111', V: '101101101101010', W: '101101111111101', X: '101101010101101', Y: '101101010010010',
  Z: '111001010100111', 0: '111101101101111', 1: '010110010010111', 2: '110001010100111', 3: '110001010001110',
  4: '101101111001001', 5: '111100110001110', 6: '011100110101010', 7: '111001010010010', 8: '010101010101010',
  9: '010101011001110', '-': '000000111000000', '.': '000000000000010', ' ': '000000000000000',
};

const RECIPES = {
  cascade: {
    name: 'Cascade',
    note: 'Cubes of different sizes stepping down a diagonal, nested stripes, a striped ground.',
    build(R) {
      const out = [];
      const n = R.int(3, 5);
      let s = R.int(4, 6);
      let p = [0, 0, 0];
      out.push(box(p.slice(), [s, s, s]));
      for (let k = 1; k < n * 4 && out.length < n; k++) {
        const prev = out.at(-1);
        const ns = clamp(prev.s[0] + R.pick([-2, -1, -1, 0, 1]), 2, 6);
        const dir = R.pick([0, 1]);
        const q = prev.p.slice();
        q[dir] = prev.p[dir] + prev.s[dir];
        q[1 - dir] = prev.p[1 - dir] + R.int(-1, Math.max(0, prev.s[1 - dir] - ns));
        q[2] = prev.p[2] - R.int(1, ns);
        place(out, box(q, [ns, ns, ns]));
      }
      return out;
    },
    style: { faces: { x: 'nest', y: 'nest', z: 'nest' }, field: { mode: 'vertical', gap: 0.45, strength: 1 }, view: { proj: 'axo', theta: 45, elev: 35.264 }, lines: { density: 2.5, ink: 0.55 }, palette: 'Gilt' },
  },
  ribbon: {
    name: 'Ribbon',
    note: 'A flat band folded along a path, lines running the way it travels.',
    build(R) {
      const out = [];
      const W = R.int(3, 5);
      const seen = new Set(['0,0']);
      let at = [0, 0];
      let dir = [0, 1];
      const steps = R.int(5, 8);
      for (let n = 0; n < steps; n++) {
        const len = R.int(2, 5);
        for (let m = 0; m < len; m++) {
          const nx = [at[0] + dir[0], at[1] + dir[1]];
          const key = nx.join();
          if (seen.has(key)) break;
          seen.add(key);
          out.push(segment(at, nx, 0, W));
          at = nx;
        }
        dir = dir[0] === 0 ? [R.pick([-1, 1]), 0] : [0, R.pick([-1, 1, 1])];
      }
      // One group, so the whole ribbon is selected, moved and widened together.
      for (const b of out) b.g = 1;
      return out;
    },
    style: { faces: { x: 'v', y: 'off', z: 'u' }, field: { mode: 'none', gap: 0.2, strength: 0.25 }, view: { proj: 'oblique', obAngle: 40, obDepth: 0.75 }, lines: { density: 5, ink: 0.5 }, palette: 'Oxblood' },
  },
  glyph: {
    name: 'Glyph',
    note: 'Type a word: pixel letters pushed back into depth, open at the front.',
    build(R, text = 'CORD') {
      const out = [];
      const D = R.int(2, 4);
      let x = 0;
      let letter = 0;
      for (const ch of text.toUpperCase().slice(0, 12)) {
        letter++;
        const g = FONT[ch] ?? FONT[' '];
        for (let row = 0; row < 5; row++) {
          // Merge each row's runs into single boxes.
          let col = 0;
          while (col < 3) {
            if (g[row * 3 + col] !== '1') {
              col++;
              continue;
            }
            let end = col;
            while (end < 3 && g[row * 3 + end] === '1') end++;
            out.push({ ...box([x + col, 0, 4 - row], [end - col, D, 1]), g: letter });
            col = end;
          }
        }
        x += 4;
      }
      return out;
    },
    style: { faces: { x: 'v', y: 'off', z: 'v' }, field: { mode: 'none', gap: 0, strength: 0.25 }, view: { proj: 'oblique', obAngle: 50, obDepth: 0.7 }, lines: { density: 6, ink: 0.5 }, palette: 'Oxblood' },
  },
  ziggurat: {
    name: 'Ziggurat',
    note: 'A stepped pyramid, each terrace drawn as concentric frames.',
    build(R) {
      const out = [];
      let n = R.pick([7, 9, 11]);
      let z = 0;
      let o = 0;
      while (n > 0) {
        const h = R.int(1, 2);
        out.push(box([o, o, z], [n, n, h]));
        z += h;
        o += 1;
        n -= 2;
      }
      return out;
    },
    style: { faces: { x: 'u', y: 'u', z: 'frame' }, field: { mode: 'x', gap: 0.3, strength: 0.35 }, view: { proj: 'axo', theta: 45, elev: 35.264 }, lines: { density: 3, ink: 0.5 }, palette: 'Riso' },
  },
  city: {
    name: 'City',
    note: 'Towers on a grid, tall faces in vertical lines, roofs nested.',
    build(R) {
      const out = [];
      const G = R.int(4, 6);
      for (let x = 0; x < G * 2; x += 2) {
        for (let y = 0; y < G * 2; y += 2) {
          if (R.chance(0.25)) continue;
          const wide = R.chance(0.25) && x < G * 2 - 2;
          place(out, box([x, y, 0], [wide ? 3 : 1 + R.int(0, 1), 1 + R.int(0, 1), R.int(1, 7)]));
        }
      }
      return out;
    },
    style: { faces: { x: 'v', y: 'v', z: 'nest' }, field: { mode: 'none', gap: 0.25, strength: 0.25 }, view: { proj: 'axo', theta: 35, elev: 30 }, lines: { density: 4, ink: 0.5 }, palette: 'Slate' },
  },
  lattice: {
    name: 'Lattice',
    note: 'Cubes floating on a 3D grid, each face picking its own pattern.',
    build(R) {
      const out = [];
      const pool = ['nest', 'echo', 'diag', 'anti', 'u', 'v', 'frame'];
      for (let x = 0; x < 4; x++)
        for (let y = 0; y < 4; y++)
          for (let z = 0; z < 4; z++) if (R.chance(0.3)) out.push(box([x * 3, y * 3, z * 3], [2, 2, 2], { x: R.pick(pool), y: R.pick(pool), z: R.pick(pool) }));
      return out;
    },
    style: { faces: { x: 'nest', y: 'nest', z: 'nest' }, field: { mode: 'none', gap: 0.35, strength: 0.25 }, view: { proj: 'axo', theta: 45, elev: 35.264 }, lines: { density: 3, ink: 0.5 }, palette: 'Verdigris' },
  },
};

/** One step of ribbon: a sheet from lattice point a to b in the x–z plane, W wide. */
function segment(a, b, y, W) {
  if (a[0] !== b[0]) return box([Math.min(a[0], b[0]), y, a[1]], [Math.abs(a[0] - b[0]), W, 0], { z: 'u' });
  return box([a[0], y, Math.min(a[1], b[1])], [0, W, Math.abs(a[1] - b[1])], { x: 'v' });
}

// Exposed for the page script (and for tests in Node).
const Corduroy = { rng, mix, PALETTES, MODES, modeTitle, bands, camera, frame, paintCanvas, toSVG, RECIPES, collide, sameBox, inside, segment, AXES, clamp };
if (typeof module !== 'undefined') module.exports = Corduroy;
else window.Corduroy = Corduroy;
