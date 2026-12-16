/* Bamboo Counter - count poles from a photo of the load's cut ends.
   Everything runs in the browser: no upload, no network, works offline. */

'use strict';

// ---------------------------------------------------------------- elements
const $ = id => document.getElementById(id);
const cv = $('cv'), ctx = cv.getContext('2d');
const els = {
  empty: $('empty'), hud: $('hud'), bar: $('bar'), n: $('n'), target: $('target'),
  hint: $('hint'), busy: $('busy'), busytext: $('busytext'), toast: $('toast'),
  sheet: $('sheet'), expectval: $('expectval'),
};

// ---------------------------------------------------------------- state
let img = null;                 // the photo, as a canvas at working size
let pts = [];                   // {x,y,r} in image pixels
let unsure = [];                // offered by detect, not counted until tapped
let spare = [];                 // detect's runners-up, best first, for unsure to draw on
let detected = null;            // what detect found, before any correction
let undoStack = [];
let view = { s: 1, tx: 0, ty: 0 };
let expected = null;
let dpr = 1;

const clone = a => a.map(p => ({ x: p.x, y: p.y, r: p.r }));
const push = () => {
  undoStack.push({ pts: clone(pts), unsure: clone(unsure) });
  if (undoStack.length > 60) undoStack.shift();
};
const median = (a, f) => { const v = a.map(f).sort((x, y) => x - y); return v[v.length >> 1]; };
const medianR = a => median(a, p => p.r);
const buzz = ms => { if (navigator.vibrate) navigator.vibrate(ms); };

// ---------------------------------------------------------------- ordering
/* Only a freshly detected batch is ordered here: row by row from the top,
   left-to-right inside a row, so the numbers travel across the photo the way
   somebody's eye does. Rows are found, not cut at fixed heights - a fixed band
   splits any row that straddles a boundary and the numbers zigzag. An end
   joins the current row while it sits within most of a radius of the row's
   centre line; packed rows are nearly two radii apart, so that never merges
   two. Ends the user taps are never re-sorted; they keep the order they were
   tapped in. */
function renumber() {
  if (!pts.length) return;
  const tol = medianR(pts) * 0.9;
  const rows = [];
  let row = null;
  for (const p of pts.sort((a, b) => a.y - b.y)) {
    if (!row || p.y - row.y > tol) rows.push(row = { y: p.y, n: 0, ends: [] });
    row.ends.push(p);
    row.y += (p.y - row.y) / ++row.n;
  }
  pts = rows.flatMap(r => r.ends.sort((a, b) => a.x - b.x));
}
const typicalR = () => pts.length ? medianR(pts)
  : (img ? Math.max(8, Math.min(img.width, img.height) * 0.028) : 20);

// ---------------------------------------------------------------- view
function fit() {
  if (!img) return;
  const w = cv.clientWidth, h = cv.clientHeight;
  view.s = Math.min(w / img.width, h / img.height) * 0.96;
  view.tx = (w - img.width * view.s) / 2;
  view.ty = (h - img.height * view.s) / 2;
  draw();
}
const toImg = (px, py) => ({ x: (px - view.tx) / view.s, y: (py - view.ty) / view.s });

const MIN_LABEL_R = 8;          // screen pixels: below this a number is a smear
const clampScale = s => Math.max(0.02, Math.min(40, s));

function resize() {
  dpr = Math.min(devicePixelRatio || 1, 2.5);   // changes when a window changes screens
  const w = cv.clientWidth, h = cv.clientHeight;
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  draw();
}
addEventListener('resize', resize);

// ---------------------------------------------------------------- drawing
/* Painting waits for the next frame, so a burst of pointer moves during a
   pinch costs one paint rather than one each. */
let frame = 0;
function draw() {
  if (!frame) frame = requestAnimationFrame(paint);
}

/* A marker is a mark on the end, not an outline of it. Drawn at the fitted
   ring's size, neighbouring marks touch and overlap wherever ends sit rim to
   rim - which is everywhere in a packed load - and the numbers drown. So a
   mark is a fraction of its ring, and never more than a fraction of the
   distance to the nearest other mark, however crowded or badly fitted. Sizes
   are in image pixels. */
const MARK_SCALE = 0.6, MARK_GAP = 0.42;
function fitMarks(list) {
  const cell = typicalR() * 2.4, grid = new Grid(cell);
  const at = list.map((m, i) => ({ x: m.x, y: m.y, i }));
  at.forEach(q => grid.add(q));
  return list.map((m, i) => {
    let near = Infinity;
    grid.any(m.x, m.y, cell, q => { if (q.i !== i) near = Math.min(near, Math.hypot(q.x - m.x, q.y - m.y)); return false; });
    return Math.min(m.r * MARK_SCALE, near * MARK_GAP);
  });
}
/* Sizes for what is on screen, counted then unsure; kept until either list
   changes, so a pinch repaints without working them out again. */
let marks = { pts: null, n: -1, unsure: null, m: -1, rad: [] };
function markRadii() {
  if (marks.pts !== pts || marks.n !== pts.length || marks.unsure !== unsure || marks.m !== unsure.length)
    marks = { pts, n: pts.length, unsure, m: unsure.length, rad: fitMarks(pts.concat(unsure)) };
  return marks.rad;
}

/* After any edit to the markers: repaint, update the badge, save. */
function changed() {
  draw(); updateCount(); persist();
}

function paint() {
  frame = 0;
  const w = cv.clientWidth, h = cv.clientHeight;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!img) return;

  ctx.save();
  ctx.translate(view.tx, view.ty);
  ctx.scale(view.s, view.s);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0);
  ctx.restore();

  const lw = Math.max(1.4, 2.2 * Math.min(view.s * 2, 1.6));
  ctx.lineWidth = lw;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let font = '';
  const n = pts.length, rad = markRadii();
  for (let i = 0; i < n + unsure.length; i++) {
    const sure = i < n, p = sure ? pts[i] : unsure[i - n], label = sure ? i + 1 : '?';
    const x = p.x * view.s + view.tx, y = p.y * view.s + view.ty, r = rad[i] * view.s;
    if (x < -r - 40 || y < -r - 40 || x > w + r + 40 || y > h + r + 40) continue;

    ctx.beginPath();
    ctx.arc(x, y, Math.max(r, 3), 0, 6.2832);
    ctx.strokeStyle = sure ? 'rgba(255,60,60,.95)' : 'rgba(70,160,255,.95)';
    ctx.stroke();

    if (r < MIN_LABEL_R) continue;           // too small to hold a number: the ring will do
    const fs = Math.round(Math.max(9, Math.min(r * 0.9, 30)));
    const f = `700 ${fs}px -apple-system,system-ui,sans-serif`;
    if (f !== font) ctx.font = font = f;     // parsing a font string is not free
    ctx.lineWidth = Math.max(2, fs * 0.28);
    ctx.strokeStyle = 'rgba(0,0,0,.85)';
    ctx.strokeText(label, x, y);
    ctx.fillStyle = sure ? '#ffd21e' : '#8fd0ff';
    ctx.fillText(label, x, y);
    ctx.lineWidth = lw;
  }
}

