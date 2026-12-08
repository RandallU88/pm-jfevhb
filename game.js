// Phillips Road Pixel Walk: a 16 px tile pixel world of the real quarter mile around 879 Phillips Rd NE, Massillon, OH.
// The layout comes from real data (see README). 1 tile = 1.5 m, north is up. Style and controls follow Reindeer Rescue's overworld.
(function () {
'use strict';
const SPEED = 82;                 // game px per second, same as Reindeer Rescue's overworld
const SPR_SCALE = 0.75;           // Logan drawn at 3/4 size, as in the overworld
const ZOOM_DIV = [400, 300, 210]; // short side of the screen shows about this many game px
const $ = (id) => document.getElementById(id);
const view = $('view'), vctx = view.getContext('2d');
const buf = document.createElement('canvas'), ctx = buf.getContext('2d');
const G = window.__game = {ready: false, errors: [], keys: {}, pad: {x: 0, y: 0}, zoomIdx: 1, lots: false, mapOpen: false,
  player: {x: 0, y: 0, dir: 'down', t: 0, moving: false}, cam: {x: 0, y: 0}};
let P, M, markers = [], chunks = [], treesImg, logan, grid, solid, N, T, WORLD, k16, labels = [], sortedTrees;

// ---------- block Safari zoom, scroll and callouts ----------
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), {passive: false}));
document.addEventListener('touchmove', e => e.preventDefault(), {passive: false});
document.addEventListener('dblclick', e => e.preventDefault(), {passive: false});
let lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTouchEnd < 350) e.preventDefault(); lastTouchEnd = n; }, {passive: false});
document.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('error', e => G.errors.push(String(e.message)));

// ---------- loading ----------
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('image ' + src)); i.src = src; });
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
Promise.all([getJSON('data/pixel.json'), getJSON('data/map.json'), getJSON('data/markers.json'), loadImg('data/trees.png'), loadImg('img/logan_sheet.png')])
  .then(([p, m, mk, ti, lg]) => {
    P = p; M = m; treesImg = ti; N = P.tiles; T = P.tile_px; WORLD = N * T; k16 = T / P.img_px_per_tile;
    const loads = [];
    for (let j = 0; j < P.chunks; j++) for (let i = 0; i < P.chunks; i++)
      loads.push(loadImg(`data/chunks/g_${i}_${j}.png`).then(im => { chunks.push({i, j, im}); }));
    logan = scaleSheet(lg);
    return Promise.all(loads).then(() => init(mk));
  })
  .catch(e => { $('where').textContent = 'Could not load the map: ' + e.message; G.errors.push(String(e)); });

function scaleSheet(img) {   // nearest-neighbour 3/4 copy of Logan's sheet (32x58 frames)
  const c = document.createElement('canvas'); c.width = Math.round(img.width * SPR_SCALE); c.height = Math.round(img.height * SPR_SCALE);
  const k = c.getContext('2d'); k.imageSmoothingEnabled = false; k.drawImage(img, 0, 0, c.width, c.height); return c;
}
function imgToGame(x, y) { return [x * k16, y * k16]; }    // NAIP image px (map.json) -> game px
function lonLatToGame(lon, lat) {
  const a = M.meta.affine, dl = lon - M.meta.center_lon, dt = lat - M.meta.center_lat;
  return imgToGame(a.ax[0] * dl + a.ax[1] * dt + a.ax[2], a.ay[0] * dl + a.ay[1] * dt + a.ay[2]);
}

