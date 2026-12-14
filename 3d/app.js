// Area 1 in 3D: real USGS 3DEP 1 m bare-earth terrain, the 2D pixel art draped on it, block houses and trees, Randall on foot or in the car.
import * as THREE from 'three';
const $ = id => document.getElementById(id);
const G = window.__g3d = {ready: false, errors: [], pad: {x: 0, y: 0}, keys: {}, driving: false, exag: 1, labels: false,
  player: {x: 0, z: 0, y: 0, dir: 'down', t: 0, moving: false}, car: null, camIdx: 2, frames: [], cpu: []};
window.addEventListener('error', e => G.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => G.errors.push(String(e.reason)));

// ---------- block Safari zoom, scroll and callouts ----------
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), {passive: false}));
document.addEventListener('touchmove', e => e.preventDefault(), {passive: false});
document.addEventListener('dblclick', e => e.preventDefault(), {passive: false});
let lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTouchEnd < 350 && e.cancelable) e.preventDefault(); lastTouchEnd = n; }, {passive: false});
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('wheel', e => e.preventDefault(), {passive: false});
if (/[?&]draft=1/.test(location.search) || document.querySelector('meta[name=robots]')) $('draft').classList.remove('hidden');

// ---------- palettes (same as the 2D builder) ----------
const ROOFS = [[[122, 128, 140], [96, 102, 114]], [[140, 98, 68], [112, 76, 52]], [[168, 82, 64], [136, 62, 48]], [[86, 90, 98], [66, 70, 78]], [[176, 178, 182], [148, 150, 156]]];
const WALLS = [[230, 220, 195], [188, 198, 208], [168, 92, 68], [214, 206, 186], [200, 190, 160]];
const LEAVES = [[[35, 88, 38], [50, 115, 46]], [[50, 115, 46], [74, 145, 58]], [[74, 145, 58], [104, 172, 74]]];
const CAM_DIST = [5, 8, 11, 22, 40, 80, 160, 320];
const WALK = 4.2, CAR_SPEED = 15, CAR_HL = 2.3, CAR_HW = 0.95, FOOT = 0.3, WALL_H = 4.0;

let S, SIZE, TM, NT, TN, TSTEP, H0 = [], grid, solid;
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const loadTex = u => new Promise((ok, no) => new THREE.TextureLoader().load(u, ok, undefined, () => no(new Error('texture ' + u))));

// ---------- renderer ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
G.pixelRatio = Math.min(window.devicePixelRatio || 1, 2); renderer.setPixelRatio(G.pixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const SKY = 0x9fd3f0;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 300, 1400);
const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 3000);
scene.add(new THREE.HemisphereLight(0xdfefff, 0x5a6a3a, 1.35));
const sun = new THREE.DirectionalLight(0xfff4e0, 1.9); sun.position.set(-0.55, 1, 0.35); scene.add(sun);   // low-ish NW sun shows the slopes
G.renderer = renderer; G.renderOnce = () => renderer.render(scene, camera);

// ---------- terrain height (matches the mesh triangles exactly) ----------
function hv(i, j) { return H0[j * TN + i] * G.exag; }
function heightAt(x, z) {
  const fx0 = Math.max(0, Math.min(TN - 1.0001, x / TSTEP)), fz0 = Math.max(0, Math.min(TN - 1.0001, z / TSTEP));
  const i = Math.floor(fx0), j = Math.floor(fz0), fx = fx0 - i, fz = fz0 - j;
  const h00 = hv(i, j), h10 = hv(i + 1, j), h01 = hv(i, j + 1), h11 = hv(i + 1, j + 1);
  if (fx + fz <= 1) return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
}
const elevM = (x, z) => S.terrain.base + heightAt(x, z) / G.exag;   // real metres NAVD88 at a spot
const ft = m => m / 0.3048;
G.heightAt = heightAt; G.elevM = elevM;

// ---------- tile grid helpers ----------
const tileAt = (x, z) => { const tx = Math.floor(x / TM), tz = Math.floor(z / TM); return (tx < 0 || tz < 0 || tx >= NT || tz >= NT) ? -1 : tz * NT + tx; };
function isSolid(x, z) { const t = tileAt(x, z); return t < 0 || solid[t] === '1'; }
function isRoad(x, z) { const t = tileAt(x, z); if (t < 0) return false; const c = grid[t]; return (c === '1' || c === ':') && solid[t] === '0'; }
function carFits(x, z, h) {
  const fx = Math.cos(h), fz = Math.sin(h);
  for (let a = -1; a <= 1.001; a += 0.5) for (let b = -1; b <= 1.001; b += 1) {
    const px = x + fx * a * CAR_HL - fz * b * CAR_HW, pz = z + fz * a * CAR_HL + fx * b * CAR_HW;
    if (!isRoad(px, pz)) return false;
  }
  return true;
}
function walkFree(x, z) {
  if (x < 0.6 || z < 0.6 || x > SIZE - 0.6 || z > SIZE - 0.6) return false;   // the area edge is a wall
  return !isSolid(x - FOOT, z - FOOT) && !isSolid(x + FOOT, z - FOOT) && !isSolid(x - FOOT, z + FOOT) && !isSolid(x + FOOT, z + FOOT);
}
G.carFits = carFits; G.isRoad = isRoad; G.walkFree = walkFree;

