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
const CAM_DIST = [4, 6, 8.6, 15, 28, 60, 120, 300];   // 8.6 m at 37 degrees pitch puts a 1.83 m Randall at about 16 percent of the screen height
const WALK = 4.2, CAR_SPEED = 15, CAR_HL = 2.3, CAR_HW = 1.17, FOOT = 0.3;

let S, SIZE, TM, NT, TN, TSTEP, H0 = [], grid, solid;
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const loadTex = u => new Promise((ok, no) => new THREE.TextureLoader().load(u, ok, undefined, () => no(new Error('texture ' + u))));

// ---------- renderer, sky, haze, one sun with a small shadow map that follows the player ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
G.pixelRatio = Math.min(window.devicePixelRatio || 1, 2); renderer.setPixelRatio(G.pixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const HAZE = new THREE.Color('#d3e6f2');
scene.fog = new THREE.Fog(HAZE, 60, 700);
const camera = new THREE.PerspectiveCamera(55, 1, 0.4, 3000);
const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 24, 14), new THREE.ShaderMaterial({side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: {top: {value: new THREE.Color('#1c5aae')}, hor: {value: HAZE}},
  vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 hor; varying vec3 vP; void main(){ float h = normalize(vP).y; float t = smoothstep(0.0, 0.5, h); gl_FragColor = vec4(mix(hor, top, t), 1.0);\n#include <colorspace_fragment>\n}'}));
sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);
scene.add(new THREE.HemisphereLight(0xe4f0ff, 0x7d8c58, 1.55));
const SUN_DIR = new THREE.Vector3(-0.55, 0.85, 0.75).normalize();   // sun from the south-west, about 50 degrees up
const sun = new THREE.DirectionalLight(0xfff1d8, 2.9); sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.06;
scene.add(sun, sun.target);
G.renderer = renderer; G.renderOnce = () => renderer.render(scene, camera);
// a few objects fade to 30 percent (dithered, so no sorting problems) when they sit between the camera and Randall
function fadePatch(mat) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;\nfloat bay2(vec2 a){ a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }\nfloat bay4(vec2 a){ return bay2(0.5 * a) * 0.25 + bay2(a); }')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vFade > 0.5 && bay4(floor(gl_FragCoord.xy * 0.5)) > 0.31) discard;');
  };
  mat.customProgramCacheKey = () => 'fade30';
}
const SHADOW_EXT = [30, 40, 50, 65, 100, 150, 240, 330];
let shadowC = new THREE.Vector3(1e9, 0, 0), shadowExt = 0, shadowDirty = true;
function updateShadow() {
  const ext = SHADOW_EXT[G.camIdx], c = cam.target;
  if (!shadowDirty && shadowExt === ext && Math.hypot(c.x - shadowC.x, c.z - shadowC.z) < ext * 0.2) return;
  shadowDirty = false; shadowExt = ext; shadowC.copy(c);
  const L = ext * 1.5 + 120, sc = sun.shadow.camera;
  sun.target.position.set(c.x, c.y, c.z); sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, L);
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = L + ext * 1.5 + 80; sc.updateProjectionMatrix();
  sun.target.updateMatrixWorld(); sun.updateMatrixWorld(); renderer.shadowMap.needsUpdate = true; G.shadowUpdates = (G.shadowUpdates || 0) + 1;
}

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

// ---------- build: terrain and a clean soil cross-section round the edge ----------
let terrainMesh, houseMesh, trunkMesh, crownA, crownB, homeMarker, skirt, skirtSides;
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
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
  terrainMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({map: tex})); terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);
  // cross-section: a grass lip on top, soil below, fading into the haze at the bottom
  const R = 5, sides = [[], [], [], []];
  for (let i = 0; i < n; i++) sides[0].push([i, 0]); for (let j = 0; j < n; j++) sides[1].push([n - 1, j]);
  for (let i = n - 1; i >= 0; i--) sides[2].push([i, n - 1]); for (let j = n - 1; j >= 0; j--) sides[3].push([0, j]);
  const nrm = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
  const rowCol = [lin('#4f9a35'), lin('#4f9a35'), lin('#a07a52'), lin('#85633f'), lin('#d3e6f2')];
  const N = 4 * n * R, sp = new Float32Array(N * 3), sc = new Float32Array(N * 3), sn = new Float32Array(N * 3), si = [];
  sides.forEach((pts, s) => {
    const base = s * n * R;
    pts.forEach((pt, k) => { for (let r = 0; r < R; r++) { const v = base + k * R + r; sc.set(rowCol[r], v * 3); sn.set(nrm[s], v * 3); } });
    for (let k = 0; k < n - 1; k++) for (let r = 0; r < R - 1; r++) { const a = base + k * R + r, b = a + R, c = b + 1, d = a + 1; si.push(a, b, c, a, c, d); }
  });
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('color', new THREE.BufferAttribute(sc, 3)); sg.setAttribute('normal', new THREE.BufferAttribute(sn, 3)); sg.setIndex(si);
  skirt = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide, emissive: 0x2a2418})); skirt.receiveShadow = true; skirtSides = sides;
  scene.add(skirt);
}
function shapeTerrain() {
  const p = terrainMesh.geometry.attributes.position;
  for (let k = 0; k < TN * TN; k++) p.array[k * 3 + 1] = H0[k] * G.exag;
  p.needsUpdate = true; terrainMesh.geometry.computeVertexNormals(); terrainMesh.geometry.computeBoundingSphere();
  const sp = skirt.geometry.attributes.position, R = 5, drops = [0, 0.5, 0.5, 4.5];
  skirtSides.forEach((pts, s) => {
    pts.forEach(([i, j], k) => {
      const x = i * TSTEP, z = j * TSTEP, y = hv(i, j), o = (s * TN + k) * R;
      for (let r = 0; r < R; r++) sp.array.set([x, r < 4 ? y - drops[r] : -14, z], (o + r) * 3);
    });
  });
  sp.needsUpdate = true; skirt.geometry.computeBoundingSphere(); shadowDirty = true;
}