function updateCount() {
  els.n.textContent = pts.length;
  if (expected == null) { els.target.textContent = ''; els.target.className = ''; return; }
  const d = pts.length - expected;
  els.target.textContent = d === 0 ? `of ${expected} ✓`
    : `of ${expected} (${d > 0 ? '+' : ''}${d})`;
  els.target.className = d === 0 ? 'exact' : (d > 0 ? 'over' : 'under');
}

/* Anything that fails on a phone is invisible to whoever wrote it, so failures
   have to put themselves on screen in a form that can be read out or
   screenshotted. Silent catch blocks are how the last two attempts at this bug
   got diagnosed wrong. */
function showError(where, e) {
  const bits = [where];
  if (e) {
    bits.push(String((e && e.message) || e));
    if (e.name) bits.push('(' + e.name + ')');
  }
  bits.push('— ' + navigator.userAgent);
  const el = $('errtext');
  el.textContent = bits.join('\n');
  $('errbar').hidden = false;
}
addEventListener('error', e => showError('JS error: ' + (e.filename || '') + ':' + (e.lineno || ''), e.error || e.message));
addEventListener('unhandledrejection', e => showError('Unhandled promise rejection', e.reason));

let stageTimer = null, stageT0 = 0;
function stage(text) {
  stageT0 = performance.now();
  $('busystage').textContent = text;
  clearInterval(stageTimer);
  stageTimer = setInterval(() => {
    const s = ((performance.now() - stageT0) / 1000).toFixed(1);
    $('busystage').textContent = text + '  ' + s + 's';
  }, 200);
}

let hintTimer;
function hint(t) {
  els.hint.textContent = t; els.hint.classList.add('show');
  clearTimeout(hintTimer); hintTimer = setTimeout(() => els.hint.classList.remove('show'), 2600);
}
let toastTimer;
function toast(t) {
  els.toast.textContent = t; els.toast.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => els.toast.hidden = true, 2400);
}
function busy(on, text) {
  els.busytext.textContent = text || 'Working…';
  els.busy.hidden = !on;
  if (!on) { clearInterval(stageTimer); $('busystage').textContent = ''; }
}

// ---------------------------------------------------------------- gestures
const pointers = new Map();
let gesture = null;

cv.addEventListener('pointerdown', e => {
  if (!img) return;
  cv.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) {
    gesture = { kind: 'maybe-tap', x0: e.clientX, y0: e.clientY, t0: performance.now(),
                tx: view.tx, ty: view.ty, moved: 0 };
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    gesture = {
      kind: 'pinch',
      d0: Math.hypot(a.x - b.x, a.y - b.y),
      mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2,
      s0: view.s, tx: view.tx, ty: view.ty,
    };
  }
});

cv.addEventListener('pointermove', e => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!gesture) return;

  if (gesture.kind === 'pinch' && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    const ns = clampScale(gesture.s0 * Math.hypot(a.x - b.x, a.y - b.y) / gesture.d0);
    const r = cv.getBoundingClientRect();
    const mx = gesture.mx - r.left, my = gesture.my - r.top;
    view.s = ns;
    view.tx = mx - (mx - gesture.tx) * (ns / gesture.s0);
    view.ty = my - (my - gesture.ty) * (ns / gesture.s0);
    draw();
    return;
  }

  const dx = e.clientX - gesture.x0, dy = e.clientY - gesture.y0;
  gesture.moved = Math.max(gesture.moved, Math.hypot(dx, dy));
  if (gesture.kind === 'maybe-tap' && gesture.moved > 9) gesture.kind = 'pan';
  if (gesture.kind === 'pan') {
    view.tx = gesture.tx + dx; view.ty = gesture.ty + dy;
    draw();
  }
});

function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  const wasTap = gesture && gesture.kind === 'maybe-tap' &&
                 gesture.moved <= 9 && performance.now() - gesture.t0 < 600;
  pointers.delete(e.pointerId);
  if (wasTap && pointers.size === 0) {
    const r = cv.getBoundingClientRect();
    tap(e.clientX - r.left, e.clientY - r.top);
  }
  if (pointers.size === 0) gesture = null;
  else if (pointers.size === 1) {
    const [p] = [...pointers.values()];
    gesture = { kind: 'pan', x0: p.x, y0: p.y, t0: performance.now(),
                tx: view.tx, ty: view.ty, moved: 99 };
  }
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);

cv.addEventListener('wheel', e => {
  if (!img) return;
  e.preventDefault();
  const r = cv.getBoundingClientRect();
  const mx = e.clientX - r.left, my = e.clientY - r.top;
  const k = Math.exp(-e.deltaY * 0.0016);
  const ns = clampScale(view.s * k);
  view.tx = mx - (mx - view.tx) * (ns / view.s);
  view.ty = my - (my - view.ty) * (ns / view.s);
  view.s = ns;
  draw();
}, { passive: false });

/* The marker under a finger. A tap that lands inside a ring belongs to that
   ring, the one it is nearest the centre of first; only a tap that lands in
   no ring falls back to the nearest marker within a finger's width. Counted
   and unsure markers compete on equal terms. Without the first rule, a zoomed
   out view - where a finger covers three radii - hands every tap to whichever
   counted neighbour happens to be nearest, and the ring you touched is never
   considered. */
function hitTest(p) {
  const finger = 14 / view.s, rad = markRadii();
  let hit = null, best = Infinity;
  const consider = (list, counted, from) => list.forEach((m, i) => {
    const d = Math.hypot(m.x - p.x, m.y - p.y), r = rad[from + i];
    const rank = d < r ? d / r : d < finger ? 1 + d / finger : Infinity;
    if (rank < best) { best = rank; hit = { counted, i }; }
  });
  consider(pts, true, 0); consider(unsure, false, pts.length);
  return hit;
}