// ---------- build: terrain ----------
let terrainMesh, houseMesh, trunkMesh, crownA, crownB, homeMarker;
function buildTerrain(tex) {
  const n = TN, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i; pos[k * 3] = i * TSTEP; pos[k * 3 + 1] = 0; pos[k * 3 + 2] = j * TSTEP;
    uv[k * 2] = i / (n - 1); uv[k * 2 + 1] = 1 - j / (n - 1);
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6); let q = 0;
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = (j + 1) * n + i, c = (j + 1) * n + i + 1, d = j * n + i + 1;
    idx[q++] = a; idx[q++] = b; idx[q++] = d; idx[q++] = b; idx[q++] = c; idx[q++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  terrainMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({map: tex}));
  scene.add(terrainMesh);
  // earth skirt round the edge so the square reads as a slice of real ground
  const sk = [], sc = [];
  const edge = [];
  for (let i = 0; i < n; i++) edge.push([i, 0]); for (let j = 1; j < n; j++) edge.push([n - 1, j]);
  for (let i = n - 2; i >= 0; i--) edge.push([i, n - 1]); for (let j = n - 2; j > 0; j--) edge.push([0, j]); edge.push([0, 0]);
  G._edge = edge;
  const skg = new THREE.BufferGeometry();
  skg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edge.length * 6), 3));
  const si = []; for (let e = 0; e < edge.length - 1; e++) { const a = e * 2, b = a + 1, c = a + 2, d = a + 3; si.push(a, b, c, b, d, c); }
  skg.setIndex(si);
  G._skirt = new THREE.Mesh(skg, new THREE.MeshLambertMaterial({color: 0x6b4a2e, side: THREE.DoubleSide}));
  scene.add(G._skirt);
}
function shapeTerrain() {
  const p = terrainMesh.geometry.attributes.position;
  for (let k = 0; k < TN * TN; k++) p.array[k * 3 + 1] = H0[k] * G.exag;
  p.needsUpdate = true; terrainMesh.geometry.computeVertexNormals(); terrainMesh.geometry.computeBoundingSphere();
  const sp = G._skirt.geometry.attributes.position; let o = 0;
  for (const [i, j] of G._edge) { const x = i * TSTEP, z = j * TSTEP, y = hv(i, j); sp.array.set([x, y, z, x, -6, z], o); o += 6; }
  sp.needsUpdate = true; G._skirt.geometry.computeVertexNormals(); G._skirt.geometry.computeBoundingSphere();
}