// ---------- build: houses (one merged mesh, real-world sizes) ----------
const FT = 0.3048, STORY = 2.75, WIN_W = 3 * FT, WIN_H = 4.5 * FT, DOOR_W = 3 * FT, DOOR_H = 7 * FT, SILL = 0.9, PERSON = 1.83;
const SIDING = ['#E9E4D8', '#A7A9A6', '#C8B79A', '#9DAA8F', '#9FB3C2', '#8E4A3C'];
const ROOFC = ['#5F6872', '#6B5446', '#6B5446', '#4A4D52', '#5F6872'];   // traced 2D roof class (grey, brown, red, dark, light) -> nearest of the three approved roofs
const DOORC = ['#2f4a63', '#7a1f1f', '#2e5a3a', '#4b3426', '#1f1f24'];
const SIDING_L = SIDING.map(lin), ROOF_L = ROOFC.map(lin), DOOR_L = DOORC.map(lin), WHITE = lin('#F7F7F3'), GLASS = lin('#3E5466'), CONC = lin('#B5B2AA');
const FACE_K = {n: 0.88, e: 0.94, s: 1.0, w: 0.97};   // slight baked tint so north and east faces differ from each other (one sun lights only two faces)
const hashId = id => { let h = (id * 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return h >>> 0; };
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
let houseTile = null; const houseTop = [], houseRange = [], houseDoor = []; let fadeH = null; const houseFaded = new Set();
const OFF0 = [[0, 0]], OFFM = [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]];
function buildHouseTiles() {   // tile -> house index (camera collision), and which face of each house looks at the nearest street
  houseTile = new Int16Array(NT * NT).fill(-1);
  S.houses.forEach((hs, hi) => {
    const tx0 = Math.round(hs[0] / TM), tz0 = Math.round(hs[1] / TM), tw = Math.round(hs[2] / TM), td = Math.round(hs[3] / TM);
    for (let j = tz0; j < tz0 + td; j++) for (let i = tx0; i < tx0 + tw; i++) if (i >= 0 && j >= 0 && i < NT && j < NT) houseTile[j * NT + i] = hi;
    const cx = hs[0] + hs[2] / 2, cz = hs[1] + hs[3] / 2; let bd = 1e9, bx = 0, bz = 0;
    for (const r of S.roads) for (const line of r.line) for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b[0] - a[0], dz = b[1] - a[1], l = dx * dx + dz * dz;
      let t = l ? ((cx - a[0]) * dx + (cz - a[1]) * dz) / l : 0; t = Math.max(0, Math.min(1, t));
      const px = a[0] + t * dx, pz = a[1] + t * dz, d = Math.hypot(px - cx, pz - cz); if (d < bd) { bd = d; bx = px - cx; bz = pz - cz; }
    }
    houseDoor[hi] = Math.abs(bx) / (hs[2] / 2) > Math.abs(bz) / (hs[3] / 2) ? (bx > 0 ? 'e' : 'w') : (bz > 0 ? 's' : 'n');
  });
}
function houseAt(x, z) { const t = tileAt(x, z); return t < 0 ? -1 : houseTile[t]; }
function inHouse(x, y, z, margin) { for (const [ox, oz] of margin ? OFFM : OFF0) { const h = houseAt(x + ox, z + oz); if (h >= 0 && y < houseTop[h] + (margin ? 0.5 : 0.1)) return true; } return false; }
function buildHouses() {
  const P = [], C = []; houseRange.length = 0;
  const tri = (a, b, c, k) => { P.push(...a, ...b, ...c); C.push(...k, ...k, ...k); };
  const quad = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); };
  const box = (x0, x1, y0, y1, z0, z1, k) => {
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], k); quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], k);
    quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], k); quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], k);
    quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], k);
  };
  const edgeStrip = (p, q, c, k) => {   // thin darker line just inside a roof edge
    let e = [q[0] - p[0], q[1] - p[1], q[2] - p[2]]; const el = Math.hypot(...e); e = e.map(v => v / el);
    const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]; let v = [c[0] - m[0], c[1] - m[1], c[2] - m[2]];
    const dp = v[0] * e[0] + v[1] * e[1] + v[2] * e[2]; v = [v[0] - e[0] * dp, v[1] - e[1] * dp, v[2] - e[2] * dp]; const vl = Math.hypot(...v); v = v.map(t => t / vl);
    let n = [e[1] * v[2] - e[2] * v[1], e[2] * v[0] - e[0] * v[2], e[0] * v[1] - e[1] * v[0]]; if (n[1] < 0) n = n.map(t => -t);
    const W = 0.17, L = 0.03, a = [p[0] + n[0] * L, p[1] + n[1] * L, p[2] + n[2] * L], b = [q[0] + n[0] * L, q[1] + n[1] * L, q[2] + n[2] * L];
    quad(a, b, [b[0] + v[0] * W, b[1] + v[1] * W, b[2] + v[2] * W], [a[0] + v[0] * W, a[1] + v[1] * W, a[2] + v[2] * W], k);
  };
  const slope = (pts, col) => {
    quad(pts[0], pts[1], pts[2], pts[3], col);
    const c = [0, 1, 2].map(i => (pts[0][i] + pts[1][i] + pts[2][i] + pts[3][i]) / 4), dk = mul(col, 0.5);
    for (let i = 0; i < 4; i++) edgeStrip(pts[i], pts[(i + 1) % 4], c, dk);
  };
  S.houses.forEach((hs, hi) => {
    const v0 = P.length / 3;
    const [x0, z0, w, d, , ri, ridgeX, id] = hs, x1 = x0 + w, z1 = z0 + d;
    const lo = Math.min(heightAt(x0, z0), heightAt(x1, z0), heightAt(x0, z1), heightAt(x1, z1));   // sits on its lowest corner
    const floor = lo + 0.15, wallTop = floor + STORY, yb = lo - 0.4;
    const hsh = hashId(id), sid = SIDING_L[hsh % SIDING_L.length], roofC = ROOF_L[ri], doorC = DOOR_L[(hsh >>> 8) % DOOR_L.length], face = houseDoor[hi];
    const span = Math.min(w, d), flat = span > 14 || w * d > 320;
    const wall = (f, ax, az, bx, bz, nx, nz) => {
      const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, col = mul(sid, FACE_K[f]), trim = mul(WHITE, FACE_K[f]);
      quad([ax, yb, az], [bx, yb, bz], [bx, wallTop, bz], [ax, wallTop, az], col);
      const pt = (s, y, off) => [ax + ux * s + nx * off, y, az + uz * s + nz * off];
      const rect = (s0, s1, y0, y1, off, k) => quad(pt(s0, y0, off), pt(s1, y0, off), pt(s1, y1, off), pt(s0, y1, off), k);
      let doorS = null;
      if (f === face) {   // front door facing the nearest street, on a small stoop if the ground falls away
        doorS = L / 2; const g0 = heightAt(ax + ux * doorS + nx * 0.15, az + uz * doorS + nz * 0.15), g1 = heightAt(ax + ux * doorS + nx * 1.0, az + uz * doorS + nz * 1.0);
        const dy = Math.min(floor + 0.45, Math.max(floor, g0));
        if (dy - Math.min(g0, g1) > 0.15) {
          const c1 = pt(doorS - 0.8, 0, 0), c2 = pt(doorS + 0.8, 0, 0.9);
          box(Math.min(c1[0], c2[0]), Math.max(c1[0], c2[0]), Math.min(g0, g1) - 0.2, dy, Math.min(c1[2], c2[2]), Math.max(c1[2], c2[2]), CONC);
        }
        rect(doorS - DOOR_W / 2 - 0.08, doorS + DOOR_W / 2 + 0.08, dy, dy + DOOR_H + 0.08, 0.04, trim);
        rect(doorS - DOOR_W / 2, doorS + DOOR_W / 2, dy + 0.02, dy + DOOR_H, 0.07, doorC);
      }
      const m = Math.floor((L - 1.0) / 2.7);   // clean row: evenly spaced windows, same sill height on every wall
      for (let k = 0; k < m; k++) {
        const s = (k + 0.5) / m * L;
        if (s < WIN_W / 2 + 0.5 || s > L - WIN_W / 2 - 0.5) continue;
        if (doorS !== null && Math.abs(s - doorS) < DOOR_W / 2 + WIN_W / 2 + 0.45) continue;
        if (heightAt(ax + ux * s + nx * 0.1, az + uz * s + nz * 0.1) > floor + SILL - 0.2) continue;   // ground is too high on this side
        const y0 = floor + SILL, y1 = y0 + WIN_H, ym = (y0 + y1) / 2;
        rect(s - WIN_W / 2 - 0.08, s + WIN_W / 2 + 0.08, y0 - 0.08, y1 + 0.08, 0.04, trim);
        rect(s - WIN_W / 2, s + WIN_W / 2, y0, y1, 0.07, GLASS);
        rect(s - 0.025, s + 0.025, y0, y1, 0.09, trim); rect(s - WIN_W / 2, s + WIN_W / 2, ym - 0.025, ym + 0.025, 0.09, trim);
      }
    };
    wall('n', x0, z0, x1, z0, 0, -1); wall('e', x1, z0, x1, z1, 1, 0); wall('s', x1, z1, x0, z1, 0, 1); wall('w', x0, z1, x0, z0, -1, 0);
    const o = 0.4; let top;
    if (flat) {
      const t = wallTop + 0.4, ro = 0.15, dk = mul(roofC, 0.75);
      box(x0 - ro, x1 + ro, wallTop - 0.05, t, z0 - ro, z1 + ro, dk);
      slope([[x0 - ro, t, z1 + ro], [x1 + ro, t, z1 + ro], [x1 + ro, t, z0 - ro], [x0 - ro, t, z0 - ro]], roofC); top = t;
    } else {
      const rise = Math.min(3.0, span * 0.25), sl = rise / (span / 2), ye = wallTop - o * sl, yr = wallTop + rise; top = yr;
      if (ridgeX) {
        const zm = (z0 + z1) / 2, X0 = x0 - o, X1 = x1 + o;
        slope([[X0, ye, z0 - o], [X1, ye, z0 - o], [X1, yr, zm], [X0, yr, zm]], roofC); slope([[X1, ye, z1 + o], [X0, ye, z1 + o], [X0, yr, zm], [X1, yr, zm]], roofC);
        tri([x0, wallTop, z1], [x0, wallTop, z0], [x0, yr, zm], mul(sid, FACE_K.w)); tri([x1, wallTop, z0], [x1, wallTop, z1], [x1, yr, zm], mul(sid, FACE_K.e));
      } else {
        const xm = (x0 + x1) / 2, Z0 = z0 - o, Z1 = z1 + o;
        slope([[x0 - o, ye, Z1], [x0 - o, ye, Z0], [xm, yr, Z0], [xm, yr, Z1]], roofC); slope([[x1 + o, ye, Z0], [x1 + o, ye, Z1], [xm, yr, Z1], [xm, yr, Z0]], roofC);
        tri([x0, wallTop, z0], [x1, wallTop, z0], [xm, yr, z0], mul(sid, FACE_K.n)); tri([x1, wallTop, z1], [x0, wallTop, z1], [xm, yr, z1], mul(sid, FACE_K.s));
      }
    }
    houseTop[hi] = top; houseRange[hi] = [v0, P.length / 3 - v0];
    if (hi === S.home_house) G.homeTop = {x: (x0 + x1) / 2, z: (z0 + z1) / 2, y: top};
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  fadeH = new THREE.BufferAttribute(new Float32Array(P.length / 3), 1); fadeH.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aFade', fadeH);
  g.computeVertexNormals();
  for (const hi of houseFaded) { const [s, n] = houseRange[hi]; fadeH.array.fill(1, s, s + n); }
  if (houseMesh) { houseMesh.geometry.dispose(); houseMesh.geometry = g; }
  else {
    const mat = new THREE.MeshLambertMaterial({vertexColors: true, flatShading: true, side: THREE.DoubleSide}); fadePatch(mat);
    houseMesh = new THREE.Mesh(g, mat); houseMesh.castShadow = true; houseMesh.receiveShadow = true; scene.add(houseMesh);
  }
  G.houseTris = P.length / 9; shadowDirty = true;
  if (homeMarker && G.homeTop) homeMarker.position.set(G.homeTop.x, G.homeTop.y + 3.2, G.homeTop.z);
}

// ---------- build: trees (instanced, blocky as before) ----------
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
let fadeT = null;
function buildTrees() {
  const n = S.trees.length;
  fadeT = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); fadeT.setUsage(THREE.DynamicDrawUsage);
  const mk = () => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); g.setAttribute('aFade', fadeT); return g; };
  const tm = new THREE.MeshLambertMaterial({color: 0x6b4423}), cm = new THREE.MeshLambertMaterial({color: 0xffffff, flatShading: true}); fadePatch(tm); fadePatch(cm);
  trunkMesh = new THREE.InstancedMesh(mk(), tm, n); crownA = new THREE.InstancedMesh(mk(), cm, n); crownB = new THREE.InstancedMesh(mk(), cm, n);
  const c = new THREE.Color();
  S.trees.forEach((t, k) => {
    const L = LEAVES[t[3] % 3]; c.setRGB(L[0][0] / 255, L[0][1] / 255, L[0][2] / 255, THREE.SRGBColorSpace); crownA.setColorAt(k, c);
    c.setRGB(L[1][0] / 255, L[1][1] / 255, L[1][2] / 255, THREE.SRGBColorSpace); crownB.setColorAt(k, c);
  });
  for (const m of [trunkMesh, crownA, crownB]) { m.instanceMatrix.setUsage(THREE.StaticDrawUsage); m.receiveShadow = true; scene.add(m); }
  crownA.castShadow = crownB.castShadow = true;
  placeTrees();
}
const treeInfo = [], treeCells = new Map(), fadedTrees = new Set();
function cellKey(x, z) { return Math.floor(x / 20) + ',' + Math.floor(z / 20); }
function placeTrees() {
  const up = new THREE.Vector3(0, 1, 0);
  S.trees.forEach((t, k) => {
    const [x, z, dt] = t, dia = dt * TM * 0.92, y = heightAt(x, z) - 0.2;
    const th = 1.3 + dia * 0.28, rot = ((k * 37) % 90) * Math.PI / 180;
    tmpQ.setFromAxisAngle(up, rot);
    tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(0.32 + dia * 0.05, th + 0.5, 0.32 + dia * 0.05)); trunkMesh.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(x, y + th, z), tmpQ, tmpS.set(dia, dia * 0.62, dia)); crownA.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(x, y + th + dia * 0.62, z), tmpQ, tmpS.set(dia * 0.62, dia * 0.42, dia * 0.62)); crownB.setMatrixAt(k, tmpM);
    treeInfo[k] = {x, z, r: dia * 0.55, y0: y + th, y1: y + th + dia * 1.04, y};
    if (!G._cellsDone) { const ck = cellKey(x, z); if (!treeCells.has(ck)) treeCells.set(ck, []); treeCells.get(ck).push(k); }
  });
  G._cellsDone = true;
  for (const m of [trunkMesh, crownA, crownB]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); }
  shadowDirty = true;
}