function init(mk) {
  grid = P.grid; solid = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) solid[i] = P.solid.charCodeAt(i) === 49 ? 1 : 0;
  for (const m of (mk.markers || [])) {
    const [x, y] = lonLatToGame(m.lon, m.lat);
    if (x < 0 || y < 0 || x > WORLD || y > WORLD) continue;
    markers.push(Object.assign({}, m, {x, y}));
  }
  sortedTrees = P.trees.map(t => ({cx: t[0], cy: t[1], si: t[2], li: t[3], key: (t[4] + 1) * T})).sort((a, b) => a.key - b.key);
  buildLabels();
  // start beside the home marker: nearest free spot, looking east toward Phillips Rd first
  const home = markers.find(q => q.start) || {x: WORLD / 2, y: WORLD / 2};
  let best = null;
  for (let r = 0; r < 400 && !best; r += 4)
    for (const [dx, dy] of [[r, 0], [r, r / 2], [r, -r / 2], [0, r], [-r, 0], [0, -r]])
      if (!best && !blocked(home.x + dx + 6, home.y + dy + 6)) best = [home.x + dx + 6, home.y + dy + 6];
  G.player.x = best[0]; G.player.y = best[1];
  resize(); G.cam.x = camTarget().x; G.cam.y = camTarget().y;
  G.parcels = M.parcels; G.k16 = k16; G.world = WORLD; G.isSolid = (x, y) => blocked(x, y);
  G.ready = true; requestAnimationFrame(loop);
}

const pretty = s => (s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/ Ne$/, ' NE').replace(/(\d+)(St|Nd|Rd|Th)\b/gi, (m, n, s) => n + s.toLowerCase());
function buildLabels() {
  const best = {};
  for (const r of M.roads) for (const line of r.line) for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i - 1], [x2, y2] = line[i], len = Math.hypot(x2 - x1, y2 - y1);
    if (Math.min(x1, y1, x2, y2) < 60 || Math.max(x1, y1, x2, y2) > M.meta.size_px - 60) continue;
    if (!best[r.name] || len > best[r.name].len) best[r.name] = {len, x: (x1 + x2) / 2, y: (y1 + y2) / 2, a: Math.atan2(y2 - y1, x2 - x1)};
  }
  for (const n in best) { let a = best[n].a; if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI;
    if (Math.abs(a) > 1.2) a = a > 0 ? Math.PI / 2 : -Math.PI / 2; const [x, y] = imgToGame(best[n].x, best[n].y); labels.push({text: pretty(n), x, y, a}); }
  G.roadNames = labels.map(l => l.text);
}

function solidAt(px, py) {
  const tx = Math.floor(px / T), ty = Math.floor(py / T);
  if (tx < 0 || ty < 0 || tx >= N || ty >= N) return true;
  return solid[ty * N + tx] === 1;
}
function blocked(x, y) {   // feet hitbox, same shape as Reindeer Rescue (x-5..x+4, y-6..y-1)
  if (x < 6 || y < 8 || x > WORLD - 6 || y > WORLD - 1) return true;
  return solidAt(x - 5, y - 6) || solidAt(x + 4, y - 6) || solidAt(x - 5, y - 1) || solidAt(x + 4, y - 1);
}