// ---------- build: houses (one merged mesh) ----------
let houseTile = null; const houseTop = [];
function buildHouseTiles() {   // tile -> house index, for keeping the camera out of houses
  houseTile = new Int16Array(NT * NT).fill(-1);
  S.houses.forEach((hs, hi) => {
    const tx0 = Math.round(hs[0] / TM), tz0 = Math.round(hs[1] / TM), tw = Math.round(hs[2] / TM), td = Math.round(hs[3] / TM);
    for (let j = tz0; j < tz0 + td; j++) for (let i = tx0; i < tx0 + tw; i++) if (i >= 0 && j >= 0 && i < NT && j < NT) houseTile[j * NT + i] = hi;
  });
}
function inHouse(x, y, z) { const t = tileAt(x, z); if (t < 0) return false; const h = houseTile[t]; return h >= 0 && y < houseTop[h] + 0.6; }
function buildHouses() {
  const P = [], C = [];
  const col = c => [c[0] / 255, c[1] / 255, c[2] / 255];
  const tri = (a, b, c, k) => { P.push(...a, ...b, ...c); for (let i = 0; i < 3; i++) C.push(...k); };
  const quad = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); };
  const WIN = col([47, 79, 111]), WIN2 = col([143, 193, 227]), DOOR = col([107, 62, 31]);
  const homeIdx = S.home_house;
  S.houses.forEach((hs, hi) => {
    const [x0, z0, w, d, wi, ri, ridgeX] = hs, x1 = x0 + w, z1 = z0 + d;
    const base = Math.min(heightAt(x0, z0), heightAt(x1, z0), heightAt(x0, z1), heightAt(x1, z1));   // sits on its lowest corner
    const bury = Math.max(heightAt(x0, z0), heightAt(x1, z0), heightAt(x0, z1), heightAt(x1, z1)) - base;
    const span = Math.min(w, d), flat = span > 14 || w * d > 320;
    const wallTop = base + WALL_H, yb = base - 0.3;
    const wall = col(WALLS[wi]), roofL = col(ROOFS[ri][0]), roofD = col(ROOFS[ri][1]);
    // walls
    quad([x0, yb, z0], [x1, yb, z0], [x1, wallTop, z0], [x0, wallTop, z0], wall);
    quad([x1, yb, z1], [x0, yb, z1], [x0, wallTop, z1], [x1, wallTop, z1], wall);
    quad([x0, yb, z1], [x0, yb, z0], [x0, wallTop, z0], [x0, wallTop, z1], wall);
    quad([x1, yb, z0], [x1, yb, z1], [x1, wallTop, z1], [x1, wallTop, z0], wall);
    // windows: little dark panes with a light glint, every ~3.5 m on each wall, above any buried part
    const wy0 = base + Math.max(1.3, bury + 0.6), wy1 = Math.min(wallTop - 0.6, wy0 + 1.2);
    if (wy1 - wy0 > 0.5) {
      const side = (ax, az, bx, bz, nx, nz) => {
        const L = Math.hypot(bx - ax, bz - az), m = Math.floor(L / 3.5); if (m < 1) return;
        for (let k = 0; k < m; k++) {
          const t0 = (k + 0.5) / m - 0.9 / L, t1 = (k + 0.5) / m + 0.9 / L, o = 0.04;
          const p = t => [ax + (bx - ax) * t + nx * o, az + (bz - az) * t + nz * o];
          const [ux, uz] = p(t0), [vx, vz] = p(t1);
          quad([ux, wy0, uz], [vx, wy0, vz], [vx, wy1, vz], [ux, wy1, uz], WIN);
          const gx = ux + (vx - ux) * 0.15, gz = uz + (vz - uz) * 0.15, hx = ux + (vx - ux) * 0.4, hz = uz + (vz - uz) * 0.4;
          quad([gx + nx * 0.01, wy1 - 0.45, gz + nz * 0.01], [hx + nx * 0.01, wy1 - 0.45, hz + nz * 0.01], [hx + nx * 0.01, wy1 - 0.15, hz + nz * 0.01], [gx + nx * 0.01, wy1 - 0.15, gz + nz * 0.01], WIN2);
        }
      };
      side(x0, z0, x1, z0, 0, -1); side(x1, z1, x0, z1, 0, 1); side(x0, z1, x0, z0, -1, 0); side(x1, z0, x1, z1, 1, 0);
    }
    // a door on the longer street-ish side (south or east face, lowest ground)
    { const dy = base + bury * 0, dx = (x0 + x1) / 2; quad([dx - 0.5, dy, z1 + 0.05], [dx + 0.5, dy, z1 + 0.05], [dx + 0.5, dy + 2.1, z1 + 0.05], [dx - 0.5, dy + 2.1, z1 + 0.05], DOOR); }
    if (flat) {
      const t = wallTop + 0.4;
      quad([x0, wallTop, z0], [x1, wallTop, z0], [x1, t, z0], [x0, t, z0], roofD); quad([x1, wallTop, z1], [x0, wallTop, z1], [x0, t, z1], [x1, t, z1], roofD);
      quad([x0, wallTop, z1], [x0, wallTop, z0], [x0, t, z0], [x0, t, z1], roofD); quad([x1, wallTop, z0], [x1, wallTop, z1], [x1, t, z1], [x1, t, z0], roofD);
      quad([x0, t - 0.1, z1], [x1, t - 0.1, z1], [x1, t - 0.1, z0], [x0, t - 0.1, z0], roofL);
    } else {
      const o = 0.35, rise = Math.min(3.6, span * 0.27), ye = wallTop - o * 0.54, yr = wallTop + rise;
      if (ridgeX) {
        const zm = (z0 + z1) / 2, X0 = x0 - o, X1 = x1 + o;
        quad([X0, ye, z0 - o], [X1, ye, z0 - o], [X1, yr, zm], [X0, yr, zm], roofL);
        quad([X1, ye, z1 + o], [X0, ye, z1 + o], [X0, yr, zm], [X1, yr, zm], roofD);
        tri([x0, wallTop, z0], [x0, wallTop, z1], [x0, yr, zm], wall); tri([x1, wallTop, z1], [x1, wallTop, z0], [x1, yr, zm], wall);
      } else {
        const xm = (x0 + x1) / 2, Z0 = z0 - o, Z1 = z1 + o;
        quad([x0 - o, ye, Z1], [x0 - o, ye, Z0], [xm, yr, Z0], [xm, yr, Z1], roofL);
        quad([x1 + o, ye, Z0], [x1 + o, ye, Z1], [xm, yr, Z1], [xm, yr, Z0], roofD);
        tri([x0, wallTop, z0], [x1, wallTop, z0], [xm, yr, z0], wall); tri([x1, wallTop, z1], [x0, wallTop, z1], [xm, yr, z1], wall);
      }
    }
    houseTop[hi] = flat ? wallTop + 0.4 : wallTop + Math.min(3.6, span * 0.27);
    if (hi === homeIdx) G.homeTop = {x: (x0 + x1) / 2, z: (z0 + z1) / 2, y: wallTop + (flat ? 0.4 : Math.min(3.6, span * 0.27))};
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.computeVertexNormals();
  if (houseMesh) { houseMesh.geometry.dispose(); houseMesh.geometry = g; }
  else { houseMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({vertexColors: true, flatShading: true, side: THREE.DoubleSide})); scene.add(houseMesh); }
  if (homeMarker && G.homeTop) homeMarker.position.set(G.homeTop.x, G.homeTop.y + 3.2, G.homeTop.z);
}

// ---------- build: trees (instanced) ----------
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
function buildTrees() {
  const n = S.trees.length;
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  trunkMesh = new THREE.InstancedMesh(box, new THREE.MeshLambertMaterial({color: 0x6b4423}), n);
  const crownMat = new THREE.MeshLambertMaterial({color: 0xffffff, flatShading: true});
  crownA = new THREE.InstancedMesh(box, crownMat, n); crownB = new THREE.InstancedMesh(box, crownMat, n);
  const c = new THREE.Color();
  S.trees.forEach((t, k) => {
    const L = LEAVES[t[3] % 3]; c.setRGB(L[0][0] / 255, L[0][1] / 255, L[0][2] / 255, THREE.SRGBColorSpace); crownA.setColorAt(k, c);
    c.setRGB(L[1][0] / 255, L[1][1] / 255, L[1][2] / 255, THREE.SRGBColorSpace); crownB.setColorAt(k, c);
  });
  for (const m of [trunkMesh, crownA, crownB]) { m.instanceMatrix.setUsage(THREE.StaticDrawUsage); scene.add(m); }
  placeTrees();
}
const treeInfo = [], treeCells = new Map(), hiddenTrees = new Set();
function cellKey(x, z) { return Math.floor(x / 20) + ',' + Math.floor(z / 20); }
function placeTrees() {
  const up = new THREE.Vector3(0, 1, 0);
  hiddenTrees.clear();
  S.trees.forEach((t, k) => {
    const [x, z, dt, leaf] = t, dia = dt * TM * 0.92, y = heightAt(x, z) - 0.2;
    const th = 1.3 + dia * 0.28, rot = ((k * 37) % 90) * Math.PI / 180;
    tmpQ.setFromAxisAngle(up, rot);
    tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(0.32 + dia * 0.05, th + 0.5, 0.32 + dia * 0.05)); trunkMesh.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(x, y + th, z), tmpQ, tmpS.set(dia, dia * 0.62, dia)); crownA.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(x, y + th + dia * 0.62, z), tmpQ, tmpS.set(dia * 0.62, dia * 0.42, dia * 0.62)); crownB.setMatrixAt(k, tmpM);
    treeInfo[k] = {x, z, r: dia * 0.62, y0: y + th, y1: y + th + dia * 1.04, rot, th, dia, y};
    if (!treeCells.size || !G._cellsDone) { const ck = cellKey(x, z); if (!treeCells.has(ck)) treeCells.set(ck, []); treeCells.get(ck).push(k); }
  });
  G._cellsDone = true;
  for (const m of [trunkMesh, crownA, crownB]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
}