/* A tap on an existing marker removes it, a tap on an unsure ring counts it,
   a tap on bare photo adds one. That is the whole editing model - it matches
   how you would tick ends off with a finger, and undo covers the misfires. */
function tap(px, py) {
  const p = toImg(px, py), hit = hitTest(p);
  push();
  if (!hit) { pts.push({ x: p.x, y: p.y, r: typicalR() }); buzz(8); }
  else if (hit.counted) { pts.splice(hit.i, 1); buzz(12); }
  else { pts.push(...unsure.splice(hit.i, 1)); buzz(8); }
  changed();
}

// ---------------------------------------------------------------- detector
/* Gradient-vote circle finder.

   Every edge pixel points at the centre of whatever curve it sits on, so each
   one votes along its own gradient line at every plausible radius. Real cut
   ends collect votes from all the way round their rim and stand out as sharp
   peaks; noise scatters.

   Radius is then measured per peak rather than voted on, which keeps the
   accumulator two-dimensional and fast enough to run on a phone.

   The last step is the one that matters most in a yard photo: a candidate is
   only kept if its rim is bare timber. Sky, render, concrete, shadow and truck
   paint all produce round-ish edges, and colour is what separates them.

   It can look twice, even three times. The first pass works at a fixed
   resolution with a radius band sized to the frame, which suits a load shot
   filling the frame. Shot from further back, the ends shrink to the bottom of
   that band and rings get fitted across two or three of them at once - found,
   but only partly supported round their rim. So when the rings the first pass
   accepted are not nearly all supported the whole way round, a second pass
   looks again at finer resolution with a wide band reaching down to a few
   pixels. And if even that leaves the rings poorly supported, the ones that
   were supported all the way round say how big an end is in this photo, and a
   third pass searches only a narrow band around that size, which stops
   neighbours and bores being mistaken for rims. The wide pass replaces the
   first only if its rings are better supported and it finds nearly as many;
   the narrow pass, which knows the most, replaces whatever came before only
   if it finds at least as many ends - when the size was misjudged it finds
   far fewer, and gets nowhere. Photos the first pass handles never pay for
   the others. */
const DETECT_SIDE = 1200;      // first pass resolution, long side
const FINE_SIDE = 2000;        // later passes: bounded, since memory on a phone is
const COV_OK = 0.93;           // mean ring support that needs no second look
const FINE_KEEP = 0.95;        // the wide pass may find this much less and still win
const SIZE_COV = 0.75;         // a ring this well supported speaks for the end size
const SIZE_MIN_RINGS = 8;      // ...but only once there are this many to agree
const TARGET_R = 20;           // the narrow pass resamples so an end is about this big
const BAND_LO = 0.7, BAND_HI = 1.45;   // radius band round the measured end size
const PEAK_FLOOR = 0.20;       // vote peaks weaker than this fraction of the strongest are noise...
const WEAK_FLOOR = 0.12;       // ...but once the size is known, those down to here are worth offering
const TOUCH = 2.5;             // an offered ring must lie within this many radii of a counted end
const LOOSE_DARK = 0.15;       // narrow pass: a bore at least this much darker than its rim...
const LOOSE_COV = 0.5;         // ...with the ring supported at least this far round...
const LOOSE_SCORE = 0.5;       // ...and a rim at least this fraction as strong as the well-supported rings'

function detectEnds(bitmap) {
  const long = Math.max(bitmap.width, bitmap.height);
  const first = scan(bitmap, Math.min(1, DETECT_SIDE / long));
  let best = { S: first, found: settle(first) };
  const settled = () => best.found.ends.length >= 5 && support(best.S) >= COV_OK;
  const consider = (S, narrow) => {
    const found = settle(S), n = best.found.ends.length;
    const wins = narrow ? found.ends.length >= n
      : found.ends.length >= n * FINE_KEEP && support(S) > support(best.S);
    if (wins) best = { S, found };
    return S;
  };
  if (settled()) return best.found;

  const fine = Math.min(1, FINE_SIDE / long);
  const wide = consider(scan(bitmap, fine, 4, Math.max(8, first.rmin * 2 * fine / first.P.sc)));
  const r0 = endSize(wide);                        // image pixels, 0 if unknown
  if (r0 && !settled()) {
    const sc = Math.min(fine, TARGET_R / r0);
    consider(scan(bitmap, sc, r0 * sc * BAND_LO, r0 * sc * BAND_HI, true), true);
  }
  return best.found;
}
const support = S => S.ends.length ? S.ends.reduce((a, c) => a + c.cov, 0) / S.ends.length : 0;
function endSize(S) {
  const sure = S.ends.concat(S.rest).filter(c => c.cov >= SIZE_COV);
  return sure.length >= SIZE_MIN_RINGS ? medianR(sure) / S.P.sc : 0;
}

/* Acceptance thresholds. Tuned against two hand-counted loads of 100 by
   measuring recall and precision, not by eye — see README. */
const RIM_MIN_FRAC = 0.38;   // ring must read this woody to pass on colour alone
const COV_MIN = 0.68;        // ...or be supported this far round to pass without
const COV_GRAD_F = 0.55;     // gradient counted as "supported", vs the ring mean
const BORE_DARK_MIN = 0.45;  // bore this much darker than its rim reads as a hole

/* Three ways in. Colour is the primary test, but it fails on rims in shadow -
   the top of a backlit stack, where saturation collapses; nearly every end
   missed on the second test load was up there. A ring supported the whole way
   round is strong enough evidence by itself, so those pass on a much weaker
   colour showing. And an end angled away from the camera shows no bright rim
   at all, only a dark bore with timber round it, so a clearly dark bore lets
   a weak colour showing through as well. */
const accept = c => c.wood >= RIM_MIN_FRAC
  || (c.cov >= COV_MIN && c.wood >= RIM_MIN_FRAC * 0.4)
  || (c.dark >= BORE_DARK_MIN && c.wood >= RIM_MIN_FRAC * 0.5);

/* One pass at one scale: every candidate the vote map nominates, fitted and
   judged. The radius band defaults to one sized to the frame.

   When the band is locked to a measured end size, a round thing of exactly
   that size with a hollow bore and a strong rim is an end whatever colour it
   is: white and grey pipe has no tan in it for the colour test to find, and
   the size lock is what keeps stickers and signs out. Those are let in here,
   and only here.

   The same lock lets weaker vote peaks be fitted too. They are never counted:
   a weak peak is just as likely a cable loop or a lamp as a pipe hidden behind
   its neighbours. They go on the unsure list, which is only ever offered to
   the person to tap. */