// ---------- the walker (camera-facing billboard from the 2D walk sheet) and the car ----------
let walker, walkTex, shadow, carGroup;
function buildWalker(img) {
  walkTex = img; walkTex.colorSpace = THREE.SRGBColorSpace; walkTex.magFilter = THREE.NearestFilter; walkTex.minFilter = THREE.NearestFilter; walkTex.generateMipmaps = false;
  walkTex.repeat.set(1 / 4, 1 / 5);
  walker = new THREE.Sprite(new THREE.SpriteMaterial({map: walkTex, alphaTest: 0.5, fog: true}));
  const hgt = 1.95; walker.scale.set(hgt * 32 / 58, hgt, 1); walker.center.set(0.5, 3 / 58);
  scene.add(walker);
  shadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 12).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false}));
  scene.add(shadow);
}
function setFrame(row, frame) { walkTex.offset.set(frame / 4, 1 - (row + 1) / 5); }
function buildCar() {   // matches the approved 2D car: two reds with a lighter hood, yellow headlights, #7A1414 taillights, four dark tyres, blue glass, low and long
  const P = [], C = [];
  const tri = (a, b, c, k) => { P.push(...a, ...b, ...c); C.push(...k, ...k, ...k); };
  const quad = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); };
  const box = (x0, x1, y0, y1, z0, z1, k) => {
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], k); quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], k);
    quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], k); quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], k);
    quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], k); quad([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], k);
  };
  const RED = lin('#C4342E'), RED2 = lin('#962422'), HOOD = lin('#E8685C'), TAIL = lin('#7A1414'), LAMP = lin('#FFD84A'), TYRE = lin('#1c1c20'), GLS = lin('#5B8DBF'), GLS2 = lin('#466E96'), DARK = lin('#2a2c32'), BUMP = lin('#6b6f76'), ROOF = lin('#A82A2C');
  box(-2.3, 2.3, 0.3, 0.85, -0.95, 0.95, RED);              // body
  box(-2.3, 2.3, 0.3, 0.48, -0.97, 0.97, RED2);             // darker sills
  box(0.8, 2.3, 0.85, 0.95, -0.88, 0.88, HOOD);               // lighter hood
  box(-2.3, -1.6, 0.85, 0.93, -0.88, 0.88, RED);              // boot lid
  const cab = [[0.8, 0.85], [0.35, 1.27], [-1.4, 1.27], [-1.75, 0.85]], win = [[0.52, 0.93], [0.3, 1.21], [-1.25, 1.21], [-1.55, 0.93]];   // lower, set back: longer hood
  for (const z of [0.88, -0.88]) {   // cabin sides in dark red with blue side windows
    quad([cab[0][0], cab[0][1], z], [cab[1][0], cab[1][1], z], [cab[2][0], cab[2][1], z], [cab[3][0], cab[3][1], z], RED2);
    const zz = z * 1.006; quad([win[0][0], win[0][1], zz], [win[1][0], win[1][1], zz], [win[2][0], win[2][1], zz], [win[3][0], win[3][1], zz], GLS2);
  }
  quad([0.35, 1.27, -0.88], [-1.4, 1.27, -0.88], [-1.4, 1.27, 0.88], [0.35, 1.27, 0.88], ROOF);     // roof
  quad([0.8, 0.85, -0.86], [0.8, 0.85, 0.86], [0.35, 1.27, 0.86], [0.35, 1.27, -0.86], GLS);      // windscreen
  quad([-1.75, 0.85, 0.86], [-1.75, 0.85, -0.86], [-1.4, 1.27, -0.86], [-1.4, 1.27, 0.86], GLS2); // rear window
  box(-1.05, -0.99, 1.27, 1.31, -0.78, 0.78, DARK); box(-0.3, -0.24, 1.27, 1.31, -0.78, 0.78, DARK);   // roof rack bars
  for (const z of [0.64, -0.64]) { box(2.3, 2.37, 0.6, 0.8, z - 0.24, z + 0.24, LAMP); box(-2.37, -2.3, 0.6, 0.8, z - 0.24, z + 0.24, TAIL); }
  box(2.3, 2.34, 0.55, 0.8, -0.2, 0.2, DARK); box(-2.34, -2.3, 0.4, 0.6, -0.5, 0.5, BUMP);
  for (const x of [1.45, -1.45]) for (const z of [1.02, -1.02]) box(x - 0.4, x + 0.4, 0.0, 0.72, z - 0.15, z + 0.15, TYRE);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals();
  carGroup = new THREE.Group(); const body = new THREE.Mesh(g, new THREE.MeshLambertMaterial({vertexColors: true, flatShading: true, side: THREE.DoubleSide})); body.receiveShadow = true; carGroup.add(body);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(5.0, 2.55).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false})); blob.position.y = 0.06; carGroup.add(blob);
  G.carTris = P.length / 9; carGroup.visible = false; scene.add(carGroup); G.carGroup = carGroup;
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