// ---------- the walker (camera-facing billboard from the 2D walk sheet) and the car ----------
let walker, walkTex, shadow, carGroup;
function buildWalker(img) {
  walkTex = img; walkTex.colorSpace = THREE.SRGBColorSpace; walkTex.magFilter = THREE.NearestFilter; walkTex.minFilter = THREE.NearestFilter; walkTex.generateMipmaps = false;
  walkTex.repeat.set(1 / 4, 1 / 5);
  walker = new THREE.Sprite(new THREE.SpriteMaterial({map: walkTex, alphaTest: 0.5, fog: true}));
  const hgt = 2.3; walker.scale.set(hgt * 32 / 58, hgt, 1); walker.center.set(0.5, 3 / 58);
  scene.add(walker);
  shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false}));
  scene.add(shadow);
}
function setFrame(row, frame) { walkTex.offset.set(frame / 4, 1 - (row + 1) / 5); }
function buildCar() {
  carGroup = new THREE.Group(); const body = new THREE.Group(); carGroup.add(body);
  const add = (w, h, d, x, y, z, color) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({color, flatShading: true})); m.position.set(x, y, z); body.add(m); return m; };
  // x = forward. Red hatchback like the 2D car.
  add(4.4, 0.8, 1.8, 0, 0.75, 0, 0xc4342e);              // body
  add(2.3, 0.7, 1.6, -0.35, 1.5, 0, 0x963022);            // cabin
  add(0.05, 0.55, 1.45, 0.82, 1.5, 0, 0x8fc8eb);          // windscreen
  add(0.05, 0.5, 1.4, -1.51, 1.5, 0, 0x466e96);           // rear window
  add(2.0, 0.45, 0.05, -0.35, 1.52, 0.81, 0x466e96); add(2.0, 0.45, 0.05, -0.35, 1.52, -0.81, 0x466e96);
  add(0.06, 0.2, 0.4, 2.21, 0.85, 0.6, 0xfff3b0); add(0.06, 0.2, 0.4, 2.21, 0.85, -0.6, 0xfff3b0);   // headlights
  add(0.06, 0.2, 0.4, -2.21, 0.85, 0.6, 0xe0262a); add(0.06, 0.2, 0.4, -2.21, 0.85, -0.6, 0xe0262a); // tail lights
  for (const sx of [1.35, -1.35]) for (const sz of [0.85, -0.85]) add(0.75, 0.75, 0.3, sx, 0.38, sz, 0x1b1b1f);
  carGroup.visible = false; scene.add(carGroup); G.carGroup = carGroup;
}

// ---------- labels and home marker ----------
let labelGroup = null;
function makeLabel(text, bg, fg, hM) {
  const c = document.createElement('canvas'), x = c.getContext('2d'), fs = 28; x.font = `700 ${fs}px Trebuchet MS, sans-serif`;
  const w = Math.ceil(x.measureText(text).width) + 20; c.width = w; c.height = fs + 14;
  x.font = `700 ${fs}px Trebuchet MS, sans-serif`; x.fillStyle = bg; x.fillRect(0, 0, w, c.height); x.strokeStyle = '#e8ecf6'; x.lineWidth = 3; x.strokeRect(1.5, 1.5, w - 3, c.height - 3);
  x.fillStyle = fg; x.textBaseline = 'middle'; x.fillText(text, 10, c.height / 2 + 1);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map: t, depthTest: true, fog: false})); s.scale.set(hM * w / c.height, hM, 1); s.center.set(0.5, 0);
  return s;
}
function placeLabels() {
  if (!labelGroup) return;
  labelGroup.children.forEach((s, k) => { const L = S.labels[k]; s.position.set(L.x, heightAt(L.x, L.z) + 7.5, L.z); });
}
function toggleLabels(on) {
  G.labels = on; $('bLines').classList.toggle('on', on);
  if (on && !labelGroup) { labelGroup = new THREE.Group(); for (const L of S.labels) labelGroup.add(makeLabel(L.addr, '#1e2a44', '#ffffff', 1.3)); scene.add(labelGroup); placeLabels(); }
  if (labelGroup) labelGroup.visible = on;
}