function scan(bitmap, sc, lo, hi, locked) {
  const P = planes(bitmap, sc);
  const short = Math.min(P.W, P.H);
  const rmin = lo || Math.max(5, short * 0.013);
  const rmax = Math.max(rmin + 4, hi || short * 0.075);
  const fit = ringFitter(P, rmin, rmax);
  const fitted = [];
  for (const [x, y, weak] of peaks(P, vote(P, rmin, rmax), rmin * 1.25, PEAK_FLOOR, locked && WEAK_FLOOR)) {
    const c = fit(x, y);
    if (c) { c.weak = weak; fitted.push(c); }
  }
  const sure = locked ? fitted.filter(c => !c.weak && c.cov >= SIZE_COV) : [];
  const bar = sure.length >= SIZE_MIN_RINGS ? median(sure, c => c.score) * LOOSE_SCORE : Infinity;
  const judge = c => !c.weak && (accept(c) || (c.dark >= LOOSE_DARK && c.cov >= LOOSE_COV && c.score >= bar));
  return { P, rmin, fit, judge, ends: fitted.filter(judge), rest: fitted.filter(c => !judge(c)) };
}

/* Grey, gradients and the edge threshold, at one scale. */
function planes(bitmap, sc) {
  const W = Math.max(1, Math.round(bitmap.width * sc));
  const H = Math.max(1, Math.round(bitmap.height * sc));
  const oc = document.createElement('canvas');
  oc.width = W; oc.height = H;
  const octx = oc.getContext('2d', { willReadFrequently: true });
  octx.drawImage(bitmap, 0, 0, W, H);
  const rgba = octx.getImageData(0, 0, W, H).data;

  // grayscale + light blur
  const g = new Float32Array(W * H);
  for (let i = 0, p = 0; i < g.length; i++, p += 4)
    g[i] = lum(rgba[p], rgba[p + 1], rgba[p + 2]);
  smooth5(g, W, H);

  // sobel
  const gx = new Float32Array(W * H), gy = new Float32Array(W * H);
  const mag = new Float32Array(W * H);
  let mx = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) {
      const a = g[i - W - 1], b = g[i - W], c = g[i - W + 1];
      const d = g[i - 1], f = g[i + 1];
      const h = g[i + W - 1], k = g[i + W], l = g[i + W + 1];
      const sx = (c + 2 * f + l) - (a + 2 * d + h);
      const sy = (h + 2 * k + l) - (a + 2 * b + c);
      const m = Math.sqrt(sx * sx + sy * sy);
      gx[i] = sx; gy[i] = sy; mag[i] = m;
      if (m > mx) mx = m;
    }
  }

  // keep the strongest edges
  const hist = new Int32Array(256);
  const k = mx ? 255 / mx : 0;
  for (let i = 0; i < mag.length; i++) hist[Math.min(255, (mag[i] * k) | 0)]++;
  const want = Math.floor(mag.length * 0.13);
  let acc = 0, cut = 255;
  for (let b = 255; b >= 0; b--) { acc += hist[b]; if (acc >= want) { cut = b; break; } }
  return { W, H, sc, rgba, gx, gy, mag, edge: (cut / 255) * mx };
}

/* Most of the detector's time is spent here. The map carries a margin as
   wide as the largest radius, so a vote never needs a bounds check; votes
   landing in the margin, or on the outermost row and column, are dropped when
   it is cropped back. */
function vote(P, rmin, rmax) {
  const { W, H, gx, gy, mag, edge } = P;
  const m = Math.ceil(rmax) + 1, AW = W + 2 * m;
  const pad = new Float32Array(AW * (H + 2 * m));
  for (let y = 2; y < H - 2; y++) {
    for (let x = 2, i = y * W + 2; x < W - 2; x++, i++) {
      const g = mag[i];
      if (g < edge || g === 0) continue;
      const ux = gx[i] / g, uy = gy[i] / g, X = x + m, Y = y + m;
      for (let r = rmin; r <= rmax; r += 1) {
        const ox = ux * r, oy = uy * r;
        pad[((Y - oy) | 0) * AW + ((X - ox) | 0)] += 1;
        pad[((Y + oy) | 0) * AW + ((X + ox) | 0)] += 1;
      }
    }
  }
  const acc = new Float32Array(W * H);
  for (let y = 1; y < H; y++) {
    const o = (y + m) * AW + m;
    acc.set(pad.subarray(o + 1, o + W), y * W + 1);
  }
  return blur3(acc, W, H);
}

/* Local maxima of the vote map above a fraction of its strongest, strongest
   first, at least sep apart. With a lower floor given, weaker ones follow,
   marked weak. */
const MAX_PEAKS = 6000;      // more ends than any photo can show legibly
function peaks(P, sacc, sep, keep, weakKeep) {
  const { W, H } = P;
  let amax = 0;
  for (let i = 0; i < sacc.length; i++) if (sacc[i] > amax) amax = sacc[i];
  const strong = amax * keep, floor = amax * (weakKeep || keep);
  const cand = [];
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1, i = y * W + 1; x < W - 1; x++, i++) {
      const v = sacc[i];
      if (v < floor || v === 0) continue;
      if (v < sacc[i - 1] || v < sacc[i + 1] || v < sacc[i - W] || v < sacc[i + W]) continue;
      cand.push([v, x, y, v < strong]);
    }
  }
  cand.sort((a, b) => b[0] - a[0]);

  const taken = new Grid(sep), out = [];
  for (const [, x, y, weak] of cand) {
    if (out.length >= MAX_PEAKS) break;
    if (taken.any(x, y, sep, q => (q.x - x) ** 2 + (q.y - y) ** 2 < sep * sep)) continue;
    taken.add({ x, y });
    out.push([x, y, weak]);
  }
  return out;
}

/* Ring measurements for one scale. */
const NA = 56, COS = new Float32Array(NA), SIN = new Float32Array(NA);
for (let a = 0; a < NA; a++) { COS[a] = Math.cos(a * 2 * Math.PI / NA); SIN[a] = Math.sin(a * 2 * Math.PI / NA); }