// ---------- camera: standard third-person chase camera ----------
const PITCH0 = 0.65, YAW0 = Math.PI - 0.35;   // 0.65 rad = 37 degrees looking down
const cam = {yaw: YAW0, yawS: YAW0, pitch: PITCH0, pe: PITCH0, dist: CAM_DIST[2], used: CAM_DIST[2], target: new THREE.Vector3(), userT: 0};
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
function updateCamera(dt, snap) {
  const p = G.player;
  cam.dist += (CAM_DIST[G.camIdx] - cam.dist) * (snap ? 1 : Math.min(1, dt * 6));
  cam.yawS += angDiff(cam.yawS, cam.yaw) * (snap ? 1 : 1 - Math.exp(-dt / 0.2));   // about 0.2 s of lag into turns
  const ty = p.y + (G.driving ? 0.8 : PERSON / 2);
  if (snap) cam.target.set(p.x, ty, p.z); else { const k = 1 - Math.exp(-dt / 0.08); cam.target.x += (p.x - cam.target.x) * k; cam.target.y += (ty - cam.target.y) * k; cam.target.z += (p.z - cam.target.z) * k; }
  const T = cam.target, pos = (pt, d) => [T.x - Math.cos(cam.yawS) * Math.cos(pt) * d, T.y + Math.sin(pt) * d, T.z - Math.sin(cam.yawS) * Math.cos(pt) * d];
  // never sit inside a house: first lift the camera over it (steeper pitch), and only if that fails pull in
  let pitch = cam.pitch, dist = cam.dist;
  if (cam.dist < 60) {
    let ok = false;
    for (let pt = cam.pitch; pt <= 1.3; pt += 0.07) { const q = pos(pt, cam.dist); if (!inHouse(q[0], q[1], q[2], true)) { pitch = pt; ok = true; break; } }
    if (!ok) { pitch = cam.pitch; for (dist = cam.dist; dist > 4; dist -= 0.5) { const q = pos(pitch, dist); if (!inHouse(q[0], q[1], q[2], true)) break; } }
  }
  if (snap || pitch > cam.pe) cam.pe = pitch; else cam.pe += (pitch - cam.pe) * Math.min(1, dt * 4);
  if (snap || dist < cam.used) cam.used = dist; else cam.used += (dist - cam.used) * Math.min(1, dt * 5);
  const u = Math.min(cam.used, cam.dist), q0 = pos(cam.pe, u);
  let cx = q0[0], cz = q0[2], cy = q0[1];
  const ground = heightAt(Math.max(0, Math.min(SIZE, cx)), Math.max(0, Math.min(SIZE, cz))) + 1.2; if (cy < ground) cy = ground;
  camera.position.set(cx, cy, cz); camera.lookAt(T);
  camera.near = Math.max(0.4, Math.min(20, cam.dist * 0.05));
  const near = 40 + cam.dist * 1.2; scene.fog.near = near; scene.fog.far = near + 650; camera.updateProjectionMatrix();
  sky.position.copy(camera.position);
  updateFades();
}
// houses and trees between the camera and Randall fade to 30 percent so he is never hidden and a wall never fills the frame
// does the camera-to-Randall segment pass through a vertical cylinder (radius R, from ylo to yhi) at this tree?
function hitTree(ex, ez, dx, dz, dy, ay, umax, R, ylo, yhi) {
  const qa = dx * dx + dz * dz, qb = 2 * (ex * dx + ez * dz), qc = ex * ex + ez * ez - R * R;
  let u1, u2;
  if (qa < 1e-9) { if (qc > 0) return false; u1 = 0; u2 = umax; }
  else { const disc = qb * qb - 4 * qa * qc; if (disc < 0) return false; const sq = Math.sqrt(disc); u1 = (-qb - sq) / (2 * qa); u2 = (-qb + sq) / (2 * qa); }
  u1 = Math.max(0, u1); u2 = Math.min(umax, u2); if (u1 > u2) return false;
  const y1 = ay + u1 * dy, y2 = ay + u2 * dy; return Math.max(y1, y2) >= ylo && Math.min(y1, y2) <= yhi;
}
function scanBlockers(b, endGap, wantH, wantT) {
  const a = camera.position;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len = Math.hypot(dx, dy, dz);
  if (len < 90) {
    const end = Math.max(0, len - endGap), n = Math.max(1, Math.ceil(end / 0.5));
    for (let s = 0; s <= n; s++) {
      const t = s / n * end / len, x = a.x + dx * t, y = a.y + dy * t, z = a.z + dz * t;
      for (const [ox, oz] of OFFM) { const h = houseAt(x + ox, z + oz); if (h >= 0 && y < houseTop[h] + 0.3) wantH.add(h); }
    }
    const minx = Math.min(a.x, b.x) - 8, maxx = Math.max(a.x, b.x) + 8, minz = Math.min(a.z, b.z) - 8, maxz = Math.max(a.z, b.z) + 8, l2 = dx * dx + dz * dz, umax = Math.max(0, len - 0.45) / len;
    for (let cx = Math.floor(minx / 20); cx <= Math.floor(maxx / 20); cx++) for (let cz = Math.floor(minz / 20); cz <= Math.floor(maxz / 20); cz++) {
      const list = treeCells.get(cx + ',' + cz); if (!list) continue;
      for (const k of list) {
        const t = treeInfo[k], ex = a.x - t.x, ez = a.z - t.z;
        if (hitTree(ex, ez, dx, dz, dy, a.y, umax, t.r + 0.4, t.y0 - 0.6, t.y1 + 0.5) || hitTree(ex, ez, dx, dz, dy, a.y, umax, 0.6, t.y, t.y0)) wantT.add(k);
      }
    }
  }
}
function updateFades() {
  const wantH = new Set(), wantT = new Set();
  scanBlockers(cam.target, 0.8, wantH, wantT);
  if (G.driving && G.car) {   // the car is longer than Randall: also check the car's centre and both ends, so a canopy over the car fades too
    const c = G.car, fx = Math.cos(c.h) * 1.9, fz = Math.sin(c.h) * 1.9;
    const lx = -Math.sin(c.h), lz = Math.cos(c.h);   // across the car, out to the tyre edges, so a canopy beside the car that overlaps it on screen fades too
    for (const k of [0, 1, -1]) for (const m of [0, 1.0, -1.0]) {
      const px = c.x + fx * k + lx * m, pz = c.z + fz * k + lz * m;
      for (const hy of [1.0, 0.45]) scanBlockers(new THREE.Vector3(px, heightAt(px, pz) + hy, pz), 0.3, wantH, wantT);
    }
  }
  let ch = false;
  for (const h of houseFaded) if (!wantH.has(h)) { const [s, n] = houseRange[h]; fadeH.array.fill(0, s, s + n); houseFaded.delete(h); ch = true; }
  for (const h of wantH) if (!houseFaded.has(h)) { const [s, n] = houseRange[h]; fadeH.array.fill(1, s, s + n); houseFaded.add(h); ch = true; }
  if (ch) fadeH.needsUpdate = true;
  let ct = false;
  for (const k of fadedTrees) if (!wantT.has(k)) { fadeT.array[k] = 0; fadedTrees.delete(k); ct = true; }
  for (const k of wantT) if (!fadedTrees.has(k)) { fadeT.array[k] = 1; fadedTrees.add(k); ct = true; }
  if (ct) fadeT.needsUpdate = true;
  G.fadedHouses = houseFaded.size; G.fadedTrees = fadedTrees.size;
}
// test hooks: where is Randall on screen, and is anything solid between the camera and him that is not faded
G.camPitchDeg = () => { const a = camera.position, b = cam.target; return Math.atan2(a.y - b.y, Math.hypot(a.x - b.x, a.z - b.z)) * 180 / Math.PI; };
G.avatarScreen = () => {
  const p = G.player, yf = v => (1 - v.y) / 2, f = new THREE.Vector3(p.x, p.y, p.z).project(camera), h = new THREE.Vector3(p.x, p.y + PERSON, p.z).project(camera);
  return {feet: yf(f), head: yf(h), frac: yf(f) - yf(h), centre: (yf(f) + yf(h)) / 2};
};
G.audit = (x, z, yaw, idx) => {
  const p = G.player; p.x = x; p.z = z; p.y = heightAt(x, z); cam.yaw = cam.yawS = yaw; if (idx !== undefined) { G.camIdx = idx; cam.dist = cam.used = CAM_DIST[idx]; } cam.pitch = PITCH0;
  updateCamera(0, true); camera.updateMatrixWorld();
  const a = camera.position, b = cam.target, len = a.distanceTo(b); let bad = 0, badT = 0;
  for (let s = 0; s <= len / 0.25; s++) {   // strict check, no margin: any house volume on the line that is not faded
    const t = Math.min(1, s * 0.25 / len), px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t, pz = a.z + (b.z - a.z) * t;
    const h = houseAt(px, pz); if (h >= 0 && py < houseTop[h] && !houseFaded.has(h) && t < 0.97) bad++;
  }
  for (const [k, t] of treeInfo.entries()) {
    if (Math.abs(t.x - x) > 40 || Math.abs(t.z - z) > 40) continue;
    for (let s = 0; s <= len / 0.25; s++) { const u = Math.min(1, s * 0.25 / len); if (u > 0.95) break; const px = a.x + (b.x - a.x) * u, py = a.y + (b.y - a.y) * u, pz = a.z + (b.z - a.z) * u;
      if (Math.hypot(px - t.x, pz - t.z) < t.r * 0.9 && py > t.y0 && py < t.y1 && !fadedTrees.has(k)) { badT++; break; } }
  }
  const insideHouse = inHouse(a.x, a.y, a.z, false);
  return {unfaded_house_samples: bad, unfaded_trees: badT, camera_inside_house: insideHouse, inside_unfaded: insideHouse && !houseFaded.has(houseAt(a.x, a.z)), dist_used: +cam.used.toFixed(2), ...G.avatarScreen()};
};
function zoom(d) { G.camIdx = Math.max(0, Math.min(CAM_DIST.length - 1, G.camIdx + d)); updateZoomButtons(); }
function updateZoomButtons() {
  $('bOut').disabled = G.camIdx === CAM_DIST.length - 1; $('bIn').disabled = G.camIdx === 0;
  $('bOut').setAttribute('aria-disabled', String($('bOut').disabled)); $('bIn').setAttribute('aria-disabled', String($('bIn').disabled));
}
function resetView() { cam.pitch = PITCH0; cam.yaw = G.driving ? G.car.h : YAW0; G.camIdx = G.driving ? 3 : 2; updateZoomButtons(); }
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
  G.exag = k; const b = $('bExag'); b.textContent = k === 1 ? 'Relief x1' : 'Relief x2'; b.classList.toggle('on', k === 2); b.setAttribute('aria-pressed', String(k === 2));
  b.setAttribute('aria-label', k === 1 ? 'True relief. Tap to exaggerate relief times 2' : 'Relief exaggerated times 2. Tap for true relief');
  shapeTerrain(); buildHouses(); placeTrees(); placeLabels(); G.player.y = heightAt(G.player.x, G.player.z);
  toast(k === 2 ? 'Relief exaggerated x2 (not true scale)' : 'True relief (x1)');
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
  const fx = Math.cos(cam.yawS), fz = Math.sin(cam.yawS);   // camera forward on the ground
  return {x: fx * -iy + -fz * ix, z: fz * -iy + fx * ix, sx: ix, sy: iy};
}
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
  $('elev').textContent = 'Elevation ' + Math.round(ft(e)).toLocaleString() + ' ft' + (G.exag === 2 ? ' (relief x2)' : '');
  const r = nearestRoad(p.x, p.z); $('where').textContent = r.name && r.m < 40 ? r.name : '';
}