// ---------- camera ----------
const YAW0 = Math.PI - 0.35, cam = {yaw: YAW0, pitch: 0.55, dist: CAM_DIST[2], target: new THREE.Vector3(), userT: 0};
function updateCamera(dt) {
  const p = G.player, want = CAM_DIST[G.camIdx];
  cam.dist += (want - cam.dist) * Math.min(1, dt * 6);
  cam.target.set(p.x, p.y + (G.driving ? 1.2 : 1.3), p.z);
  const cp = Math.cos(cam.pitch);
  // pull the camera in front of any house between it and Randall
  let dist = cam.dist;
  if (cam.dist < 45) for (let r = 1.5; r < cam.dist; r += 0.5) {
    const qx = p.x - Math.cos(cam.yaw) * cp * r, qz = p.z - Math.sin(cam.yaw) * cp * r, qy = cam.target.y + Math.sin(cam.pitch) * r;
    if (inHouse(qx, qy, qz)) { dist = Math.max(1.5, r - 0.6); break; }
  }
  cam.used = dist;
  let cx = p.x - Math.cos(cam.yaw) * cp * dist, cz = p.z - Math.sin(cam.yaw) * cp * dist, cy = cam.target.y + Math.sin(cam.pitch) * dist;
  const ground = heightAt(Math.max(0, Math.min(SIZE, cx)), Math.max(0, Math.min(SIZE, cz))) + 1.2; if (cy < ground) cy = ground;
  camera.position.set(cx, cy, cz); camera.lookAt(cam.target);
  const far = Math.max(1400, cam.dist * 4); scene.fog.near = far * 0.35; scene.fog.far = far; camera.far = far + 400; camera.updateProjectionMatrix();
}
// trees between the camera and Randall are cut away (their crowns are hidden) so he never vanishes behind a canopy
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function cutawayTrees() {
  const a = camera.position, b = cam.target, want = new Set();
  const minx = Math.min(a.x, b.x) - 8, maxx = Math.max(a.x, b.x) + 8, minz = Math.min(a.z, b.z) - 8, maxz = Math.max(a.z, b.z) + 8;
  if ((maxx - minx) * (maxz - minz) < 160 * 160) {
    for (let cx = Math.floor(minx / 20); cx <= Math.floor(maxx / 20); cx++) for (let cz = Math.floor(minz / 20); cz <= Math.floor(maxz / 20); cz++) {
      const list = treeCells.get(cx + ',' + cz); if (!list) continue;
      for (const k of list) {
        const t = treeInfo[k], dx = b.x - a.x, dz = b.z - a.z, l = dx * dx + dz * dz;
        let u = l ? ((t.x - a.x) * dx + (t.z - a.z) * dz) / l : 0; u = Math.max(0, Math.min(1, u));
        const d = Math.hypot(a.x + u * dx - t.x, a.z + u * dz - t.z), y = a.y + u * (b.y - a.y);
        if (d < t.r + 0.6 && y > t.y0 - 1.5 && y < t.y1 + 1 && u < 0.97) want.add(k);
      }
    }
  }
  let changed = false;
  for (const k of hiddenTrees) if (!want.has(k)) {
    const t = treeInfo[k]; tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot);
    tmpM.compose(tmpP.set(t.x, t.y + t.th, t.z), tmpQ, tmpS.set(t.dia, t.dia * 0.62, t.dia)); crownA.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(t.x, t.y + t.th + t.dia * 0.62, t.z), tmpQ, tmpS.set(t.dia * 0.62, t.dia * 0.42, t.dia * 0.62)); crownB.setMatrixAt(k, tmpM);
    hiddenTrees.delete(k); changed = true;
  }
  for (const k of want) if (!hiddenTrees.has(k)) { crownA.setMatrixAt(k, ZERO); crownB.setMatrixAt(k, ZERO); hiddenTrees.add(k); changed = true; }
  if (changed) { crownA.instanceMatrix.needsUpdate = true; crownB.instanceMatrix.needsUpdate = true; }
  G.hiddenTrees = hiddenTrees.size;
}
function zoom(d) { G.camIdx = Math.max(0, Math.min(CAM_DIST.length - 1, G.camIdx + d)); updateZoomButtons(); }
function updateZoomButtons() {
  $('bOut').disabled = G.camIdx === CAM_DIST.length - 1; $('bIn').disabled = G.camIdx === 0;
  $('bOut').setAttribute('aria-disabled', String($('bOut').disabled)); $('bIn').setAttribute('aria-disabled', String($('bIn').disabled));
}
function resetView() { cam.pitch = 0.55; cam.yaw = G.driving ? G.car.h : YAW0; G.camIdx = G.driving ? 3 : 2; updateZoomButtons(); }
G.cam = cam; G.zoom = zoom;