function ringFitter(P, rmin, rmax) {
  const { W, H, gx, gy, rgba } = P;
  const v = new Float32Array(NA);

  /* Score a candidate ring two ways. Mean radial gradient says how strong the
     rim is; coverage says how far round it actually goes. The second is what
     separates a real end from a chance alignment - an end is supported at
     every angle, a coincidence only on one side. Coverage is only needed for
     the ring finally chosen, so the search asks for the mean alone. */
  function ringMean(px, py, r) {
    let sum = 0;
    for (let a = 0; a < NA; a++) {
      const x = (px + COS[a] * r) | 0, y = (py + SIN[a] * r) | 0;
      let q = 0;
      if (x >= 1 && y >= 1 && x < W - 1 && y < H - 1) {
        const i = y * W + x;
        q = Math.abs(gx[i] * COS[a] + gy[i] * SIN[a]);
      }
      v[a] = q; sum += q;
    }
    return sum / NA;
  }
  function coverage(px, py, r) {
    const mean = ringMean(px, py, r);
    if (!(mean > 0)) return 0;
    let n = 0;
    for (let a = 0; a < NA; a++) if (v[a] >= mean * COV_GRAD_F) n++;
    return n / NA;
  }

  /* Fit a nominated centre: the radius whose ring is best supported, then a
     nudge onto the best-fitting spot. The vote map peaks a pixel or two off
     when rims are soft, and that offset drags the measured radius with it - so
     the nudge pays for itself twice, in what gets found and in markers landing
     where the eye says they should. */
  return function fitRing(px, py, lo = rmin, hi = rmax) {
    let bestR = 0, bestS = 0;
    for (let pass = 0; pass < 2; pass++) {
      // after a nudge of two pixels at most, the radius can only move a little
      const a = pass ? Math.max(lo, bestR - 3) : lo, b = pass ? Math.min(hi, bestR + 3) : hi;
      bestR = 0; bestS = 0;
      for (let r = a; r <= b; r += 1) {
        const s = ringMean(px, py, r);
        if (s > bestS) { bestS = s; bestR = r; }
      }
      if (!bestR) return null;
      let bx = px, by = py, bs = bestS;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          const s = ringMean(px + dx, py + dy, bestR);
          if (s > bs) { bs = s; bx = px + dx; by = py + dy; }
        }
      }
      if (bx === px && by === py) break;
      px = bx; py = by;
    }
    const cov = coverage(px, py, bestR);
    const rim = rimAndBore(rgba, W, H, px, py, bestR);
    return { x: px, y: py, r: bestR, score: bestS, cov, wood: rim.wood, dark: rim.dark };
  };
}

/* Everything after the fit: overlaps, the packing prior, and what to offer as
   unsure. Coordinates come back in image pixels. */
function settle({ P, fit, judge, ends, rest }) {
  /* Ends in one load share a size; stickers, lettering and a bystander's head
     do not. Judged against the accepted ends once there are enough of them to
     have a typical size at all. */
  const rm = ends.length >= 5 ? medianR(ends) : 0;
  const sized = c => !rm || (c.r > rm * 0.5 && c.r < rm * 1.8);
  let rTop = 1;
  for (const c of ends) if (c.r > rTop) rTop = c.r;
  for (const c of rest) if (c.r > rTop) rTop = c.r;
  const clashes = (c, g) => g.any(c.x, c.y, 0.55 * (c.r + rTop),
    k => (c.x - k.x) ** 2 + (c.y - k.y) ** 2 < (0.55 * (c.r + k.r)) ** 2);

  // suppress overlaps, strongest first. Kept mild on purpose: ends really do
  // sit rim to rim, and an aggressive rule deletes the one hemmed in on every
  // side, which is exactly the miss nobody spots afterwards.
  const keep = [], kept = new Grid(rTop);
  for (const c of ends.sort((a, b) => b.score - a.score)) {
    if (sized(c) && !clashes(c, kept)) { c.k = keep.length; keep.push(c); kept.add(c); }
  }

  /* Packing prior. Ends sit roughly hexagonally, so the spot where a third end
     would touch two kept neighbours is worth a look even though the vote map
     never nominated it - hemmed in on every side, its rim votes drown in its
     neighbours'. Only spots nominated from two different pairs (three or more
     neighbours) are tried, the radius search is held near the neighbours'
     size, and the evidence bar is the fully supported one plus a rim at least
     a fraction as strong as the ends already kept - coverage is relative to
     the ring's own mean, and at an empty gap noise alone can fill it - so
     nothing gets in on geometry alone. */
  const dim = keep.length ? median(keep, c => c.score) * 0.15 : 0;
  const spots = [], spotted = new Grid(rTop), nb = [];
  const pairs = keep.length;
  for (let i = 0; i < pairs; i++) {
    const a = keep[i];
    nb.length = 0;
    // fit may sit on the bore edge, so allow neighbours up to ~3r apart
    kept.any(a.x, a.y, 1.5 * (a.r + rTop), b => {
      if (b.k > i && (b.x - a.x) ** 2 + (b.y - a.y) ** 2 <= (1.5 * (a.r + b.r)) ** 2) nb.push(b);
      return false;
    });
    nb.sort((p, q) => p.k - q.k);
    for (const b of nb) {
      const s = a.r + b.r, dx = b.x - a.x, dy = b.y - a.y;
      for (const g of [1, -1]) {
        const n = { x: (a.x + b.x) / 2 - g * dy * 0.866, y: (a.y + b.y) / 2 + g * dx * 0.866, r: s / 2 };
        spots.push(n); spotted.add(n);
      }
    }
  }
  for (const n of spots) {
    if (clashes(n, kept)) continue;
    const d2 = (n.r * 0.4) ** 2;
    if (!spotted.any(n.x, n.y, n.r * 0.4, m => m !== n && (m.x - n.x) ** 2 + (m.y - n.y) ** 2 < d2)) continue;
    const c = fit(n.x | 0, n.y | 0, n.r * 0.75, n.r * 1.25);
    if (c && c.score >= dim && c.cov >= COV_MIN && judge(c) && sized(c) && !clashes(c, kept)) {
      keep.push(c); kept.add(c);
    }
  }

  /* What did not make it, best-supported first, for the docket check to offer
     as unsure when the count falls short. Same size and spacing rules, and it
     has to sit against the pile - a ring out in the yard is not a hidden end. */
  const touches = c => kept.any(c.x, c.y, TOUCH * c.r, k => (k.x - c.x) ** 2 + (k.y - c.y) ** 2 < (TOUCH * c.r) ** 2);
  const maybe = [], maybes = new Grid(rTop);
  for (const c of rest.sort((a, b) => (b.cov + b.wood) - (a.cov + a.wood))) {
    if (sized(c) && touches(c) && !clashes(c, kept) && !clashes(c, maybes)) { maybe.push(c); maybes.add(c); }
  }
  const toImage = c => ({ x: c.x / P.sc, y: c.y / P.sc, r: c.r / P.sc });
  return { ends: keep.map(toImage), unsure: maybe.map(toImage) };
}

