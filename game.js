// Phillips Road Walk: a walkable quarter-mile satellite map around 879 Phillips Rd NE, Massillon, OH.
// World units are image pixels of data/naip.jpg: 4 px = 1 metre. North is up.
(function () {
'use strict';
const PPM = 4;                    // pixels per metre in the map image
const WALK = 4.5 * PPM;           // walking speed, world px per second (4.5 m/s, a brisk kid jog)
const PR = 1.2 * PPM;             // player collision radius (1.2 m)
const SPRITE = 5.5 * PPM;         // drawn player size (exaggerated so it reads on a phone)
const ZOOMS = [0.6, 0.85, 1.2];   // multipliers on the base zoom
const view = document.getElementById('view');
const ctx = view.getContext('2d');
const $ = (id) => document.getElementById(id);
const G = window.__game = {ready: false, errors: [], keys: {}, pad: {x: 0, y: 0}, zoomIdx: 1, lines: false,
  player: {x: 0, y: 0, dir: 'down', step: 0, moving: false}, cam: {x: 0, y: 0, z: 1}, mapOpen: false};
let img, data, markers = [], solid, solidW, solidH, size, labelSpots = [], linesLayer = null;

// ---------- block Safari zoom, scroll and callouts ----------
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), {passive: false}));
document.addEventListener('touchmove', e => e.preventDefault(), {passive: false});
document.addEventListener('dblclick', e => e.preventDefault(), {passive: false});
let lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTouchEnd < 350) e.preventDefault(); lastTouchEnd = n; }, {passive: false});
document.addEventListener('contextmenu', e => e.preventDefault());

// ---------- loading ----------
function loadImg(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
Promise.all([loadImg('data/naip.jpg'), fetch('data/map.json').then(r => r.json()), fetch('data/markers.json').then(r => r.json())])
  .then(([i, d, m]) => { img = i; data = d; init(m); })
  .catch(e => { $('where').textContent = 'Could not load the map: ' + e; G.errors.push(String(e)); });

function lonLatToPx(lon, lat) {
  const a = data.meta.affine, dl = lon - data.meta.center_lon, dt = lat - data.meta.center_lat;
  return [a.ax[0] * dl + a.ax[1] * dt + a.ax[2], a.ay[0] * dl + a.ay[1] * dt + a.ay[2]];
}

function init(m) {
  size = data.meta.size_px;
  // markers: use x/y if the build script filled them, else compute from lat/lon
  for (const mk of (m.markers || [])) {
    let x = mk.x, y = mk.y;
    if (x == null || y == null) [x, y] = lonLatToPx(mk.lon, mk.lat);
    if (x < 0 || y < 0 || x > size || y > size) continue;
    markers.push(Object.assign({}, mk, {x, y}));
  }
  // collision mask, 2 world px (0.5 m) per cell: building footprints are solid
  solidW = solidH = Math.ceil(size / 2);
  const c = document.createElement('canvas'); c.width = solidW; c.height = solidH;
  const k = c.getContext('2d'); k.fillStyle = '#000'; k.scale(0.5, 0.5);
  for (const b of data.buildings) { k.beginPath(); for (const ring of b) ring.forEach((p, i) => i ? k.lineTo(p[0], p[1]) : k.moveTo(p[0], p[1])); k.closePath(); k.fill(); }
  for (const w of data.water) if (w.solid) { k.beginPath(); for (const ring of w.poly) ring.forEach((p, i) => i ? k.lineTo(p[0], p[1]) : k.moveTo(p[0], p[1])); k.fill(); }
  const px = k.getImageData(0, 0, solidW, solidH).data;
  solid = new Uint8Array(solidW * solidH);
  for (let i = 0; i < solid.length; i++) solid[i] = px[i * 4 + 3] > 100 ? 1 : 0;
  buildLabels();
  // start just in front of the home marker (east side, toward Phillips Rd), on a free spot
  const home = markers.find(q => q.start) || {x: size / 2, y: size / 2};
  let sx = home.x, sy = home.y;
  for (let r = 0; r < 200 && blocked(sx, sy); r += 2) { sx = home.x + r; }
  sx += 3 * PPM;   // a few steps out from the front wall
  G.player.x = sx; G.player.y = sy;
  G.cam.x = sx; G.cam.y = sy;
  resize();
  G.ready = true;
  requestAnimationFrame(loop);
}

function buildLabels() {
  // one label per road name, on the longest straight-ish piece
  const best = {};
  for (const r of data.roads) for (const line of r.line) for (let i = 1; i < line.length; i++) {
    const [x1, y1] = line[i - 1], [x2, y2] = line[i]; const len = Math.hypot(x2 - x1, y2 - y1);
    if (x1 < 60 || y1 < 60 || x2 > size - 60 || y2 > size - 60) continue;
    if (!best[r.name] || len > best[r.name].len) best[r.name] = {len, x: (x1 + x2) / 2, y: (y1 + y2) / 2, a: Math.atan2(y2 - y1, x2 - x1)};
  }
  const pretty = s => s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/ Ne$/, ' NE').replace(/(\d+)(St|Nd|Rd|Th)\b/gi, (m, n, s) => n + s.toLowerCase());
  for (const n in best) { let a = best[n].a; if (a > Math.PI / 2) a -= Math.PI; if (a < -Math.PI / 2) a += Math.PI; labelSpots.push({text: pretty(n), x: best[n].x, y: best[n].y, a, kind: 'road'}); }
  G.roadNames = Object.keys(best).map(pretty);
  for (const w of data.water) {
    // water touching the square: label at the inside edge of its outline
    let sx = 0, sy = 0, n = 0; for (const ring of w.poly) for (const p of ring) { sx += p[0]; sy += p[1]; n++; }
    labelSpots.push({text: (w.name || 'Water') + ' (west)', x: Math.max(70, sx / n + 40), y: sy / n, a: -Math.PI / 2, kind: 'water'});
  }
}