// ---------- input ----------
const KEYMAP = {ArrowUp: 'u', KeyW: 'u', ArrowDown: 'd', KeyS: 'd', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r'};
addEventListener('keydown', e => {
  if (KEYMAP[e.code]) { G.keys[KEYMAP[e.code]] = true; e.preventDefault(); }
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyE') look();
  if (e.code === 'Equal') zoom(-1); if (e.code === 'Minus') zoom(1);
  if (e.code === 'KeyC') carAction(); if (e.code === 'KeyX') setExag(G.exag === 1 ? 2 : 1); if (e.code === 'KeyL') toggleLabels(!G.labels);
  if (e.code === 'KeyQ') cam.yaw -= 0.15; if (e.code === 'KeyR') cam.yaw += 0.15;
});
addEventListener('keyup', e => { if (KEYMAP[e.code]) G.keys[KEYMAP[e.code]] = false; });
const pad = $('pad'); let padId = null;
const arms = {u: $('dU'), d: $('dD'), l: $('dL'), r: $('dR')};
function padMove(cx, cy) {
  const r = pad.getBoundingClientRect(), R = r.width / 2;
  const dx = cx - (r.left + R), dy = cy - (r.top + R), d = Math.hypot(dx, dy);
  if (d < R * 0.15) { G.pad.x = G.pad.y = 0; }
  else { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); G.pad.x = Math.round(Math.cos(a) * 1000) / 1000; G.pad.y = Math.round(Math.sin(a) * 1000) / 1000; }
  arms.u.classList.toggle('on', G.pad.y < -0.3); arms.d.classList.toggle('on', G.pad.y > 0.3);
  arms.l.classList.toggle('on', G.pad.x < -0.3); arms.r.classList.toggle('on', G.pad.x > 0.3);
}
function padEnd() { padId = null; G.pad.x = G.pad.y = 0; for (const k in arms) arms[k].classList.remove('on'); }
pad.addEventListener('touchstart', e => { e.preventDefault(); const t = e.changedTouches[0]; padId = t.identifier; padMove(t.clientX, t.clientY); }, {passive: false});
pad.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === padId) padMove(t.clientX, t.clientY); }, {passive: false});
pad.addEventListener('touchend', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === padId) padEnd(); }, {passive: false});
pad.addEventListener('touchcancel', padEnd);
let padMouse = false;
pad.addEventListener('mousedown', e => { padMouse = true; padMove(e.clientX, e.clientY); });
addEventListener('mousemove', e => { if (padMouse) padMove(e.clientX, e.clientY); });
addEventListener('mouseup', () => { if (padMouse) { padMouse = false; padEnd(); } });
// one-finger drag on the empty screen orbits the camera
let orbitId = null, ox = 0, oy = 0;
function orbitStart(id, x, y) { orbitId = id; ox = x; oy = y; }
function orbitMove(x, y) {
  const k = 4.2 / Math.max(innerWidth, innerHeight);
  cam.yaw += (x - ox) * k; cam.pitch = Math.max(0.08, Math.min(1.45, cam.pitch + (y - oy) * k)); ox = x; oy = y; cam.userT = performance.now();
}
canvas.addEventListener('touchstart', e => { e.preventDefault(); if (orbitId === null) { const t = e.changedTouches[0]; orbitStart(t.identifier, t.clientX, t.clientY); } }, {passive: false});
canvas.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === orbitId) orbitMove(t.clientX, t.clientY); }, {passive: false});
const orbitEnd = e => { for (const t of e.changedTouches) if (t.identifier === orbitId) orbitId = null; };
canvas.addEventListener('touchend', orbitEnd); canvas.addEventListener('touchcancel', orbitEnd);
canvas.addEventListener('mousedown', e => orbitStart('m', e.clientX, e.clientY));
addEventListener('mousemove', e => { if (orbitId === 'm') orbitMove(e.clientX, e.clientY); });
addEventListener('mouseup', () => { if (orbitId === 'm') orbitId = null; });
function tapButton(el, fn) { el.addEventListener('touchstart', e => { e.preventDefault(); fn(); }, {passive: false}); el.addEventListener('click', fn); }
tapButton($('bIn'), () => zoom(-1));
tapButton($('bOut'), () => zoom(1));
tapButton($('bView'), () => resetView());
tapButton($('bLines'), () => toggleLabels(!G.labels));
tapButton($('bLook'), () => look());
tapButton($('bExag'), () => setExag(G.exag === 1 ? 2 : 1));
$('b2d').addEventListener('touchstart', e => { e.preventDefault(); location.href = $('b2d').href; }, {passive: false});
(function () {
  const b = $('bCar');
  b.addEventListener('touchstart', e => { e.preventDefault(); b.classList.add('press'); carAction(); }, {passive: false});
  b.addEventListener('touchend', () => b.classList.remove('press')); b.addEventListener('touchcancel', () => b.classList.remove('press'));
  b.addEventListener('click', carAction);
})();

// ---------- toggles ----------
function setExag(k) {
  G.exag = k; const b = $('bExag'); b.textContent = k === 1 ? 'Height x1' : 'Height x2'; b.classList.toggle('on', k === 2); b.setAttribute('aria-pressed', String(k === 2));
  b.setAttribute('aria-label', k === 1 ? 'True height. Tap to exaggerate height times 2' : 'Height exaggerated times 2. Tap for true height');
  shapeTerrain(); buildHouses(); placeTrees(); placeLabels(); G.player.y = heightAt(G.player.x, G.player.z);
  toast(k === 2 ? 'Height exaggerated x2 (not true scale)' : 'True height (x1)');
}
G.setExag = setExag; G.toggleLabels = toggleLabels;

// ---------- car ----------
function nearestCarSpot(x, z, r) {
  let best = null, bd = 1e9;
  for (let dz = -r; dz <= r; dz += 0.75) for (let dx = -r; dx <= r; dx += 0.75) {
    const px = x + dx, pz = z + dz, d = Math.hypot(dx, dz); if (d > r || d >= bd || !isRoad(px, pz)) continue;
    for (const h of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) if (carFits(px, pz, h)) { best = [px, pz, h]; bd = d; break; }
  }
  return best;
}
function freeSpotNear(x, z) {
  for (let r = 1.6; r < 12; r += 0.5) for (let a = 0; a < 16; a++) { const px = x + Math.cos(a * Math.PI / 8) * r, pz = z + Math.sin(a * Math.PI / 8) * r; if (walkFree(px, pz) && !isRoad(px, pz)) return [px, pz]; }
  for (let r = 1.6; r < 12; r += 0.5) for (let a = 0; a < 16; a++) { const px = x + Math.cos(a * Math.PI / 8) * r, pz = z + Math.sin(a * Math.PI / 8) * r; if (walkFree(px, pz)) return [px, pz]; }
  return null;
}
function carAction() {
  const p = G.player;
  if (G.driving) {
    G.driving = false; const s = freeSpotNear(p.x, p.z); if (s) { p.x = s[0]; p.z = s[1]; }
    toast('Parked. Tap CAR to drive again.');
  } else {
    if (!(G.car && Math.hypot(G.car.x - p.x, G.car.z - p.z) < 6)) {
      const c = nearestCarSpot(p.x, p.z, 18); if (!c) { toast('Walk to a road to get in the car.'); return; }
      G.car = {x: c[0], z: c[1], h: c[2], v: 0};
    }
    p.x = G.car.x; p.z = G.car.z; G.driving = true; cam.yaw = G.car.h; if (G.camIdx < 3) G.camIdx = 3; updateZoomButtons();
  }
  $('bCar').textContent = G.driving ? 'EXIT' : 'CAR'; $('bCar').classList.toggle('on', G.driving);
}
G.carAction = carAction;
G.carOnRoad = () => !G.car || carFits(G.car.x, G.car.z, G.car.h);

