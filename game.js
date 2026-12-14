// Massillon Pixel Walk: 16 px tile pixel worlds of real quarter-mile areas of Massillon, OH. Area 1 is the square
// around 879 Phillips Rd NE. The layout comes from real data (see README). 1 tile = 1.5 m, north is up.
// One area is loaded at a time (data/a/<dir>/); walking or driving off an edge loads the neighbouring area.
(function () {
'use strict';
const SPEED = 82;                 // game px per second, same as Reindeer Rescue's overworld
const SPR_SCALE = 0.75;           // walker sprite drawn at 3/4 size, as in the overworld
const CAR_SPEED = 250;            // game px per second in the car (about 3x walking)
// short side of the screen shows about this many game px. The last three are the original levels (default 300);
// the first four zoom out until the short side shows about a whole area (4288 game px).
const ZOOM_DIV = [4300, 2400, 1350, 740, 400, 300, 210];
const ZOOM_DEFAULT = 5;
const $ = (id) => document.getElementById(id);
const view = $('view'), vctx = view.getContext('2d');
const buf = document.createElement('canvas'), ctx = buf.getContext('2d');
const G = window.__game = {ready: false, errors: [], keys: {}, pad: {x: 0, y: 0}, zoomIdx: ZOOM_DEFAULT, lots: false, mapOpen: false,
  player: {x: 0, y: 0, dir: 'down', t: 0, moving: false}, cam: {x: 0, y: 0}, driving: false, car: null, pickerOpen: false, loading: false};
let P, M, markers = [], chunks = [], treesImg, walker, grid, solid, N, T, WORLD, k16, labels = [], sortedTrees;
let AREAS = [], CITYMETA = null, MK = {markers: []}, carImg = null, cityImg = null, curArea = null, looping = false;

// ---------- block Safari zoom, scroll and callouts ----------
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), {passive: false}));
document.addEventListener('touchmove', e => { if (!(e.target.closest && e.target.closest('#areaList'))) e.preventDefault(); }, {passive: false});
document.addEventListener('dblclick', e => e.preventDefault(), {passive: false});
let lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTouchEnd < 350) e.preventDefault(); lastTouchEnd = n; }, {passive: false});
document.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('error', e => G.errors.push(String(e.message)));

// ---------- loading ----------
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('image ' + src)); i.src = src; });
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
Promise.all([getJSON('data/areas.json'), getJSON('data/markers.json'), loadImg('data/trees.png'), loadImg('img/randall_sheet.png'), loadImg('img/car_sheet.png')])
  .then(([ar, mk, ti, rs, car]) => {
    AREAS = ar.areas; CITYMETA = ar.city; MK = mk; treesImg = ti; walker = scaleSheet(rs); carImg = car;
    buildPicker();
    let last = 1; try { last = +localStorage.getItem('pixelwalk_area') || 1; } catch (e) {}
    const a = AREAS.find(q => q.n === last) || AREAS[0];
    return loadArea(a.n, null);
  })
  .catch(e => { $('where').textContent = 'Could not load the map: ' + e.message; G.errors.push(String(e)); });

// load one area (only its own files) and place the player: beside home, at an entry edge, or near the middle
function loadArea(n, entry) {
  const a = AREAS.find(q => q.n === n); if (!a) return Promise.resolve();
  G.loading = true; $('loadMsg').textContent = 'Loading Area ' + a.n + ': ' + a.name + '...'; $('loadMsg').classList.remove('hidden');
  const base = 'data/a/' + a.dir + '/';
  return Promise.all([getJSON(base + 'pixel.json'), getJSON(base + 'map.json')]).then(([p, m]) => {
    const ch = [], loads = [];
    for (let j = 0; j < p.chunks; j++) for (let i = 0; i < p.chunks; i++)
      loads.push(loadImg(base + `chunks/g_${i}_${j}.png`).then(im => { ch.push({i, j, im}); }));
    return Promise.all(loads).then(() => { P = p; M = m; chunks = ch; curArea = a; ovImg = null; init(entry); });
  }).catch(e => { G.errors.push(String(e)); toast('Could not load Area ' + n); })
    .finally(() => { G.loading = false; $('loadMsg').classList.add('hidden'); });
}