function blocked(x, y) {
  if (x < PR || y < PR || x > size - PR || y > size - PR) return true;
  for (const [dx, dy] of [[0, 0], [PR, 0], [-PR, 0], [0, PR], [0, -PR]]) {
    const cx = ((x + dx) / 2) | 0, cy = ((y + dy) / 2) | 0;
    if (solid[cy * solidW + cx]) return true;
  }
  return false;
}

// ---------- input ----------
const KEYMAP = {ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r'};
addEventListener('keydown', e => { if (KEYMAP[e.code]) { G.keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'KeyM' || e.code === 'Escape') toggleMap(); if (e.code === 'Equal') zoom(1); if (e.code === 'Minus') zoom(-1); });
addEventListener('keyup', e => { if (KEYMAP[e.code]) G.keys[KEYMAP[e.code]] = false; });

const pad = $('pad'), knob = $('padKnob'); let padId = null;
function padMove(cx, cy) {
  const r = pad.getBoundingClientRect(), R = r.width / 2;
  let dx = cx - (r.left + R), dy = cy - (r.top + R); const d = Math.hypot(dx, dy);
  if (d > R) { dx *= R / d; dy *= R / d; }
  const dead = R * 0.18;
  G.pad.x = Math.abs(dx) < dead && Math.abs(dy) < dead ? 0 : dx / R;
  G.pad.y = Math.abs(dx) < dead && Math.abs(dy) < dead ? 0 : dy / R;
  knob.style.transform = `translate(${dx * 0.6}px,${dy * 0.6}px)`;
}
function padEnd() { padId = null; G.pad.x = G.pad.y = 0; knob.style.transform = ''; }
pad.addEventListener('touchstart', e => { e.preventDefault(); const t = e.changedTouches[0]; padId = t.identifier; padMove(t.clientX, t.clientY); }, {passive: false});
pad.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === padId) padMove(t.clientX, t.clientY); }, {passive: false});
pad.addEventListener('touchend', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === padId) padEnd(); }, {passive: false});
pad.addEventListener('touchcancel', padEnd);
let mouseDown = false;
pad.addEventListener('mousedown', e => { mouseDown = true; padMove(e.clientX, e.clientY); });
addEventListener('mousemove', e => { if (mouseDown) padMove(e.clientX, e.clientY); });
addEventListener('mouseup', () => { if (mouseDown) { mouseDown = false; padEnd(); } });