// ---------- update ----------
function inputDir() {
  let ix = G.pad.x, iy = G.pad.y;
  if (G.keys.l) ix -= 1; if (G.keys.r) ix += 1; if (G.keys.u) iy -= 1; if (G.keys.d) iy += 1;
  const m = Math.hypot(ix, iy); if (m < 0.01) return null;
  ix /= m; iy /= m;
  const fx = Math.cos(cam.yaw), fz = Math.sin(cam.yaw);   // camera forward on the ground
  return {x: fx * -iy + -fz * ix, z: fz * -iy + fx * ix, sx: ix, sy: iy};
}
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
function update(dt) {
  const p = G.player, d = inputDir();
  if (G.driving) {
    const c = G.car;
    if (d) {
      const want = Math.atan2(d.z, d.x), df = angDiff(c.h, want), turn = Math.sign(df) * Math.min(Math.abs(df), 2.4 * dt);
      if (turn) {
        if (carFits(c.x, c.z, c.h + turn)) c.h += turn;
        else for (const [nx, nz] of [[0.25, 0], [-0.25, 0], [0, 0.25], [0, -0.25], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]) if (carFits(c.x + nx, c.z + nz, c.h + turn)) { c.x += nx; c.z += nz; c.h += turn; break; }
      }
      const fwd = Math.cos(angDiff(c.h, want)); c.v += ((fwd > 0.2 ? CAR_SPEED * fwd : 0) - c.v) * Math.min(1, dt * 2.5);
    } else c.v += (0 - c.v) * Math.min(1, dt * 4);
    if (Math.abs(c.v) > 0.01) {
      const sx = Math.cos(c.h) * c.v * dt, sz = Math.sin(c.h) * c.v * dt;
      if (carFits(c.x + sx, c.z + sz, c.h)) { c.x += sx; c.z += sz; }
      else if (Math.abs(sx) > 1e-4 && carFits(c.x + sx, c.z, c.h)) { c.x += sx; c.v *= 0.9; }
      else if (Math.abs(sz) > 1e-4 && carFits(c.x, c.z + sz, c.h)) { c.z += sz; c.v *= 0.9; }
      else c.v = 0;
    }
    if (d && performance.now() - cam.userT > 1500 && Math.abs(c.v) > 1) cam.yaw += angDiff(cam.yaw, c.h) * Math.min(1, dt * 1.2);   // follow cam swings in behind the car
    p.x = c.x; p.z = c.z; p.moving = Math.abs(c.v) > 0.3;
  } else if (d) {
    const sx = d.x * WALK * dt, sz = d.z * WALK * dt;
    if (walkFree(p.x + sx, p.z + sz)) { p.x += sx; p.z += sz; }
    else if (walkFree(p.x + sx, p.z)) p.x += sx;
    else if (walkFree(p.x, p.z + sz)) p.z += sz;
    p.moving = true; p.t += dt;
    p.dir = Math.abs(d.sx) > Math.abs(d.sy) ? (d.sx > 0 ? 'right' : 'left') : (d.sy > 0 ? 'down' : 'up');   // screen-relative, so the sprite faces the way it walks on screen
  } else { p.moving = false; p.t += dt; }
  p.y = heightAt(p.x, p.z);
}
function renderActors() {
  const p = G.player;
  walker.visible = shadow.visible = !G.driving;
  carGroup.visible = !!G.car;
  if (!G.driving) {
    const rows = {down: 1, up: 2, left: 3, right: 4};
    if (p.moving) setFrame(rows[p.dir], Math.floor(p.t * 8) % 4);
    else if (p.dir === 'down') setFrame(0, Math.floor(p.t * 1.5) % 2); else setFrame(rows[p.dir], 0);
    walker.position.set(p.x, p.y, p.z); shadow.position.set(p.x, p.y + 0.06, p.z);
  }
  if (G.car) {
    const c = G.car, fx = Math.cos(c.h), fz = Math.sin(c.h);
    const hf = heightAt(c.x + fx * 1.4, c.z + fz * 1.4), hb = heightAt(c.x - fx * 1.4, c.z - fz * 1.4);
    const hl = heightAt(c.x + fz * 0.8, c.z - fx * 0.8), hr = heightAt(c.x - fz * 0.8, c.z + fx * 0.8);
    carGroup.position.set(c.x, (hf + hb + hl + hr) / 4, c.z);
    carGroup.rotation.set(0, 0, 0); carGroup.rotation.order = 'YZX';
    carGroup.rotation.y = -c.h; carGroup.rotation.z = Math.atan2(hf - hb, 2.8); carGroup.rotation.x = Math.atan2(hl - hr, 1.6);
    c.y = carGroup.position.y;
  }
  if (homeMarker) homeMarker.rotation.y += 0.02;
}