// ---------- input ----------
const KEYMAP = {ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r'};
addEventListener('keydown', e => {
  if (KEYMAP[e.code]) { G.keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'KeyM' || e.code === 'Escape' || e.code === 'KeyP') toggleMap();
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyE') look();
  if (e.code === 'Equal') zoom(1); if (e.code === 'Minus') zoom(-1);
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) G.keys[KEYMAP[e.code]] = false; });
const pad = $('pad'); let padId = null;
const arms = {u: $('dU'), d: $('dD'), l: $('dL'), r: $('dR')};
function padMove(cx, cy) {
  const r = pad.getBoundingClientRect(), R = r.width / 2;
  let dx = cx - (r.left + R), dy = cy - (r.top + R); const d = Math.hypot(dx, dy);
  if (d < R * 0.15) { G.pad.x = G.pad.y = 0; }
  else { // 8-way like a d-pad
    const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    G.pad.x = Math.round(Math.cos(a) * 1000) / 1000; G.pad.y = Math.round(Math.sin(a) * 1000) / 1000;
  }
  arms.u.classList.toggle('on', G.pad.y < -0.3); arms.d.classList.toggle('on', G.pad.y > 0.3);
  arms.l.classList.toggle('on', G.pad.x < -0.3); arms.r.classList.toggle('on', G.pad.x > 0.3);
}
function padEnd() { padId = null; G.pad.x = G.pad.y = 0; for (const k in arms) arms[k].classList.remove('on'); }
pad.addEventListener('touchstart', e => { e.preventDefault(); const t = e.changedTouches[0]; padId = t.identifier; padMove(t.clientX, t.clientY); }, {passive: false});
pad.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === padId) padMove(t.clientX, t.clientY); }, {passive: false});
pad.addEventListener('touchend', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === padId) padEnd(); }, {passive: false});
pad.addEventListener('touchcancel', padEnd);
let mouseDown = false;
pad.addEventListener('mousedown', e => { mouseDown = true; padMove(e.clientX, e.clientY); });
addEventListener('mousemove', e => { if (mouseDown) padMove(e.clientX, e.clientY); });
addEventListener('mouseup', () => { if (mouseDown) { mouseDown = false; padEnd(); } });
function tapButton(el, fn) { el.addEventListener('touchstart', e => { e.preventDefault(); fn(); }, {passive: false}); el.addEventListener('click', fn); }
tapButton($('bMap'), () => toggleMap());
tapButton($('bClose'), () => toggleMap(false));
tapButton($('bIn'), () => zoom(1));
tapButton($('bOut'), () => zoom(-1));
tapButton($('bLines'), () => { G.lots = !G.lots; $('bLines').classList.toggle('on', G.lots); });
tapButton($('bLook'), () => look());
function zoom(d) { G.zoomIdx = Math.max(0, Math.min(ZOOM_DIV.length - 1, G.zoomIdx + d)); resize(); }

// ---------- layout ----------
let dpr = 1, W = 0, H = 0, S = 2;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3); W = innerWidth; H = innerHeight;
  view.width = Math.round(W * dpr); view.height = Math.round(H * dpr);
  S = Math.max(2, Math.round(Math.min(W, H) * dpr / ZOOM_DIV[G.zoomIdx]));  // whole device px per game px
  buf.width = Math.ceil(view.width / S); buf.height = Math.ceil(view.height / S);
  const s = Math.min(W, H);
  document.documentElement.style.setProperty('--pad', Math.round(Math.max(112, Math.min(170, s * 0.3))) + 'px');
  document.documentElement.style.setProperty('--btn', Math.round(Math.max(46, Math.min(58, s * 0.11))) + 'px');
  document.documentElement.style.setProperty('--big', Math.round(Math.max(64, Math.min(96, s * 0.17))) + 'px');
  G.view = {S, bw: buf.width, bh: buf.height};
  if (G.mapOpen) drawMap();
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 200));