function tapButton(el, fn) {
  el.addEventListener('touchstart', e => { e.preventDefault(); fn(); }, {passive: false});
  el.addEventListener('click', fn);
}
tapButton($('bMap'), () => toggleMap());
tapButton($('bClose'), () => toggleMap(false));
tapButton($('bIn'), () => zoom(1));
tapButton($('bOut'), () => zoom(-1));
tapButton($('bLines'), () => { G.lines = !G.lines; $('bLines').classList.toggle('on', G.lines); });
function zoom(d) { G.zoomIdx = Math.max(0, Math.min(ZOOMS.length - 1, G.zoomIdx + d)); }

// ---------- layout ----------
let dpr = 1, W = 0, H = 0, baseZ = 1;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  W = innerWidth; H = innerHeight;
  view.width = Math.round(W * dpr); view.height = Math.round(H * dpr);
  const s = Math.min(W, H);
  document.documentElement.style.setProperty('--pad', Math.round(Math.max(110, Math.min(170, s * 0.3))) + 'px');
  document.documentElement.style.setProperty('--btn', Math.round(Math.max(48, Math.min(64, s * 0.12))) + 'px');
  // base zoom: about 70 m across the short side of the screen
  baseZ = s / (70 * PPM);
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
function update(dt) {
  let mx = G.pad.x, my = G.pad.y;
  if (G.keys.l) mx -= 1; if (G.keys.r) mx += 1; if (G.keys.u) my -= 1; if (G.keys.d) my += 1;
  const m = Math.hypot(mx, my); const p = G.player;
  if (m > 0.05) {
    const sp = WALK * Math.min(1, m) * dt; mx /= m; my /= m;
    const nx = p.x + mx * sp, ny = p.y + my * sp;
    if (!blocked(nx, p.y)) p.x = nx; if (!blocked(p.x, ny)) p.y = ny;   // slide along walls
    p.dir = Math.abs(mx) > Math.abs(my) ? (mx > 0 ? 'right' : 'left') : (my > 0 ? 'down' : 'up');
    p.step += dt * 8; p.moving = true;
  } else p.moving = false;
  const z = baseZ * ZOOMS[G.zoomIdx]; G.cam.z = z;
  // camera follows smoothly and stops at the map edges
  const hw = W / 2 / z, hh = H / 2 / z;
  let tx = p.x, ty = p.y;
  tx = hw * 2 >= size ? size / 2 : Math.max(hw, Math.min(size - hw, tx));
  ty = hh * 2 >= size ? size / 2 : Math.max(hh, Math.min(size - hh, ty));
  const f = 1 - Math.pow(0.0005, dt);
  G.cam.x += (tx - G.cam.x) * f; G.cam.y += (ty - G.cam.y) * f;
  updateHud();
}