// ---------- layout ----------
function layout() {
  const W = innerWidth, H = innerHeight, s = Math.min(W, H);
  const padS = Math.round(Math.max(112, Math.min(170, s * 0.3))), btn = Math.round(Math.max(46, Math.min(58, s * 0.11))), big = Math.round(Math.max(64, Math.min(96, s * 0.17)));
  const R = document.documentElement.style; R.setProperty('--pad', padS + 'px'); R.setProperty('--btn', btn + 'px'); R.setProperty('--big', big + 'px');
  renderer.setSize(W, H, false); camera.aspect = W / H; camera.setViewOffset(W, H, 0, -Math.round(H * 0.10), W, H);   // Randall sits about 60 percent down the screen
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
    update(dt); renderActors(); updateCamera(dt); updateShadow(); updateHud(); renderer.render(scene, camera);
    G.cpu.push(performance.now() - c0); if (G.cpu.length > 600) G.cpu.shift();
    G.frames.push(raw * 1000); if (G.frames.length > 600) G.frames.shift();
    adaptQuality(raw * 1000);
    G.tris = renderer.info.render.triangles; G.calls = renderer.info.render.calls; G.trisMax = Math.max(G.trisMax || 0, G.tris);
  } catch (e) { G.errors.push(String(e && e.stack || e)); throw e; }
  requestAnimationFrame(loop);
}