/* Bucketed points, so "anything near here?" costs a few cells rather than a
   pass over every end found - with a thousand ends that is the whole cost. */
class Grid {
  constructor(cell) { this.cell = Math.max(1, cell); this.m = new Map(); }
  key(cx, cy) { return cx * 16384 + cy; }
  add(p) {
    const k = this.key(Math.floor(p.x / this.cell), Math.floor(p.y / this.cell));
    const l = this.m.get(k);
    if (l) l.push(p); else this.m.set(k, [p]);
  }
  any(x, y, d, fn) {
    const c = this.cell;
    const x0 = Math.floor((x - d) / c), x1 = Math.floor((x + d) / c);
    const y0 = Math.floor((y - d) / c), y1 = Math.floor((y + d) / c);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const l = this.m.get(this.key(cx, cy));
        if (l) for (const p of l) if (fn(p)) return true;
      }
    }
    return false;
  }
}

/* In place, [1 2 3 2 1]/9 each way - two box-3 passes in one. Edges are
   clamped rather than zeroed, so the photo's own border does not read as the
   strongest edge in the picture and draw votes. */
function smooth5(a, W, H) {
  const line = new Float32Array(Math.max(W, H) + 4);
  const run = (start, step, n) => {
    for (let k = 0; k < n; k++) line[k + 2] = a[start + k * step];
    line[0] = line[1] = line[2]; line[n + 2] = line[n + 3] = line[n + 1];
    for (let k = 0; k < n; k++) {
      a[start + k * step] = (line[k] + 2 * line[k + 1] + 3 * line[k + 2] + 2 * line[k + 3] + line[k + 4]) / 9;
    }
  };
  for (let y = 0; y < H; y++) run(y * W, 1, W);
  for (let x = 0; x < W; x++) run(x, W, H);
}

function blur3(src, W, H) {
  const t = new Float32Array(W * H), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 1, i = y * W + 1; x < W - 1; x++, i++)
      t[i] = (src[i - 1] + src[i] + src[i + 1]) / 3;
  for (let y = 1; y < H - 1; y++)
    for (let x = 0, i = y * W; x < W; x++, i++)
      o[i] = (t[i - W] + t[i] + t[i + W]) / 3;
  return o;
}

const lum = (R, G, B) => 0.299 * R + 0.587 * G + 0.114 * B;

/* Colour and depth of a candidate. wood: fraction of the rim that is bare
   timber - saturation does the real work, since sun-bleached roofing and cream
   render sit in bamboo's hue band but are far paler; it reads the rim and not
   the bore, so shadowed ends still qualify. dark: how much darker the bore is
   than the rim, which an end angled away from the camera still shows when its
   rim catches no light. A culm cut through a node is a solid disc, so dark is
   never required, only allowed to help. */
const RB_N = 48, RB_K = [0.35, 0.86, 0.98];
const RB_COS = new Float32Array(RB_N), RB_SIN = new Float32Array(RB_N);
for (let a = 0; a < RB_N; a++) { RB_COS[a] = Math.cos(a * 2 * Math.PI / RB_N); RB_SIN[a] = Math.sin(a * 2 * Math.PI / RB_N); }

function rimAndBore(rgba, W, H, cx, cy, r) {
  let hit = 0, seen = 0, rim = 0, bore = 0, nb = 0;
  for (let a = 0; a < RB_N; a++) {
    for (const k of RB_K) {
      const x = (cx + RB_COS[a] * r * k) | 0, y = (cy + RB_SIN[a] * r * k) | 0;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const p = (y * W + x) * 4, R = rgba[p], G = rgba[p + 1], B = rgba[p + 2], L = lum(R, G, B);
      if (k < 0.5) { bore += L; nb++; continue; }
      seen++; rim += L;
      if (isWood(R, G, B)) hit++;
    }
  }
  return { wood: seen ? hit / seen : 0, dark: nb && rim > 0 ? 1 - (bore / nb) / (rim / seen) : 0 };
}

function isWood(R, G, B) {
  const mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn;
  if (mx < 0.16 * 255) return false;       // too dark to judge
  if (d < 0.24 * mx || d === 0) return false;   // pale render, concrete, sky
  let h;
  if (mx === R) h = 60 * (((G - B) / d) % 6);
  else if (mx === G) h = 60 * ((B - R) / d + 2);
  else h = 60 * ((R - G) / d + 4);
  if (h < 0) h += 360;
  return h >= 8 && h <= 62;                // tan / straw / brown
}

// ---------------------------------------------------------------- decoding
/* Nothing on the photo-opening path may block indefinitely. A spinner that
   never clears is indistinguishable from a crash, and the user has no way out
   of it, so every step here is either time-boxed or fire-and-forget. */
const MAX_SIDE = 2800;

function withTimeout(p, ms, what) {
  return Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error((what || 'step') + ' timed out')), ms)),
  ]);
}

function decodeViaElement(file) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); res(im); };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('browser could not decode this image')); };
    im.src = url;
  });
}

/* Redraw at a sane size. Phone cameras produce 12MP files and Safari will drop
   a canvas that gets too large, which fails as a blank screen rather than an
   error. Working at 2800px is still far more resolution than counting needs. */
function normalise(src) {
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  if (!w || !h) throw new Error('image has no dimensions');
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  if (src.close) { try { src.close(); } catch {} }
  return c;
}

/* Each decode route is tried in turn and each is time-boxed, because on Safari
   an unsupported option can leave the promise pending rather than reject. The
   budgets are short: three routes at 6s is a worst case somebody will sit
   through, three at 20s is not. */