function nearestRoad(x, y) {
  let best = null, bd = 1e9;
  for (const r of data.roads) for (const line of r.line) for (let i = 1; i < line.length; i++) {
    const d = segDist(x, y, line[i - 1], line[i]); if (d < bd) { bd = d; best = r.name; }
  }
  return {name: best, m: bd / PPM};
}
function segDist(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  let t = l ? ((px - a[0]) * dx + (py - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
let hudT = 0;
function updateHud() {
  if (performance.now() - hudT < 250) return; hudT = performance.now();
  const p = G.player, r = nearestRoad(p.x, p.y);
  const nm = (r.name || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/ Ne$/, ' NE').replace(/(\d+)(St|Th)\b/gi, (m, n, s) => n + s.toLowerCase());
  $('where').textContent = (r.m < 12 ? 'On ' : 'Near ') + nm;
  const home = markers.find(q => q.kind === 'home');
  let near = null;
  for (const mk of markers) if (Math.hypot(mk.x - p.x, mk.y - p.y) < 14 * PPM) near = mk;
  const b = $('banner');
  if (near) { b.textContent = near.name + ': ' + near.label; b.classList.remove('hidden'); } else b.classList.add('hidden');
  if (home && !near) {
    const dx = home.x - p.x, dy = home.y - p.y, d = Math.hypot(dx, dy) / PPM;
    const arrows = ['\u2192', '\u2198', '\u2193', '\u2199', '\u2190', '\u2196', '\u2191', '\u2197'];
    const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)); $('homeHint').textContent = 'Home ' + arrows[(a + 8) % 8] + ' ' + Math.round(d) + ' m';
  } else $('homeHint').textContent = '';
}

// ---------- drawing ----------
function render() {
  if (G.mapOpen) return;
  const z = G.cam.z, cx = G.cam.x, cy = G.cam.y;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#1d2a1d'; ctx.fillRect(0, 0, W, H);
  ctx.setTransform(dpr * z, 0, 0, dpr * z, dpr * (W / 2 - cx * z), dpr * (H / 2 - cy * z));
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0);
  if (G.lines) drawLines(z);
  // edge of the quarter-mile square
  ctx.strokeStyle = 'rgba(255,220,0,.9)'; ctx.lineWidth = 3 / z; ctx.setLineDash([10 / z, 6 / z]); ctx.strokeRect(0, 0, size, size); ctx.setLineDash([]);
  for (const mk of markers) drawMarker(mk, z);
  drawPlayer(G.player);
  // labels in screen space so they stay crisp
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const L of labelSpots) {
    const sx = (L.x - cx) * z + W / 2, sy = (L.y - cy) * z + H / 2;
    if (sx < -200 || sy < -200 || sx > W + 200 || sy > H + 200) continue;
    ctx.save(); ctx.translate(sx, sy); ctx.rotate(L.a);
    ctx.font = '700 13px -apple-system,system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.strokeText(L.text, 0, 0);
    ctx.fillStyle = L.kind === 'water' ? '#9fd8ff' : '#fff'; ctx.fillText(L.text, 0, 0); ctx.restore();
  }
  for (const mk of markers) {
    const sx = (mk.x - cx) * z + W / 2, sy = (mk.y - cy) * z + H / 2 - 22;
    if (sx < -100 || sy < -100 || sx > W + 100 || sy > H + 100) continue;
    ctx.font = '700 14px -apple-system,system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    const tw = ctx.measureText(mk.name).width + 12;
    ctx.fillStyle = mk.kind === 'home' ? 'rgba(200,40,40,.92)' : 'rgba(30,90,200,.92)';
    roundRect(sx - tw / 2, sy - 20, tw, 20, 6); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(mk.name, sx, sy - 3);
  }
}
function roundRect(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function drawLines(z) {
  ctx.lineWidth = 1.5 / z;
  ctx.strokeStyle = 'rgba(255,235,80,.75)';
  for (const p of data.parcels) { ctx.beginPath(); for (const ring of p.poly) ring.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 2.5 / z;
  for (const s of data.sidewalks) for (const l of s.line) { ctx.beginPath(); l.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(255,80,60,.9)'; ctx.lineWidth = 2 / z;
  for (const b of data.buildings) { ctx.beginPath(); for (const ring of b) ring.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(90,180,255,.95)'; ctx.lineWidth = 3 / z; ctx.setLineDash([8 / z, 5 / z]);
  for (const w of data.water) for (const ring of w.poly) { ctx.beginPath(); ring.forEach((q, i) => i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.stroke(); }
  ctx.setLineDash([]);
}
function drawMarker(mk, z) {
  ctx.save(); ctx.translate(mk.x, mk.y); const s = 1 / z;
  ctx.fillStyle = mk.kind === 'home' ? '#d62828' : '#1e5ac8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5 * s;
  ctx.beginPath(); ctx.arc(0, 0, 8 * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, -8 * s); ctx.lineTo(0, -22 * s); ctx.stroke();
  ctx.restore();
}
function drawPlayer(p) {
  const s = SPRITE, bob = p.moving ? Math.sin(p.step * Math.PI) * 0.06 * s : 0;
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.beginPath(); ctx.ellipse(0, s * 0.18, s * 0.42, s * 0.24, 0, 0, Math.PI * 2); ctx.fill();
  const ang = {up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0}[p.dir];
  ctx.rotate(ang - Math.PI / 2);   // sprite is drawn facing down (+y)
  const leg = p.moving ? Math.sin(p.step * Math.PI) * s * 0.16 : 0;
  ctx.fillStyle = '#23324a';       // shoes/legs peeking out
  ctx.beginPath(); ctx.ellipse(-s * 0.14, s * 0.05 + leg, s * 0.1, s * 0.15, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(s * 0.14, s * 0.05 - leg, s * 0.1, s * 0.15, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e63946'; ctx.strokeStyle = '#fff'; ctx.lineWidth = s * 0.08;   // red jacket, shoulders
  ctx.beginPath(); ctx.ellipse(0, -bob, s * 0.36, s * 0.22, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#f1c27d';       // hands
  ctx.beginPath(); ctx.arc(-s * 0.38, s * 0.06 - leg * 0.5, s * 0.07, 0, Math.PI * 2); ctx.arc(s * 0.38, s * 0.06 + leg * 0.5, s * 0.07, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#6b3e1f';       // hair, seen from above
  ctx.beginPath(); ctx.arc(0, -bob, s * 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f1c27d';       // face side
  ctx.beginPath(); ctx.ellipse(0, s * 0.1 - bob, s * 0.13, s * 0.07, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// ---------- full map screen ----------
function toggleMap(force) {
  G.mapOpen = force === undefined ? !G.mapOpen : force;
  $('mapScreen').classList.toggle('hidden', !G.mapOpen);
  if (G.mapOpen) drawMap();
}
function drawMap() {
  const mc = $('mapCanvas'), info = $('mapInfo');
  const pad = 10, infoH = W > H ? 0 : 70;
  const s = Math.min(W - (W > H ? 230 : 2 * pad), H - 2 * pad - infoH - (W > H ? 0 : 50));
  mc.width = s * dpr; mc.height = s * dpr; mc.style.width = s + 'px'; mc.style.height = s + 'px';
  const left = W > H ? pad + 10 : (W - s) / 2, top = W > H ? (H - s) / 2 : 60;
  mc.style.left = left + 'px'; mc.style.top = top + 'px';
  if (W > H) { info.style.left = (left + s + 10) + 'px'; info.style.top = '70px'; info.style.width = (W - left - s - 30) + 'px'; info.style.bottom = ''; }
  else { info.style.left = '10px'; info.style.width = (W - 36) + 'px'; info.style.top = (top + s + 8) + 'px'; info.style.bottom = ''; }
  const k = mc.getContext('2d'), f = s / size, fs = Math.max(11, Math.round(s / 70));
  k.setTransform(dpr * f, 0, 0, dpr * f, 0, 0); k.imageSmoothingQuality = 'high'; k.drawImage(img, 0, 0);
  k.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const L of labelSpots) {
    if (L.kind !== 'road') continue;
    k.save(); k.translate(L.x * f, L.y * f); k.rotate(L.a); k.font = '700 ' + fs + 'px sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle';
    k.lineWidth = 3; k.strokeStyle = 'rgba(0,0,0,.8)'; k.strokeText(L.text, 0, 0); k.fillStyle = '#fff'; k.fillText(L.text, 0, 0); k.restore();
  }
  k.fillStyle = '#ffd400'; k.strokeStyle = '#000'; k.lineWidth = 2;
  k.beginPath(); k.arc(G.player.x * f, G.player.y * f, 6, 0, Math.PI * 2); k.fill(); k.stroke();
  for (const mk of markers) {
    k.fillStyle = mk.kind === 'home' ? '#d62828' : '#1e5ac8'; k.strokeStyle = '#fff'; k.lineWidth = 2;
    k.beginPath(); k.arc(mk.x * f, mk.y * f, fs * 0.55, 0, Math.PI * 2); k.fill(); k.stroke();
    if (s > 900) { k.font = '700 ' + fs + 'px sans-serif'; k.textAlign = 'left'; k.lineWidth = 3; k.strokeStyle = '#000'; k.strokeText(mk.label, mk.x * f + fs, mk.y * f + fs * 0.35); k.fillStyle = '#fff'; k.fillText(mk.label, mk.x * f + fs, mk.y * f + fs * 0.35); k.strokeStyle = '#fff'; k.lineWidth = 2; }
  }
  k.font = '700 ' + fs + 'px sans-serif'; k.fillStyle = '#fff'; k.textAlign = 'left'; k.fillText('N \u2191', 6, fs + 4);
  k.fillText('100 m', 8, s - 12 - fs * 0.3); k.fillRect(8, s - 10, 100 * PPM * f, 3);
}
window.addEventListener('error', e => G.errors.push(String(e.message)));
})();