// ---------- start ----------
Promise.all([getJSON('data/scene.json'), loadTex('data/ground.png'), loadTex('../img/randall_sheet.png')]).then(([sc, ground, sheet]) => {
  S = G.scene = sc; SIZE = sc.meta.size_m; TM = sc.meta.tile_m; NT = sc.meta.tiles; TN = sc.terrain.n; TSTEP = sc.terrain.step;
  H0 = new Float32Array(sc.terrain.cm.length); for (let k = 0; k < H0.length; k++) H0[k] = sc.terrain.cm[k] / 100;
  grid = sc.grid; solid = sc.solid;
  buildTerrain(ground); shapeTerrain(); buildHouseTiles(); G.houseDoor = houseDoor; buildTrees(); buildWalker(sheet); buildCar(); terrainMesh.receiveShadow = true;
  homeMarker = new THREE.Mesh(new THREE.OctahedronGeometry(1.1, 0), new THREE.MeshLambertMaterial({color: 0xf2b544, emissive: 0x7a4a00, flatShading: true}));
  scene.add(homeMarker); buildHouses();
  const p = G.player; p.x = sc.start[0]; p.z = sc.start[1]; p.y = heightAt(p.x, p.z);
  const st = new URLSearchParams(location.search);   // test and share hooks: ?x=..&z=..
  if (st.get('x')) { p.x = +st.get('x'); p.z = +st.get('z'); p.y = heightAt(p.x, p.z); }
  layout(); updateZoomButtons(); updateCamera(1, true); updateShadow();
  $('loadMsg').classList.add('hidden');
  G.ready = true; toast('Area 1 in 3D. Real ground height from USGS lidar. Drag to look around.', 4000);
  requestAnimationFrame(loop);
}).catch(e => { G.errors.push(String(e)); $('loadMsg').textContent = 'Could not load the 3D view: ' + e.message; });