function scaleSheet(img) {   // nearest-neighbour 3/4 copy of the walker sheet (32x58 frames)
  const c = document.createElement('canvas'); c.width = Math.round(img.width * SPR_SCALE); c.height = Math.round(img.height * SPR_SCALE);
  const k = c.getContext('2d'); k.imageSmoothingEnabled = false; k.drawImage(img, 0, 0, c.width, c.height); return c;
}
function imgToGame(x, y) { return [x * k16, y * k16]; }    // NAIP image px (map.json) -> game px
function lonLatToGame(lon, lat) {
  const a = M.meta.affine, dl = lon - M.meta.center_lon, dt = lat - M.meta.center_lat;
  return imgToGame(a.ax[0] * dl + a.ax[1] * dt + a.ax[2], a.ay[0] * dl + a.ay[1] * dt + a.ay[2]);
}

function init(entry) {
  N = P.tiles; T = P.tile_px; WORLD = N * T; k16 = T / P.img_px_per_tile;
  grid = P.grid; solid = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) solid[i] = P.solid.charCodeAt(i) === 49 ? 1 : 0;
  markers = [];
  for (const m of (MK.markers || [])) {
    const [x, y] = lonLatToGame(m.lon, m.lat);
    if (x < 0 || y < 0 || x > WORLD || y > WORLD) continue;
    markers.push(Object.assign({}, m, {x, y}));
  }
  sortedTrees = P.trees.map(t => ({cx: t[0], cy: t[1], si: t[2], li: t[3], key: (t[4] + 1) * T})).sort((a, b) => a.key - b.key);
  labels = []; buildLabels();
  const p = G.player; let best = null;
  if (entry && entry.driving) {          // drove across the edge: keep driving if the road continues
    best = nearestCarSpot(entry.x, entry.y, 8 * T, entry.dir);
    if (best) { G.car = {x: best[0], y: best[1], dir: best[2]}; G.driving = true; }
    else { G.driving = false; G.car = null; best = freeSpot(entry.x, entry.y); }
  } else if (entry) {
    G.driving = false; best = freeSpot(entry.x, entry.y); G.car = null;
  } else {
    G.driving = false; G.car = null;
    const home = markers.find(q => q.start);
    if (home) {   // start beside the home marker: nearest free spot, looking east toward Phillips Rd first
      for (let r = 0; r < 400 && !best; r += 4)
        for (const [dx, dy] of [[r, 0], [r, r / 2], [r, -r / 2], [0, r], [-r, 0], [0, -r]])
          if (!best && !blocked(home.x + dx + 6, home.y + dy + 6)) best = [home.x + dx + 6, home.y + dy + 6];
    } else {      // other areas: on the road nearest the middle, else the nearest free spot
      const c = nearestCarSpot(WORLD / 2, WORLD / 2, WORLD / 2);
      best = c ? sideOfRoad(c[0], c[1], c[2]) || c : freeSpot(WORLD / 2, WORLD / 2);
    }
  }
  if (!best) best = [WORLD / 2, WORLD / 2];
  p.x = best[0]; p.y = best[1];
  if (!G.car) {   // park the car on the nearest road
    const c = nearestCarSpot(p.x, p.y, 12 * T); if (c) G.car = {x: c[0], y: c[1], dir: c[2]};
  }
  try { localStorage.setItem('pixelwalk_area', String(curArea.n)); } catch (e) {}
  $('areaName').textContent = 'Area ' + curArea.n + ': ' + curArea.name;
  $('mapTitle').textContent = 'Area ' + curArea.n + ': ' + curArea.name + ', Massillon';
  resize(); G.cam.x = camTarget().x; G.cam.y = camTarget().y;
  G.parcels = M.parcels; G.k16 = k16; G.world = WORLD; G.isSolid = (x, y) => blocked(x, y); G.isRoad = isRoadAt; G.carBlocked = carBlocked; G.nearestCarSpot = nearestCarSpot; G.area = curArea.n; G.areaName = curArea.name; document.body.classList.toggle('area1', curArea.n === 1);
  edgeT = 0; hudT = 0;
  G.ready = true; if (!looping) { looping = true; requestAnimationFrame(loop); }
}
function freeSpot(x, y) {
  for (let r = 0; r < WORLD; r += (r < 600 ? 4 : 12))
    for (let k = 0; k < 32; k++) {
      const a = k * Math.PI / 16, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (!blocked(px, py)) return [px, py];
      if (r === 0) break;
    }
  return null;
}
// ---------- car: drives on road tiles only ----------
function isRoadAt(px, py) {
  const tx = Math.floor(px / T), ty = Math.floor(py / T);
  if (tx < 0 || ty < 0 || tx >= N || ty >= N) return false;
  const c = grid.charCodeAt(ty * N + tx); return (c === 49 || c === 58) && solid[ty * N + tx] === 0;   // road or bridge
}
const CAR_HL = 34, CAR_HW = 16;   // half length / half width of the road footprint (the sprite is 76 x 36 px)
const vert = d => d === 'up' || d === 'down';
function carBlocked(x, y, dir) {
  dir = dir || (G.car && G.car.dir) || 'right';
  const hx = vert(dir) ? CAR_HW : CAR_HL, hy = vert(dir) ? CAR_HL : CAR_HW;
  if (x < 4 || y < 4 || x > WORLD - 4 || y > WORLD - 4) return true;
  for (let i = -2; i <= 2; i++) for (let j = -1; j <= 1; j++)   // 15 points over the footprint, edges and corners included
    if (!isRoadAt(x + hx * i / 2, y + hy * j)) return true;
  return false;
}
function carFit(x, y, dir) {   // nearest spot (within 16 px) where the car fits with this heading, else null
  if (!carBlocked(x, y, dir)) return [x, y];
  for (let r = 2; r <= 16; r += 2)
    for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, r], [r, -r], [-r, -r]])
      if (!carBlocked(x + dx, y + dy, dir)) return [x + dx, y + dy];
  return null;
}
function carRoomy(x, y) {
  for (const [dx, dy] of [[-40, 0], [40, 0], [0, -40], [0, 40]]) if (!isRoadAt(x + dx, y + dy)) return false;
  return true;
}
function nearestCarSpot(x, y, maxR, pref) {   // returns [x, y, dir]; dir is a heading where the car fits
  let best = null, bd = 1e18;
  const t0x = Math.floor(x / T), t0y = Math.floor(y / T), R = Math.ceil(maxR / T);
  const dirs = vert(pref) ? ['up', 'right'] : ['right', 'up'];
  for (let ty = Math.max(0, t0y - R); ty <= Math.min(N - 1, t0y + R); ty++)
    for (let tx = Math.max(0, t0x - R); tx <= Math.min(N - 1, t0x + R); tx++) {
      const cx = tx * T + T / 2, cy = ty * T + T / 2, d = (cx - x) ** 2 + (cy - y) ** 2;
      if (d > maxR * maxR) continue;
      const dr = dirs.find(q => !carBlocked(cx, cy, q)); if (!dr) continue;
      const dd = Math.sqrt(d) + (carRoomy(cx, cy) ? 0 : 48);   // prefer a spot with room around it (middle of the road)
      if (dd < bd) { bd = dd; best = [cx, cy, pref && vert(pref) === vert(dr) ? pref : dr]; }
    }
  return best;
}
function sideOfRoad(x, y, dir) {   // a walkable spot next to the car, off the road if possible
  let best = null, bd = 1e18;
  const v = vert(dir || (G.car && G.car.dir));
  for (let r = 16; r <= 90; r += 4)
    for (let k = 0; k < 16; k++) {
      const a = k * Math.PI / 8, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
      if (blocked(px, py)) continue;
      const under = Math.abs(px - x) < (v ? 22 : 40) && Math.abs(py - y) < (v ? 40 : 22);   // not on top of the car
      const d = r + (isRoadAt(px, py) ? 60 : 0) + (under ? 120 : 0);
      if (d < bd) { bd = d; best = [px, py]; }
    }
  return best;
}
function carAction() {
  if (G.mapOpen || G.pickerOpen || G.loading) return;
  const p = G.player;
  if (G.driving) {
    const s2 = sideOfRoad(p.x, p.y, p.dir) || freeSpot(p.x, p.y);
    G.car = {x: p.x, y: p.y, dir: G.car ? G.car.dir : 'right'}; G.driving = false;
    if (s2) { p.x = s2[0]; p.y = s2[1]; }
    p.dir = 'down'; toast('Parked. Tap CAR to drive again.');
  } else {
    if (!(G.car && Math.hypot(G.car.x - p.x, G.car.y - (p.y - 10)) < 4 * T)) {   // car far away: call it to the nearest road
      const c = nearestCarSpot(p.x, p.y, 7 * T);
      if (!c) { toast('Walk to a road to get in the car.'); return; }
      G.car = {x: c[0], y: c[1], dir: c[2]};
    }
    p.x = G.car.x; p.y = G.car.y; G.driving = true;
  }
  updateCarButton();
}
G.carAction = carAction;
function updateCarButton() {
  const b = $('bCar'); b.textContent = G.driving ? 'EXIT' : 'CAR'; b.classList.toggle('on', G.driving);
}
// ---------- moving between areas ----------
let edgeT = 0, edgeSide = '';
function neighbour(side) {
  if (!curArea) return null;
  const di = side === 'e' ? 1 : side === 'w' ? -1 : 0, dj = side === 'n' ? 1 : side === 's' ? -1 : 0;
  return AREAS.find(q => q.i === curArea.i + di && q.j === curArea.j + dj) || null;
}
function crossEdge(side) {
  const nb = neighbour(side), p = G.player;
  if (!nb) { toast('This is the edge of the Massillon map.'); return; }
  const m = G.driving ? 20 : 10;
  const entry = {x: side === 'e' ? m : side === 'w' ? WORLD - m : p.x, y: side === 'n' ? WORLD - m : side === 's' ? m + 10 : p.y,
                 driving: G.driving, dir: G.car ? G.car.dir : 'right'};
  toast('Area ' + nb.n + ': ' + nb.name);
  loadArea(nb.n, entry);
}
G.crossEdge = crossEdge; G.neighbour = neighbour;
let toastT = 0;
function toast(msg) { const d = $('dialog'); d.textContent = msg; d.classList.remove('hidden'); dialogUntil = performance.now() + 2200; hudT = performance.now(); }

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
  if (e.code === 'KeyM' || e.code === 'Escape' || e.code === 'KeyP') { if (G.pickerOpen) openPicker(false); else toggleMap(); }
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
tapButton($('bAreas'), () => openPicker(true));
tapButton($('b3d'), () => { location.href = '3d/'; });   // Area 1 only: the 3D walkaround
tapButton($('pkClose'), () => openPicker(false));
(function () {   // big tactile car button: presses down while touched
  const b = $('bCar');
  b.addEventListener('touchstart', e => { e.preventDefault(); b.classList.add('press'); try { navigator.vibrate && navigator.vibrate(12); } catch (x) {} carAction(); }, {passive: false});
  b.addEventListener('touchend', () => b.classList.remove('press')); b.addEventListener('touchcancel', () => b.classList.remove('press'));
  b.addEventListener('mousedown', () => b.classList.add('press')); b.addEventListener('mouseup', () => b.classList.remove('press'));
  b.addEventListener('click', carAction);
})();
addEventListener('keydown', e => { if (e.code === 'KeyC') carAction(); if (e.code === 'KeyG') openPicker(!G.pickerOpen); });
function zoom(d) { G.zoomIdx = Math.max(0, Math.min(ZOOM_DIV.length - 1, G.zoomIdx + d)); resize(); updateZoomButtons(); }
function updateZoomButtons() {   // - is disabled at the widest level, + at the closest
  $('bOut').disabled = G.zoomIdx === 0; $('bIn').disabled = G.zoomIdx === ZOOM_DIV.length - 1;
  $('bOut').setAttribute('aria-disabled', String(G.zoomIdx === 0)); $('bIn').setAttribute('aria-disabled', String(G.zoomIdx === ZOOM_DIV.length - 1));
}