async function decode(file) {
  let bmp = null, why = [];
  if (typeof createImageBitmap === 'function') {
    stage('decode: createImageBitmap+orientation');
    try {
      bmp = await withTimeout(
        createImageBitmap(file, { imageOrientation: 'from-image' }), 6000, 'bitmap+orientation');
    } catch (e) { why.push('bitmap+orient: ' + ((e && e.message) || e)); }
    if (!bmp) {
      stage('decode: createImageBitmap');
      try { bmp = await withTimeout(createImageBitmap(file), 6000, 'bitmap'); }
      catch (e) { why.push('bitmap: ' + ((e && e.message) || e)); }
    }
  } else {
    why.push('createImageBitmap unavailable');
  }
  if (!bmp) {
    stage('decode: img element');
    try { bmp = await withTimeout(decodeViaElement(file), 8000, 'img element'); }
    catch (e) {
      why.push('img: ' + ((e && e.message) || e));
      throw new Error(why.join(' | '));
    }
  }
  stage('resizing');
  return normalise(bmp);
}

// ---------------------------------------------------------------- actions
/* Every route to a photo on screen goes through here: a fresh pick and the
   one restored at start-up. Whichever started last wins, and Cancel counts as
   starting something - so a slow restore can never land on top of a photo
   picked while it ran. setup runs once the photo is in, before first paint. */
let loadSeq = 0;
async function openPhoto(source, text, setup) {
  const mine = ++loadSeq;
  busy(true, text);
  try {
    const c = await decode(source);
    if (mine !== loadSeq) return;          // superseded
    img = c;
    setup();
    els.empty.hidden = true; els.hud.hidden = false; els.bar.hidden = false;
    resize(); fit(); updateCount();
  } finally {
    if (mine === loadSeq) busy(false);
  }
}

async function loadFile(file) {
  if (!file) { showError('The picker returned no file.', null); return; }
  try {
    await openPhoto(file, 'Opening photo…', () => {
      pts = []; unsure = []; spare = []; detected = null; undoStack = [];
      persistNow();
      hint('Tap an end to add it. Tap a number to remove it.');
      storeImage(file);   // deliberately not awaited: storage must never gate the UI
    });
  } catch (err) {
    showError('Could not open that photo.\nfile: ' + (file.name || '?') + ' · ' +
              (file.type || 'no type') + ' · ' + (file.size || 0) + ' bytes', err);
  }
}

/* Clear the input when the picker is opened, never after it returns. On iOS,
   resetting value while the File is still being read can revoke access to the
   underlying asset, and the read then stalls instead of failing. */
function onPick(e) {
  loadFile(e.target.files && e.target.files[0]);
}
for (const id of ['file', 'file2']) {
  const el = $(id);
  el.addEventListener('click', () => { el.value = ''; });
  el.addEventListener('change', onPick);
}

$('busycancel').addEventListener('click', () => { loadSeq++; busy(false); });
$('errclose').addEventListener('click', () => { $('errbar').hidden = true; });

/* The docket count is a prior worth using: when the count falls short of it,
   show detect's next best candidates in blue for a tap to confirm. Never
   counted until tapped - reaching the docket by itself would defeat the
   check. Runs after Detect and again whenever the docket number changes. */
const MAX_SPARE = 300;
/* A runner-up is dropped once a marker sits on it - one the person tapped since
   Detect ran. The test is in image pixels, as in the detector; the tap test
   used for fingers is in screen pixels and would swallow runners-up that are
   merely nearby. */
const covered = c => pts.some(p => (p.x - c.x) ** 2 + (p.y - c.y) ** 2 < (0.55 * (p.r + c.r)) ** 2);
function offerUnsure() {
  const short = expected == null ? 0 : expected - pts.length;
  unsure = short > 0 ? spare.filter(c => !covered(c)).slice(0, short) : [];
}

let detecting = false;
$('detect').addEventListener('click', async () => {
  if (!img || detecting) return;
  detecting = true;
  busy(true, 'Finding ends…');
  await new Promise(r => setTimeout(r, 30));   // let the spinner paint
  try {
    const found = detectEnds(img);
    push();
    pts = found.ends; renumber(); detected = clone(pts);
    spare = found.unsure.slice(0, MAX_SPARE);
    offerUnsure();
    changed();
    hint(unsure.length
      ? `Found ${pts.length} of ${expected}. Blue rings are unsure — tap one to count it.`
      : `Found ${pts.length}. Now check the edges and any tight gaps.`);
  } catch (err) {
    toast('Detection failed — tap the ends instead. (' + ((err && err.message) || err) + ')');
  } finally {
    detecting = false;
    busy(false);
  }
});

$('undo').addEventListener('click', () => {
  if (!undoStack.length) { toast('Nothing to undo'); return; }
  ({ pts, unsure } = undoStack.pop());
  changed();
});

/* No confirmation dialog: undo already covers a mis-tap, and a dialog on a
   yard phone is one more thing to hit with a glove on. */
$('clear').addEventListener('click', () => {
  if (!pts.length && !unsure.length) { toast('Nothing to clear'); return; }
  push();
  pts = []; unsure = [];
  changed();
  hint('Cleared. Undo brings them back.');
});

$('fit').addEventListener('click', fit);

$('expect').addEventListener('click', () => {
  els.expectval.value = expected == null ? '' : expected;
  els.sheet.hidden = false;
  setTimeout(() => els.expectval.focus(), 50);
});
function setExpected(v) {
  expected = v;
  els.sheet.hidden = true;
  if (spare.length) offerUnsure();
  changed();
}
$('sheetok').addEventListener('click', () => {
  const v = parseInt(els.expectval.value, 10);
  setExpected(Number.isFinite(v) && v > 0 ? v : null);
});
$('sheetclear').addEventListener('click', () => {
  els.expectval.value = '';
  setExpected(null);
});
els.expectval.addEventListener('keydown', e => { if (e.key === 'Enter') $('sheetok').click(); });
els.sheet.addEventListener('click', e => { if (e.target === els.sheet) els.sheet.hidden = true; });