// ---------- HUD ----------
function nearestRoad(x, z) {
  let best = null, bd = 1e9;
  for (const r of S.roads) for (const line of r.line) for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
    let t = l ? ((x - a[0]) * dx + (z - a[1]) * dz) / l : 0; t = Math.max(0, Math.min(1, t));
    const dd = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz); if (dd < bd) { bd = dd; best = r.name; }
  }
  return {name: pretty(best || ''), m: bd};
}
function pretty(s) { return s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/\b(Ne|Nw|Se|Sw)\b/g, m => m.toUpperCase()); }
let toastT = 0;
function toast(msg, ms = 2600) { const d = $('dialog'); d.textContent = msg; d.classList.remove('hidden'); toastT = performance.now() + ms; }
function look() {
  const p = G.player, r = nearestRoad(p.x, p.z), e = elevM(p.x, p.z);
  let lot = null, ld = 1e9; for (const L of S.labels) { const dd = Math.hypot(L.x - p.x, L.z - p.z); if (dd < ld) { ld = dd; lot = L; } }
  const home = Math.hypot(S.home[0] - p.x, S.home[1] - p.z) < 14;
  toast((home ? 'Home: 879 Phillips Rd NE. ' : lot && ld < 22 ? 'By ' + lot.addr + '. ' : '') + (r.name ? 'Near ' + r.name + '. ' : '') + 'Ground ' + Math.round(ft(e)).toLocaleString() + ' ft above sea level.', 3600);
}
let hudT = 0;
function updateHud() {
  if (performance.now() > toastT) $('dialog').classList.add('hidden');
  if (performance.now() - hudT < 200) return; hudT = performance.now();
  const p = G.player, e = elevM(p.x, p.z); p.elevFt = ft(e);
  $('elev').textContent = 'Elevation ' + Math.round(ft(e)).toLocaleString() + ' ft' + (G.exag === 2 ? ' (height x2)' : '');
  const r = nearestRoad(p.x, p.z); $('where').textContent = r.name && r.m < 40 ? r.name : '';
}

// ---------- layout ----------
function layout() {
  const W = innerWidth, H = innerHeight, s = Math.min(W, H);
  const padS = Math.round(Math.max(112, Math.min(170, s * 0.3))), btn = Math.round(Math.max(46, Math.min(58, s * 0.11))), big = Math.round(Math.max(64, Math.min(96, s * 0.17)));
  const R = document.documentElement.style; R.setProperty('--pad', padS + 'px'); R.setProperty('--btn', btn + 'px'); R.setProperty('--big', big + 'px');
  renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
  const b = $('bCar'), padR = 16 + padS, lookL = W - (16 + btn * 2 + 8 + 22) - big, half = 62;
  if ((W / 2 - half) > padR + 14 && (W / 2 + half) < lookL - 14) {
    b.style.left = '50%'; b.style.right = 'auto'; b.style.width = ''; b.style.minWidth = ''; b.style.transform = ''; b.style.bottom = 'calc(env(safe-area-inset-bottom) + 34px)'; b.classList.remove('docked');
  } else {
    const cw = btn * 2 + 8; b.style.left = 'auto'; b.style.right = 'calc(env(safe-area-inset-right) + 16px)'; b.style.width = cw + 'px'; b.style.minWidth = '0'; b.style.transform = 'none';
    b.style.bottom = 'calc(env(safe-area-inset-bottom) + ' + (16 + cw + 12) + 'px)'; b.classList.add('docked');
  }
}
addEventListener('resize', layout);
addEventListener('orientationchange', () => setTimeout(layout, 200));

// ---------- quality guard: if frames are slow at retina resolution, drop to 1x pixels (keeps older iPads smooth) ----------
let slowN = 0, seenN = 0;
function adaptQuality(ms) {
  if (G.pixelRatio <= 1 || seenN > 400) return;
  seenN++; if (seenN < 30) return;   // ignore start-up frames
  slowN = ms > 24 ? slowN + 1 : Math.max(0, slowN - 1);
  if (slowN > 45) { G.pixelRatio = 1; renderer.setPixelRatio(1); layout(); G.droppedTo1x = true; }
}
// ---------- loop ----------
let last = performance.now();
function loop(t) {
  const raw = (t - last) / 1000, dt = Math.min(0.1, raw); last = t;
  try {
    const c0 = performance.now();
    update(dt); renderActors(); updateCamera(dt); cutawayTrees(); updateHud(); renderer.render(scene, camera);
    G.cpu.push(performance.now() - c0); if (G.cpu.length > 600) G.cpu.shift();
    G.frames.push(raw * 1000); if (G.frames.length > 600) G.frames.shift();
    adaptQuality(raw * 1000);
    G.tris = renderer.info.render.triangles; G.calls = renderer.info.render.calls;
  } catch (e) { G.errors.push(String(e && e.stack || e)); throw e; }
  requestAnimationFrame(loop);
}

// ---------- start ----------
Promise.all([getJSON('data/scene.json'), loadTex('data/ground.png'), loadTex('../img/randall_sheet.png')]).then(([sc, ground, sheet]) => {
  S = G.scene = sc; SIZE = sc.meta.size_m; TM = sc.meta.tile_m; NT = sc.meta.tiles; TN = sc.terrain.n; TSTEP = sc.terrain.step;
  H0 = new Float32Array(sc.terrain.cm.length); for (let k = 0; k < H0.length; k++) H0[k] = sc.terrain.cm[k] / 100;
  grid = sc.grid; solid = sc.solid;
  buildTerrain(ground); shapeTerrain(); buildHouseTiles(); buildTrees(); buildWalker(sheet); buildCar();
  homeMarker = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), new THREE.MeshLambertMaterial({color: 0xf2b544, emissive: 0x7a4a00, flatShading: true}));
  scene.add(homeMarker); buildHouses();
  const p = G.player; p.x = sc.start[0]; p.z = sc.start[1]; p.y = heightAt(p.x, p.z);
  const st = new URLSearchParams(location.search);   // test and share hooks: ?x=..&z=..
  if (st.get('x')) { p.x = +st.get('x'); p.z = +st.get('z'); p.y = heightAt(p.x, p.z); }
  layout(); updateZoomButtons(); updateCamera(1);
  $('loadMsg').classList.add('hidden');
  G.ready = true; toast('Area 1 in 3D. Real ground height from USGS lidar. Drag to look around.', 4000);
  requestAnimationFrame(loop);
}).catch(e => { G.errors.push(String(e)); $('loadMsg').textContent = 'Could not load the 3D view: ' + e.message; });