// ---------- layout ----------
let dpr = 1, W = 0, H = 0, S = 2, lowZoom = false;
function layoutCarButton() {   // small pill at bottom centre; raised above the control row when the screen is too narrow
  const b = $('bCar'); if (!b) return;
  const s = Math.min(W, H), pad = Math.round(Math.max(112, Math.min(170, s * 0.3))), btn = Math.round(Math.max(46, Math.min(58, s * 0.11))), big = Math.round(Math.max(64, Math.min(96, s * 0.17)));
  const padR = 16 + pad, lookL = W - (16 + btn * 2 + 8 + 22) - big, half = 62;
  const fits = (W / 2 - half) > padR + 14 && (W / 2 + half) < lookL - 14;
  if (fits) {   // wide screens: bottom centre
    b.style.left = '50%'; b.style.right = 'auto'; b.style.width = ''; b.style.minWidth = ''; b.style.transform = '';
    b.style.bottom = 'calc(env(safe-area-inset-bottom) + 34px)'; b.classList.remove('docked');
  } else {      // narrow screens (iPhone portrait): right-aligned over the button cluster, same width, 12 px above it
    const cw = btn * 2 + 8, ch = btn * 2 + 8;
    b.style.left = 'auto'; b.style.right = 'calc(env(safe-area-inset-right) + 16px)'; b.style.width = cw + 'px'; b.style.minWidth = '0';
    b.style.transform = 'none';
    b.style.bottom = 'calc(env(safe-area-inset-bottom) + ' + (16 + ch + 12) + 'px)'; b.classList.add('docked');
  }
}
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 3); W = innerWidth; H = innerHeight;
  view.width = Math.round(W * dpr); view.height = Math.round(H * dpr);
  const div = ZOOM_DIV[G.zoomIdx];
  if (div <= 400) {   // original levels: whole device px per game px, buffer in game px, upscaled crisply
    S = Math.max(2, Math.round(Math.min(W, H) * dpr / div)); lowZoom = false;
    buf.width = Math.ceil(view.width / S); buf.height = Math.ceil(view.height / S);
  } else {           // zoomed out past the original widest: buffer at device resolution, world drawn scaled down
    S = Math.min(W, H) * dpr / div; lowZoom = true;
    buf.width = view.width; buf.height = view.height;
  }
  updateZoomButtons();
  const s = Math.min(W, H);
  document.documentElement.style.setProperty('--pad', Math.round(Math.max(112, Math.min(170, s * 0.3))) + 'px');
  document.documentElement.style.setProperty('--btn', Math.round(Math.max(46, Math.min(58, s * 0.11))) + 'px');
  document.documentElement.style.setProperty('--big', Math.round(Math.max(64, Math.min(96, s * 0.17))) + 'px');
  G.view = {S, bw: buf.width, bh: buf.height, lowZoom, zoomIdx: G.zoomIdx, div: ZOOM_DIV[G.zoomIdx]};
  if (G.mapOpen) drawMap();
  if (G.pickerOpen) drawCity();
  layoutCarButton();
}
addEventListener('resize', resize);
addEventListener('orientationchange', () => setTimeout(resize, 200));