// ---------- update ----------
let last = performance.now();
function loop(t) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  try { if (!G.mapOpen) update(dt); render(); } catch (e) { G.errors.push(String(e)); throw e; }
  requestAnimationFrame(loop);
}
function camTarget() {
  const bw = buf.width, bh = buf.height, p = G.player;
  let x = p.x - bw / 2, y = p.y - 20 - bh / 2;
  x = bw >= WORLD ? (WORLD - bw) / 2 : Math.max(0, Math.min(WORLD - bw, x));
  y = bh >= WORLD ? (WORLD - bh) / 2 : Math.max(0, Math.min(WORLD - bh, y));
  return {x, y};
}
function update(dt) {
  let mx = G.pad.x, my = G.pad.y;
  if (G.keys.l) mx -= 1; if (G.keys.r) mx += 1; if (G.keys.u) my -= 1; if (G.keys.d) my += 1;
  const m = Math.hypot(mx, my), p = G.player;
  if (m > 0.05) {
    mx /= m; my /= m; const sp = SPEED * dt;
    const nx = p.x + mx * sp, ny = p.y + my * sp;
    if (!blocked(nx, p.y)) p.x = nx; if (!blocked(p.x, ny)) p.y = ny;
    p.dir = Math.abs(mx) > Math.abs(my) + 0.01 ? (mx > 0 ? 'right' : 'left') : (my > 0 ? 'down' : 'up');
    p.t += dt; p.moving = true;
  } else { p.moving = false; p.t += dt; }
  const tg = camTarget(), f = 1 - Math.pow(0.0004, dt);
  G.cam.x += (tg.x - G.cam.x) * f; G.cam.y += (tg.y - G.cam.y) * f;
  updateHud();
}
function nearestRoad(x, y) {
  let best = null, bd = 1e9; const ix = x / k16, iy = y / k16;
  for (const r of M.roads) for (const line of r.line) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    let t = l ? ((ix - a[0]) * dx + (iy - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(ix - a[0] - t * dx, iy - a[1] - t * dy); if (d < bd) { bd = d; best = r.name; }
  }
  return {name: pretty(best), m: bd / M.meta.px_per_m};
}
function nearMarker() { const p = G.player; let n = null; for (const mk of markers) if (Math.hypot(mk.x - p.x, mk.y - p.y) < 6 * T) n = mk; return n; }
let hudT = 0, dialogUntil = 0;
function updateHud() {
  if (performance.now() - hudT < 200) return; hudT = performance.now();
  const p = G.player, r = nearestRoad(p.x, p.y);
  $('where').textContent = (r.m < 7 ? 'On ' : 'Near ') + r.name;
  const home = markers.find(q => q.kind === 'home'), near = nearMarker();
  if (home && !near) {
    const dx = home.x - p.x, dy = home.y - p.y, d = Math.hypot(dx, dy) / T * P.tile_m;
    const arrows = ['\u2192', '\u2198', '\u2193', '\u2199', '\u2190', '\u2196', '\u2191', '\u2197'];
    $('homeHint').textContent = 'Home ' + arrows[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8] + ' ' + Math.round(d) + ' m';
  } else $('homeHint').textContent = '';
  const dlg = $('dialog');
  if (near) { dlg.textContent = near.name + ': ' + near.label; dlg.classList.remove('hidden'); }
  else if (performance.now() > dialogUntil) dlg.classList.add('hidden');
}
function look() {
  const near = nearMarker(), p = G.player, r = nearestRoad(p.x, p.y), dlg = $('dialog');
  dlg.textContent = near ? near.name + ': ' + near.label : 'You are ' + (r.m < 7 ? 'on ' : 'near ') + r.name + '.';
  dlg.classList.remove('hidden'); dialogUntil = performance.now() + 2500; G.lookCount = (G.lookCount || 0) + 1;
}

// ---------- drawing ----------
function render() {
  if (G.mapOpen) return;
  const bw = buf.width, bh = buf.height, cx = Math.round(G.cam.x), cy = Math.round(G.cam.y);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, bw, bh);
  const CW = P.chunk_px;
  for (const c of chunks) {
    const x = c.i * CW - cx, y = c.j * CW - cy;
    if (x > bw || y > bh || x + CW < 0 || y + CW < 0) continue;
    ctx.drawImage(c.im, x, y);
  }
  if (G.lots) drawLots(cx, cy);
  // markers on the ground
  for (const mk of markers) drawPin(Math.round(mk.x - cx), Math.round(mk.y - cy), mk.kind);
  // trees and Logan, sorted by their feet so you can walk behind trees
  const p = G.player, pk = p.y, cell = P.tree_cell[0], sizes = P.tree_sizes;
  const vis = [];
  for (const t of sortedTrees) {
    const R = sizes[t.si] * T / 2;
    if (t.cx + cell / 2 < cx || t.cx - cell / 2 > cx + bw || t.cy + R + T < cy || t.cy - R > cy + bh) continue;
    vis.push(t);
  }
  let drewPlayer = false;
  const pr = {x0: p.x - 12, x1: p.x + 12, y0: p.y - 42, y1: p.y};
  for (const t of vis) {
    if (!drewPlayer && t.key > pk) { drawLogan(p, cx, cy); drewPlayer = true; }
    const dia = sizes[t.si], R = dia * T / 2, sx = t.li * cell, sy = t.si * P.tree_cell[1] + (cell - dia * T);
    const dx = Math.round(t.cx - cell / 2 - cx), dy = Math.round(t.cy - R - cy);
    const covers = drewPlayer && t.cx - R < pr.x1 && t.cx + R > pr.x0 && t.cy - R < pr.y1 && t.cy + R > pr.y0;
    if (covers) ctx.globalAlpha = 0.5;
    ctx.drawImage(treesImg, sx, sy, cell, dia * T + T, dx, dy, cell, dia * T + T);
    ctx.globalAlpha = 1;
  }
  if (!drewPlayer) drawLogan(p, cx, cy);
  // edge of the quarter-mile square
  ctx.strokeStyle = '#f2b544'; ctx.lineWidth = 2; ctx.strokeRect(-cx + 1, -cy + 1, WORLD - 2, WORLD - 2);
  // upscale to the screen, crisp
  vctx.imageSmoothingEnabled = false;
  vctx.setTransform(1, 0, 0, 1, 0, 0);
  vctx.drawImage(buf, 0, 0, bw * S, bh * S);
  // road names and marker labels on top, in screen pixels
  const k = S / dpr;
  vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (G.lots) drawLotLabels(vctx, q => (q * k16 - cx) * k, q => (q * k16 - cy) * k, k16 * k, 13, domRects(), W, H);
  vctx.font = '700 12px "Trebuchet MS",sans-serif'; vctx.textAlign = 'center'; vctx.textBaseline = 'middle';
  for (const L of labels) {
    const sx = (L.x - cx) * k, sy = (L.y - cy) * k;
    if (sx < -150 || sy < -150 || sx > W + 150 || sy > H + 150) continue;
    vctx.save(); vctx.translate(sx, sy); vctx.rotate(L.a);
    const w = vctx.measureText(L.text).width + 10;
    vctx.fillStyle = '#2d6a3e'; vctx.strokeStyle = '#e8ecf6'; vctx.lineWidth = 1.5;
    vctx.fillRect(-w / 2, -9, w, 18); vctx.strokeRect(-w / 2, -9, w, 18);
    vctx.fillStyle = '#fff'; vctx.fillText(L.text, 0, 1); vctx.restore();
  }
  for (const mk of markers) {
    const sx = (mk.x - cx) * k, sy = (mk.y - cy - 26) * k;
    if (sx < -100 || sy < -100 || sx > W + 100 || sy > H + 100) continue;
    vctx.font = '700 13px "Trebuchet MS",sans-serif';
    const w = vctx.measureText(mk.name).width + 12;
    vctx.fillStyle = mk.kind === 'home' ? '#b3262e' : '#1f5fae'; vctx.fillRect(sx - w / 2, sy - 20, w, 18);
    vctx.strokeStyle = '#fff'; vctx.lineWidth = 1.5; vctx.strokeRect(sx - w / 2, sy - 20, w, 18);
    vctx.fillStyle = '#fff'; vctx.fillText(mk.name, sx, sy - 10);
  }
}
function drawPin(x, y, kind) {   // little pixel flag on a post
  const c = kind === 'home' ? '#b3262e' : '#1f5fae';
  ctx.fillStyle = '#1e2226'; ctx.fillRect(x - 1, y - 22, 3, 22);
  ctx.fillStyle = '#e8ecf6'; ctx.fillRect(x, y - 22, 1, 21);
  ctx.fillStyle = '#1e2226'; ctx.fillRect(x + 1, y - 23, 12, 9);
  ctx.fillStyle = c; ctx.fillRect(x + 2, y - 22, 10, 7);
  ctx.fillStyle = '#f2b544'; ctx.fillRect(x + 5, y - 20, 3, 3);
  ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fillRect(x - 3, y, 8, 2);
}
function drawLogan(p, cx, cy) {
  const fw = Math.round(32 * SPR_SCALE), fh = Math.round(58 * SPR_SCALE), foot = Math.round(55 * SPR_SCALE);
  const rows = {down: 1, up: 2, left: 3, right: 4};
  let row, frame;
  if (p.moving) { row = rows[p.dir]; frame = Math.floor(p.t * 8) % 4; }
  else { row = p.dir === 'down' ? 0 : rows[p.dir]; frame = p.dir === 'down' ? Math.floor(p.t * 1.5) % 2 : 0; }
  const x = Math.round(p.x - fw / 2 - cx), y = Math.round(p.y - foot - cy);
  ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.beginPath(); ctx.ellipse(p.x - cx, p.y - cy, 8, 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.drawImage(logan, frame * fw, row * fh, fw, fh, x, y, fw, fh);
}
function drawLots(cx, cy) {
  ctx.strokeStyle = 'rgba(255,235,80,.85)'; ctx.lineWidth = 1;
  for (const pc of M.parcels) for (const ring of pc.poly) {
    ctx.beginPath(); ring.forEach((q, i) => { const x = Math.round(q[0] * k16 - cx) + 0.5, y = Math.round(q[1] * k16 - cy) + 0.5; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); ctx.stroke();
  }
}

// Lot address labels (real Stark County site addresses). Full address if it fits inside the lot, else the house
// number only; labels never overlap each other or the on-screen controls.
function drawLotLabels(c, toX, toY, scale, fpx, avoid, vw, vh) {
  c.save(); c.font = '700 ' + fpx + 'px "Trebuchet MS",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.lineJoin = 'round'; c.lineWidth = Math.max(3, fpx / 3.4); c.strokeStyle = '#0b1020';
  const drawn = [], list = M.parcels.filter(q => q.addr).sort((a, b) => b.lw - a.lw);
  const hit = (b, r) => !(b[2] <= r[0] || r[2] <= b[0] || b[3] <= r[1] || r[3] <= b[1]);
  for (const q of list) {
    const x = toX(q.lbl[0]), y = toY(q.lbl[1]), lw = q.lw * scale;
    if (x < -60 || y < -20 || x > vw + 60 || y > vh + 20) continue;
    for (const txt of [q.addr, q.num]) {
      const w = c.measureText(txt).width, box = [x - w / 2 - 3, y - fpx * 0.62, x + w / 2 + 3, y + fpx * 0.62];
      if (txt === q.addr && w > lw * 0.98) continue;                 // full address does not fit this lot: try the number
      if (txt === q.num && w > lw * 1.25) break;                      // not even the number fits
      if (avoid.some(r => hit(box, r)) || drawn.some(r => hit(box, r))) continue;
      c.strokeText(txt, x, y); c.fillStyle = q.addr === HOME_ADDR ? '#ffd2d2' : '#fff6b0'; c.fillText(txt, x, y);
      drawn.push(box); q.shown = txt; break;
    }
  }
  c.restore();
}
const HOME_ADDR = '879 Phillips Rd NE';
function domRects() {   // on-screen controls the labels must stay clear of
  const out = [];
  for (const id of ['pad', 'btns', 'bLook', 'hud', 'dialog']) {
    const e = $(id); if (!e || getComputedStyle(e).display === 'none') continue;
    const r = e.getBoundingClientRect(); if (r.width) out.push([r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]);
  }
  return out;
}

// ---------- map screen ----------
let ovImg = null;
function toggleMap(force) {
  G.mapOpen = force === undefined ? !G.mapOpen : force;
  $('mapScreen').classList.toggle('hidden', !G.mapOpen);
  if (G.mapOpen) { if (ovImg) drawMap(); else loadImg('data/overview.png').then(i => { ovImg = i; drawMap(); }); }
}
function drawMap() {
  if (!ovImg) return;
  const mc = $('mapCanvas'), info = $('mapInfo'), land = W > H;
  const s = Math.floor(land ? Math.min(W - 250, H - 26) : Math.min(W - 26, H - 200));
  mc.width = Math.round(s * dpr); mc.height = Math.round(s * dpr); mc.style.width = s + 'px'; mc.style.height = s + 'px';
  const left = land ? 12 : Math.round((W - s) / 2 - 3), top = land ? Math.round((H - s) / 2 - 3) : 60;
  mc.style.left = left + 'px'; mc.style.top = top + 'px';
  if (land) { info.style.left = (left + s + 16) + 'px'; info.style.top = '64px'; info.style.width = (W - left - s - 40) + 'px'; }
  else { info.style.left = '10px'; info.style.top = (top + s + 12) + 'px'; info.style.width = (W - 36) + 'px'; }
  const k = mc.getContext('2d'); k.imageSmoothingEnabled = false;
  k.setTransform(1, 0, 0, 1, 0, 0); k.drawImage(ovImg, 0, 0, mc.width, mc.height);
  k.setTransform(dpr, 0, 0, dpr, 0, 0);
  const f = s / WORLD, fs = Math.max(10, Math.round(s / 60));
  if (G.lots) {   // lot lines and house numbers on the whole-map screen too
    k.strokeStyle = 'rgba(255,235,80,.85)'; k.lineWidth = 1;
    for (const pc of M.parcels) for (const ring of pc.poly) { k.beginPath(); ring.forEach((q, i) => { const x = q[0] * k16 * f, y = q[1] * k16 * f; i ? k.lineTo(x, y) : k.moveTo(x, y); }); k.stroke(); }
    drawLotLabels(k, q => q * k16 * f, q => q * k16 * f, k16 * f, Math.max(8, Math.round(s / 80)), [], s, s);
  }
  k.font = '700 ' + fs + 'px "Trebuchet MS",sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle';
  for (const L of labels) { k.save(); k.translate(L.x * f, L.y * f); k.rotate(L.a); k.lineWidth = 3; k.strokeStyle = '#0b1020'; k.strokeText(L.text, 0, 0); k.fillStyle = '#fff'; k.fillText(L.text, 0, 0); k.restore(); }
  for (const mk of markers) {
    k.fillStyle = mk.kind === 'home' ? '#b3262e' : '#1f5fae'; k.strokeStyle = '#fff'; k.lineWidth = 2;
    k.fillRect(mk.x * f - fs * 0.45, mk.y * f - fs * 0.45, fs * 0.9, fs * 0.9); k.strokeRect(mk.x * f - fs * 0.45, mk.y * f - fs * 0.45, fs * 0.9, fs * 0.9);
    if (s > 700) { k.textAlign = 'left'; k.lineWidth = 3; k.strokeStyle = '#0b1020'; k.strokeText(mk.label, mk.x * f + fs, mk.y * f); k.fillStyle = '#fff'; k.fillText(mk.label, mk.x * f + fs, mk.y * f); k.textAlign = 'center'; }
  }
  k.fillStyle = '#f2b544'; k.strokeStyle = '#0b1020'; k.lineWidth = 2;
  k.beginPath(); k.arc(G.player.x * f, G.player.y * f, Math.max(4, fs * 0.4), 0, Math.PI * 2); k.fill(); k.stroke();
  k.textAlign = 'left'; k.fillStyle = '#fff'; k.fillText('N \u2191', 6, fs);
  const px100 = 100 / P.tile_m * T * f; k.fillRect(8, s - 10, px100, 3); k.fillText('100 m', 8, s - 10 - fs * 0.6);
}
})();