$('save').addEventListener('click', async () => {
  if (!img) return;
  busy(true, 'Building image…');
  try {
    const blob = await exportImage();
    logCount();
    busy(false);
    const file = new File([blob], `bamboo-${pts.length}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: `${pts.length} bamboo` });
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 20000);
      toast('Saved. If it opened in a tab, long-press to save.');
    }
  } catch (err) {
    busy(false);
    if (err && err.name !== 'AbortError') toast('Could not save the image.');
  }
});

function exportImage() {
  const k = img.width < 1800 ? 2 : 1;
  const c = document.createElement('canvas');
  c.width = img.width * k; c.height = img.height * k;
  const x = c.getContext('2d');
  x.drawImage(img, 0, 0, c.width, c.height);
  x.textAlign = 'center'; x.textBaseline = 'middle';

  const rad = fitMarks(pts);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], px = p.x * k, py = p.y * k, r = rad[i] * k;
    x.beginPath();
    x.arc(px, py, Math.max(r, 5), 0, 6.2832);
    x.lineWidth = Math.max(2, r * 0.1);
    x.strokeStyle = 'rgba(255,45,45,.97)';
    x.stroke();
    const fs = Math.max(11, r * 0.9);
    x.font = `700 ${fs}px -apple-system,system-ui,sans-serif`;
    x.lineWidth = Math.max(3, fs * 0.3);
    x.strokeStyle = 'rgba(0,0,0,.9)';
    x.strokeText(i + 1, px, py);
    x.fillStyle = '#ffd21e';
    x.fillText(i + 1, px, py);
  }

  const label = expected == null ? `TOTAL: ${pts.length}`
    : `TOTAL: ${pts.length} of ${expected}`;
  const fs = Math.max(22, c.width * 0.028);
  x.font = `700 ${fs}px -apple-system,system-ui,sans-serif`;
  x.textAlign = 'left'; x.textBaseline = 'top';
  const pad = fs * 0.45, w = x.measureText(label).width;
  x.fillStyle = 'rgba(0,0,0,.85)';
  x.fillRect(pad, pad, w + pad * 2, fs + pad * 1.6);
  x.strokeStyle = '#ffd21e'; x.lineWidth = Math.max(2, fs * 0.06);
  x.strokeRect(pad, pad, w + pad * 2, fs + pad * 1.6);
  x.fillStyle = '#ffd21e';
  x.fillText(label, pad * 2, pad * 1.7);

  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.93));
}

// ---------------------------------------------------------------- persistence
/* A half-finished count is real work. Keep the photo and the markers so a
   backgrounded tab or a dropped connection does not throw it away. */
const DB = 'bamboo-counter';
let dbOpen = null;                 // one connection, reused; dropped on any failure
function idb() {
  return dbOpen || (dbOpen = new Promise((res, rej) => {
    if (!self.indexedDB) return rej(new Error('no indexedDB'));
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => {
      const db = q.result;
      db.onversionchange = () => { db.close(); dbOpen = null; };
      res(db);
    };
    q.onerror = () => rej(q.error || new Error('open failed'));
    q.onblocked = () => rej(new Error('open blocked'));
  }));
}
/* Time-boxed, and failure is always survivable. Safari suspends IndexedDB in
   private browsing and under storage pressure - transactions there can simply
   never fire an event, so waiting on one is waiting forever. Losing the saved
   photo costs a re-pick; hanging costs the whole count. */
function kvRaw(mode, fn) {
  return idb().then(db => new Promise((res, rej) => {
    const tx = db.transaction('kv', mode);
    const r = fn(tx.objectStore('kv'));
    tx.oncomplete = () => res(r && r.result);
    tx.onerror = () => rej(tx.error || new Error('tx failed'));
    tx.onabort = () => rej(tx.error || new Error('tx aborted'));
  }));
}
async function kv(mode, fn, ms) {
  try { return await withTimeout(kvRaw(mode, fn), ms || 4000, 'storage'); }
  catch { dbOpen = null; return null; }
}
function storeImage(blob) {
  kv('readwrite', s => s.put(blob, 'photo'), 8000);   // fire and forget
}
/* Saving is batched: a run of taps writes once, shortly after the last. Any
   pending write is flushed as soon as the page is hidden, which is the last
   moment a phone reliably lets a page run. */
let persistTimer = 0;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 400);
}
function persistNow() {
  clearTimeout(persistTimer); persistTimer = 0;
  try {
    localStorage.setItem('bc-state', JSON.stringify({ pts, unsure, spare, detected, expected }));
  } catch {}
}
const flushPersist = () => { if (persistTimer) persistNow(); };
addEventListener('pagehide', flushPersist);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushPersist(); });
/* Every corrected count is a labelled photo, and labelled photos are what the
   detector is short of. Keep what detect found next to what the count ended as
   (image pixels), for the self-test page to hand back. */
function logCount() {
  try {
    const log = JSON.parse(localStorage.getItem('bc-log') || '[]');
    log.push({ t: new Date().toISOString(), w: img.width, h: img.height, expected, detected, final: pts });
    localStorage.setItem('bc-log', JSON.stringify(log.slice(-40)));
  } catch {}
}
async function restore() {
  const blob = await kv('readonly', s => s.get('photo'));
  if (!blob || loadSeq) return;    // nothing saved, or a fresh pick already started
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('bc-state') || 'null'); } catch {}
  const arr = k => (saved && Array.isArray(saved[k])) ? saved[k] : null;
  try {
    await openPhoto(blob, 'Restoring last count…', () => {
      pts = arr('pts') || []; unsure = arr('unsure') || []; spare = arr('spare') || [];
      detected = arr('detected');
      expected = saved ? (saved.expected ?? null) : null;
      if (pts.length) hint(`Picked up where you left off — ${pts.length} marked.`);
    });
  } catch {}                       // a saved photo that no longer decodes costs a re-pick
}

// ---------------------------------------------------------------- boot
/* An escape hatch worth having on a device you cannot debug: ?reset=1 throws
   away the service worker, caches and saved photo, then reloads clean. */
async function hardReset() {
  try {
    if (navigator.serviceWorker) {
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    }
    if (self.caches) for (const k of await caches.keys()) await caches.delete(k);
    localStorage.removeItem('bc-state');
    if (self.indexedDB) indexedDB.deleteDatabase(DB);
  } catch {}
  location.replace(location.pathname);
}

/* Which copy is this phone really running? The cache name is the one place the
   version lives, so show that rather than keeping a second number in step. */
async function showBuild() {
  try {
    const [name] = (await caches.keys()).filter(k => k.startsWith('bamboo-counter-'));
    if (name) $('build').textContent = name.replace('bamboo-counter-', 'version ');
  } catch {}
}

resize();
if (/[?&]reset/.test(location.search)) {
  hardReset();
} else {
  restore().catch(e => showError('Restoring the previous count failed.', e));
  if (self.caches) addEventListener('load', showBuild);
  if ('serviceWorker' in navigator) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }
}