// ---------- update ----------
let last = performance.now();
function loop(t) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  try { if (!G.mapOpen && !G.pickerOpen) update(dt); render(); } catch (e) { G.errors.push(String(e)); throw e; }
  requestAnimationFrame(loop);
}
function viewGame() { return lowZoom ? {w: buf.width / S, h: buf.height / S} : {w: buf.width, h: buf.height}; }
function camTarget() {
  const vg = viewGame(), bw = vg.w, bh = vg.h, p = G.player;
  let x = p.x - bw / 2, y = p.y - 20 - bh / 2;
  x = bw >= WORLD ? (WORLD - bw) / 2 : Math.max(0, Math.min(WORLD - bw, x));
  y = bh >= WORLD ? (WORLD - bh) / 2 : Math.max(0, Math.min(WORLD - bh, y));
  return {x, y};
}
function update(dt) {
  let mx = G.pad.x, my = G.pad.y;
  if (G.keys.l) mx -= 1; if (G.keys.r) mx += 1; if (G.keys.u) my -= 1; if (G.keys.d) my += 1;
  const m = Math.hypot(mx, my), p = G.player;
  if (G.loading) return;
  if (m > 0.05) {
    mx /= m; my /= m; const drv = G.driving, sp = (drv ? CAR_SPEED : SPEED) * dt;
    const nd = Math.abs(mx) > Math.abs(my) + 0.01 ? (mx > 0 ? 'right' : 'left') : (my > 0 ? 'down' : 'up');
    if (drv) {
      let d = nd;
      if (vert(d) !== vert(p.dir)) {   // turning: the car only turns where its new footprint fits on the road
        const fit = carFit(p.x, p.y, d);
        if (fit) { p.x = fit[0]; p.y = fit[1]; } else d = p.dir;
      }
      p.dir = d;
      const nx = p.x + mx * sp, ny = p.y + my * sp;
      if (!carBlocked(nx, p.y, d)) p.x = nx; else if (Math.abs(mx) > 0.5) { for (const o of [3, -3, 6, -6]) if (!carBlocked(nx, p.y + o, d)) { p.x = nx; p.y += o; break; } }
      if (!carBlocked(p.x, ny, d)) p.y = ny; else if (Math.abs(my) > 0.5) { for (const o of [3, -3, 6, -6]) if (!carBlocked(p.x + o, ny, d)) { p.y = ny; p.x += o; break; } }
      G.car.x = p.x; G.car.y = p.y; G.car.dir = d;
    } else {
      const nx = p.x + mx * sp, ny = p.y + my * sp;
      if (!blocked(nx, p.y)) p.x = nx;
      if (!blocked(p.x, ny)) p.y = ny;
      p.dir = nd;
    }
    p.t += dt; p.moving = true;
    // pushing against the edge of the area for a moment loads the neighbouring area
    const lim = drv ? 42 : 12, side = mx > 0.5 && p.x > WORLD - lim ? 'e' : mx < -0.5 && p.x < lim ? 'w' : my < -0.5 && p.y < lim + 6 ? 'n' : my > 0.5 && p.y > WORLD - lim ? 's' : '';
    if (side) { if (side !== edgeSide) { edgeSide = side; edgeT = 0; } edgeT += dt; if (edgeT > 0.35) { edgeT = -5; crossEdge(side); } }
    else { edgeSide = ''; edgeT = 0; }
  } else { p.moving = false; p.t += dt; edgeSide = ''; edgeT = 0; }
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
  document.body.classList.toggle('menu', G.mapOpen || G.pickerOpen);
  updateCarButton();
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
  const vg = viewGame(), bw = vg.w, bh = vg.h, cx = Math.round(G.cam.x), cy = Math.round(G.cam.y);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, buf.width, buf.height);
  if (lowZoom) ctx.setTransform(S, 0, 0, S, 0, 0);
  const CW = P.chunk_px;
  // far zoom-out: one cached half-size picture of the whole area (ground + trees) instead of chunks and ~2000 trees
  const useFar = lowZoom && S <= 0.5;
  if (useFar) { const fc = farCanvas(); ctx.drawImage(fc, -cx, -cy, WORLD, WORLD); }
  for (const c of useFar ? [] : chunks) {
    const x = c.i * CW - cx, y = c.j * CW - cy;
    if (x > bw || y > bh || x + CW < 0 || y + CW < 0) continue;
    ctx.drawImage(c.im, x, y);
  }
  if (G.lots) drawLots(cx, cy);
  if (G.car && !G.driving) drawCar(G.car.x, G.car.y, G.car.dir, cx, cy);
  // markers on the ground
  for (const mk of markers) drawPin(Math.round(mk.x - cx), Math.round(mk.y - cy), mk.kind);
  // trees and the walker or car, sorted by their feet so you can walk behind trees
  const p = G.player, pk = p.y, cell = P.tree_cell[0], sizes = P.tree_sizes;
  const vis = [];
  for (const t of useFar ? [] : sortedTrees) {
    const R = sizes[t.si] * T / 2;
    if (t.cx + cell / 2 < cx || t.cx - cell / 2 > cx + bw || t.cy + R + T < cy || t.cy - R > cy + bh) continue;
    vis.push(t);
  }
  let drewPlayer = false;
  const pr = {x0: p.x - 12, x1: p.x + 12, y0: p.y - 42, y1: p.y};
  if (useFar) { drawPlayer(p, cx, cy); drewPlayer = true; vis.length = 0; }
  for (const t of vis) {
    if (!drewPlayer && t.key > pk) { drawPlayer(p, cx, cy); drewPlayer = true; }
    const dia = sizes[t.si], R = dia * T / 2, sx = t.li * cell, sy = t.si * P.tree_cell[1] + (cell - dia * T);
    const dx = Math.round(t.cx - cell / 2 - cx), dy = Math.round(t.cy - R - cy);
    const covers = drewPlayer && t.cx - R < pr.x1 && t.cx + R > pr.x0 && t.cy - R < pr.y1 && t.cy + R > pr.y0;
    if (covers) ctx.globalAlpha = 0.5;
    ctx.drawImage(treesImg, sx, sy, cell, dia * T + T, dx, dy, cell, dia * T + T);
    ctx.globalAlpha = 1;
  }
  if (!drewPlayer) drawPlayer(p, cx, cy);
  // edge of the quarter-mile square
  ctx.strokeStyle = '#f2b544'; ctx.lineWidth = 2; ctx.strokeRect(-cx + 1, -cy + 1, WORLD - 2, WORLD - 2);
  // upscale to the screen, crisp
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  vctx.imageSmoothingEnabled = false;
  vctx.setTransform(1, 0, 0, 1, 0, 0);
  if (lowZoom) vctx.drawImage(buf, 0, 0); else vctx.drawImage(buf, 0, 0, buf.width * S, buf.height * S);
  // road names and marker labels on top, in screen pixels
  const k = S / dpr;
  vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawPlayerMarker(cx, cy, k);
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
function drawCar(x, y, dir, cx, cy) {   // 88 px frames, car body 76 x 36 px
  const k = {up: 0, right: 1, down: 2, left: 3}[dir] || 0, v = k % 2 === 0, X = Math.round(x - cx), Y = Math.round(y - cy);
  ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(X - (v ? 17 : 37) + 2, Y - (v ? 37 : 17) + 3, v ? 38 : 78, v ? 78 : 38);
  ctx.drawImage(carImg, k * 88, 0, 88, 88, X - 44, Y - 44, 88, 88);
}
let farImg = null, farArea = null;
function farCanvas() {   // ground chunks and all trees drawn once at half resolution
  if (farImg && farArea === curArea) return farImg;
  const c = document.createElement('canvas'); c.width = Math.ceil(WORLD / 2); c.height = Math.ceil(WORLD / 2);
  const g = c.getContext('2d'); g.imageSmoothingEnabled = false; g.scale(0.5, 0.5);
  const CW = P.chunk_px;
  for (const ch of chunks) g.drawImage(ch.im, ch.i * CW, ch.j * CW);
  const cell = P.tree_cell[0], sizes = P.tree_sizes;
  for (const t of sortedTrees) {
    const dia = sizes[t.si], R = dia * T / 2, sx = t.li * cell, sy = t.si * P.tree_cell[1] + (cell - dia * T);
    g.drawImage(treesImg, sx, sy, cell, dia * T + T, Math.round(t.cx - cell / 2), Math.round(t.cy - R), cell, dia * T + T);
  }
  farImg = c; farArea = curArea; return c;
}
function drawPlayerMarker(cx, cy, k) {   // zoomed out: keep the walker or car easy to find with a small ring and arrow
  if (!lowZoom) return;
  const p = G.player, sx = (p.x - cx) * k, sy = (p.y - 14 - cy) * k, r = 15;
  vctx.save();
  vctx.lineWidth = 4; vctx.strokeStyle = '#0b1020'; vctx.beginPath(); vctx.arc(sx, sy, r, 0, Math.PI * 2); vctx.stroke();
  vctx.lineWidth = 2.5; vctx.strokeStyle = '#f2b544'; vctx.beginPath(); vctx.arc(sx, sy, r, 0, Math.PI * 2); vctx.stroke();
  vctx.fillStyle = '#f2b544'; vctx.strokeStyle = '#0b1020'; vctx.lineWidth = 1.5;
  vctx.beginPath(); vctx.moveTo(sx - 6, sy - r - 11); vctx.lineTo(sx + 6, sy - r - 11); vctx.lineTo(sx, sy - r - 3); vctx.closePath(); vctx.fill(); vctx.stroke();
  vctx.restore();
}
function drawPlayer(p, cx, cy) { if (G.driving && G.car) drawCar(p.x, p.y, G.car.dir, cx, cy); else drawWalker(p, cx, cy); }
function drawWalker(p, cx, cy) {
  const fw = Math.round(32 * SPR_SCALE), fh = Math.round(58 * SPR_SCALE), foot = Math.round(55 * SPR_SCALE);
  const rows = {down: 1, up: 2, left: 3, right: 4};
  let row, frame;
  if (p.moving) { row = rows[p.dir]; frame = Math.floor(p.t * 8) % 4; }
  else { row = p.dir === 'down' ? 0 : rows[p.dir]; frame = p.dir === 'down' ? Math.floor(p.t * 1.5) % 2 : 0; }
  const x = Math.round(p.x - fw / 2 - cx), y = Math.round(p.y - foot - cy);
  ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.beginPath(); ctx.ellipse(p.x - cx, p.y - cy, 8, 3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.drawImage(walker, frame * fw, row * fh, fw, fh, x, y, fw, fh);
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
  for (const id of ['pad', 'btns', 'bLook', 'bCar', 'bAreas', 'hud', 'dialog']) {
    const e = $(id); if (!e || getComputedStyle(e).display === 'none') continue;
    const r = e.getBoundingClientRect(); if (r.width) out.push([r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]);
  }
  return out;
}

// ---------- area picker: list with big tap targets plus a small city map ----------
function buildPicker() {
  const list = $('areaList'); list.innerHTML = '';
  for (const a of AREAS) {
    const b = document.createElement('button'); b.className = 'area'; b.dataset.n = a.n;
    b.innerHTML = '<span class="num">' + a.n + '</span><span class="nm"></span>'; b.querySelector('.nm').textContent = a.name;
    b.addEventListener('click', () => pickArea(a.n)); list.appendChild(b);
  }
  loadImg('data/city.png').then(i => { cityImg = i; if (G.pickerOpen) drawCity(); }).catch(() => {});
  const cm = $('cityMap');
  cm.addEventListener('click', e => {
    const r = cm.getBoundingClientRect(), C = CITYMETA, cs = r.width / (C.imax - C.imin + 1);
    const i = C.imin + Math.floor((e.clientX - r.left) / cs), j = C.jmax - Math.floor((e.clientY - r.top) / cs);
    const a = AREAS.find(q => q.i === i && q.j === j); if (a) pickArea(a.n);
  });
}
function pickArea(n) { openPicker(false); if (!curArea || n !== curArea.n) loadArea(n, null); }
G.pickArea = pickArea;
function openPicker(on) {
  G.pickerOpen = on; if (on) toggleMap(false);
  $('picker').classList.toggle('hidden', !on); document.body.classList.toggle('menu', G.mapOpen || G.pickerOpen);
  if (on) {
    drawCity();
    for (const b of document.querySelectorAll('#areaList .area')) b.classList.toggle('cur', !!curArea && +b.dataset.n === curArea.n);
    const cur = document.querySelector('#areaList .area.cur'); if (cur) cur.scrollIntoView({block: 'center'});
  }
}
G.openPicker = openPicker;
function drawCity() {
  const cm = $('cityMap'), C = CITYMETA; if (!C) return;
  const land = W > H;
  const cols = C.imax - C.imin + 1, rows = C.jmax - C.jmin + 1;
  const maxW = land ? Math.min(W * 0.55, W - 300) : W - 24, maxH = land ? H - 80 : Math.min(H * 0.45, H - 300);
  const cs = Math.max(4, Math.floor(Math.min(maxW / cols, maxH / rows)));
  const w = cs * cols, h = cs * rows;
  cm.width = Math.round(w * dpr); cm.height = Math.round(h * dpr); cm.style.width = w + 'px'; cm.style.height = h + 'px';
  const k = cm.getContext('2d'); k.setTransform(dpr, 0, 0, dpr, 0, 0); k.imageSmoothingEnabled = false;
  k.fillStyle = '#0b1020'; k.fillRect(0, 0, w, h);
  if (cityImg) k.drawImage(cityImg, 0, 0, w, h);
  k.strokeStyle = 'rgba(255,255,255,.35)'; k.lineWidth = 1;
  k.font = '700 ' + Math.max(7, Math.floor(cs * 0.42)) + 'px "Trebuchet MS",sans-serif'; k.textAlign = 'center'; k.textBaseline = 'middle';
  for (const a of AREAS) {
    const x = (a.i - C.imin) * cs, y = (C.jmax - a.j) * cs;
    k.strokeRect(x + 0.5, y + 0.5, cs - 1, cs - 1);
    if (cs >= 15) { k.lineWidth = 3; k.strokeStyle = '#0b1020'; k.strokeText(a.n, x + cs / 2, y + cs / 2); k.fillStyle = '#fff'; k.fillText(a.n, x + cs / 2, y + cs / 2); k.lineWidth = 1; k.strokeStyle = 'rgba(255,255,255,.35)'; }
  }
  if (curArea) { k.strokeStyle = '#f2b544'; k.lineWidth = 3; k.strokeRect((curArea.i - C.imin) * cs + 1.5, (C.jmax - curArea.j) * cs + 1.5, cs - 3, cs - 3); }
  const home = AREAS[0]; k.fillStyle = '#b3262e'; k.strokeStyle = '#fff'; k.lineWidth = 1.5;
  k.fillRect((home.i - C.imin) * cs + cs / 2 - 4, (C.jmax - home.j) * cs + cs / 2 - 4, 8, 8); k.strokeRect((home.i - C.imin) * cs + cs / 2 - 4, (C.jmax - home.j) * cs + cs / 2 - 4, 8, 8);
}

// ---------- map screen ----------
let ovImg = null;
function toggleMap(force) {
  G.mapOpen = force === undefined ? !G.mapOpen : force; document.body.classList.toggle('menu', G.mapOpen || G.pickerOpen);
  $('mapScreen').classList.toggle('hidden', !G.mapOpen);
  if (G.mapOpen) { if (ovImg) drawMap(); else loadImg('data/a/' + curArea.dir + '/overview.png').then(i => { ovImg = i; drawMap(); }); }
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
