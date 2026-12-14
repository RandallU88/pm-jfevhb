// Area 1 Zombie Test: the 3D walkaround's real terrain, houses and trees (shared data in ../3d/data), a few cartoon zombies,
// three basic guns, five houses you can walk into, and controller, touch and keyboard controls.
import * as THREE from 'three';
const $ = id => document.getElementById(id);
const Z = window.__gz = {ready: false, errors: [], state: 'loading', fired: 0, hits: 0, kills: 0, padConnected: false, padId: '', lock: -1, inside: -1, t: 0, wave: 0, debug: {}};
window.addEventListener('error', e => Z.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', e => Z.errors.push(String(e.reason)));

// ---------- block Safari zoom, scroll and callouts (the start panel may scroll) ----------
const inScroll = e => e.target && e.target.closest && e.target.closest('.scroll');
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), {passive: false}));
document.addEventListener('touchmove', e => { if (!inScroll(e) || e.touches.length > 1) e.preventDefault(); }, {passive: false});
document.addEventListener('dblclick', e => e.preventDefault(), {passive: false});
let lastTouchEnd = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTouchEnd < 350 && e.cancelable) e.preventDefault(); lastTouchEnd = n; }, {passive: false});
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('wheel', e => { if (!inScroll(e)) e.preventDefault(); }, {passive: false});
if (/[?&]draft=1/.test(location.search) || document.querySelector('meta[name=robots]')) $('draft').classList.remove('hidden');

// ---------- palettes (same as the 3D page) ----------
const LEAVES = [[[35, 88, 38], [50, 115, 46]], [[50, 115, 46], [74, 145, 58]], [[74, 145, 58], [104, 172, 74]]];
const WALK = 4.2, PR = 0.28, ZR = 0.24, CELL = 0.25, NAV = 0.5;
let S, SIZE, TM, NT, TN, TSTEP, H0 = [], solid, grid;
const getJSON = u => fetch(u).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
const loadTex = u => new Promise((ok, no) => new THREE.TextureLoader().load(u, ok, undefined, () => no(new Error('texture ' + u))));

// ---------- renderer, sky, haze, sun (same look as the 3D page) ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
Z.pixelRatio = Math.min(window.devicePixelRatio || 1, 2); renderer.setPixelRatio(Z.pixelRatio);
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
const SUN_DIR = new THREE.Vector3(-0.55, 0.85, 0.75).normalize();
const sun = new THREE.DirectionalLight(0xfff1d8, 2.9); sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.06;
scene.add(sun, sun.target);
function fadePatch(mat) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aFade;\nvarying float vFade;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFade = aFade;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;\nfloat bay2(vec2 a){ a = floor(a); return fract(a.x * 0.5 + a.y * a.y * 0.75); }\nfloat bay4(vec2 a){ return bay2(0.5 * a) * 0.25 + bay2(a); }')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vFade > 0.5 && bay4(floor(gl_FragCoord.xy * 0.5)) > 0.31) discard;');
  };
  mat.customProgramCacheKey = () => 'fade30';
}
let shadowC = new THREE.Vector3(1e9, 0, 0), shadowDirty = true;
function updateShadow() {
  const ext = 40, c = cam.target;
  if (!shadowDirty && Math.hypot(c.x - shadowC.x, c.z - shadowC.z) < ext * 0.2) return;
  shadowDirty = false; shadowC.copy(c);
  const L = ext * 1.5 + 120, sc = sun.shadow.camera;
  sun.target.position.set(c.x, c.y, c.z); sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, L);
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = L + ext * 1.5 + 80; sc.updateProjectionMatrix();
  sun.target.updateMatrixWorld(); sun.updateMatrixWorld(); renderer.shadowMap.needsUpdate = true;
}

// ---------- terrain height ----------
function hv(i, j) { return H0[j * TN + i]; }
function heightAt(x, z) {
  const fx0 = Math.max(0, Math.min(TN - 1.0001, x / TSTEP)), fz0 = Math.max(0, Math.min(TN - 1.0001, z / TSTEP));
  const i = Math.floor(fx0), j = Math.floor(fz0), fx = fx0 - i, fz = fz0 - j;
  const h00 = hv(i, j), h10 = hv(i + 1, j), h01 = hv(i, j + 1), h11 = hv(i + 1, j + 1);
  if (fx + fz <= 1) return h00 + fx * (h10 - h00) + fz * (h01 - h00);
  return h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
}
const tileAt = (x, z) => { const tx = Math.floor(x / TM), tz = Math.floor(z / TM); return (tx < 0 || tz < 0 || tx >= NT || tz >= NT) ? -1 : tz * NT + tx; };
Z.heightAt = heightAt;

// ---------- terrain mesh with the soil edge ----------
const cutRects = Array.from({length: 5}, () => new THREE.Vector4(-9, -9, -8, -8));
let terrainMesh, houseMesh, trunkMesh, crownA, crownB, skirt, skirtSides;
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
function buildTerrain(tex) {
  const n = TN, pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i; pos[k * 3] = i * TSTEP; pos[k * 3 + 1] = H0[k]; pos[k * 3 + 2] = j * TSTEP;
    uv[k * 2] = i / (n - 1); uv[k * 2 + 1] = 1 - j / (n - 1);
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6); let q = 0;
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = (j + 1) * n + i, c = (j + 1) * n + i + 1, d = j * n + i + 1;
    idx[q++] = a; idx[q++] = b; idx[q++] = d; idx[q++] = b; idx[q++] = c; idx[q++] = d;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeVertexNormals();
  tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tm = new THREE.MeshLambertMaterial({map: tex});
  tm.onBeforeCompile = sh => {   // the lawn is cut away inside the walk-in houses so it never pokes through their floors
    sh.uniforms.uRects = {value: cutRects};
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWXZ = position.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;\nuniform vec4 uRects[5];')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nfor (int i = 0; i < 5; i++) { vec4 r = uRects[i]; if (vWXZ.x > r.x && vWXZ.x < r.z && vWXZ.y > r.y && vWXZ.y < r.w) discard; }');
  };
  tm.customProgramCacheKey = () => 'terrainCut';
  terrainMesh = new THREE.Mesh(g, tm); terrainMesh.receiveShadow = true; scene.add(terrainMesh);
  const R = 5, sides = [[], [], [], []];
  for (let i = 0; i < n; i++) sides[0].push([i, 0]); for (let j = 0; j < n; j++) sides[1].push([n - 1, j]);
  for (let i = n - 1; i >= 0; i--) sides[2].push([i, n - 1]); for (let j = n - 1; j >= 0; j--) sides[3].push([0, j]);
  const nrm = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
  const rowCol = [lin('#4f9a35'), lin('#4f9a35'), lin('#a07a52'), lin('#85633f'), lin('#d3e6f2')], drops = [0, 0.5, 0.5, 4.5];
  const N = 4 * n * R, sp = new Float32Array(N * 3), sc = new Float32Array(N * 3), sn = new Float32Array(N * 3), si = [];
  sides.forEach((pts, s) => {
    const base = s * n * R;
    pts.forEach(([i, j], k) => { const y = hv(i, j); for (let r = 0; r < R; r++) { const v = base + k * R + r; sc.set(rowCol[r], v * 3); sn.set(nrm[s], v * 3); sp.set([i * TSTEP, r < 4 ? y - drops[r] : -14, j * TSTEP], v * 3); } });
    for (let k = 0; k < n - 1; k++) for (let r = 0; r < R - 1; r++) { const a = base + k * R + r, b = a + R, c = b + 1, d = a + 1; si.push(a, b, c, a, c, d); }
  });
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(sp, 3)); sg.setAttribute('color', new THREE.BufferAttribute(sc, 3)); sg.setAttribute('normal', new THREE.BufferAttribute(sn, 3)); sg.setIndex(si);
  skirt = new THREE.Mesh(sg, new THREE.MeshLambertMaterial({vertexColors: true, side: THREE.DoubleSide, emissive: 0x2a2418})); skirt.receiveShadow = true;
  scene.add(skirt);
}

// ---------- mesh builder ----------
function MB() {
  const P = [], C = [];
  const tri = (a, b, c, k) => { P.push(...a, ...b, ...c); C.push(...k, ...k, ...k); };
  const quad = (a, b, c, d, k) => { tri(a, b, c, k); tri(a, c, d, k); };
  const box = (x0, x1, y0, y1, z0, z1, k, kt) => {
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], k); quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], k);
    quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], k); quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], k);
    quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], kt || k);
  };
  const geom = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals(); return g; };
  return {P, C, tri, quad, box, geom};
}

// ---------- houses (same build as the 3D page; five of them are walk-in houses) ----------
const FT = 0.3048, STORY = 2.75, WIN_W = 3 * FT, WIN_H = 4.5 * FT, DOOR_W = 3 * FT, DOOR_H = 7 * FT, SILL = 0.9, PERSON = 1.83;
const SIDING = ['#E9E4D8', '#A7A9A6', '#C8B79A', '#9DAA8F', '#9FB3C2', '#8E4A3C'];
const ROOFC = ['#5F6872', '#6B5446', '#6B5446', '#4A4D52', '#5F6872'];
const DOORC = ['#2f4a63', '#7a1f1f', '#2e5a3a', '#4b3426', '#1f1f24'];
const SIDING_L = SIDING.map(lin), ROOF_L = ROOFC.map(lin), DOOR_L = DOORC.map(lin), WHITE = lin('#F7F7F3'), GLASS = lin('#3E5466'), CONC = lin('#B5B2AA');
const DOORWOOD = lin('#8A5A3B'), DOORWOOD2 = lin('#A06E4A'), CREAM = lin('#EFE6D2'), WOOD = lin('#B08452'), WOOD2 = lin('#8A5A33'), RUG = lin('#B8574A'), COUCH = lin('#4F7F8F'), COUCH2 = lin('#3F6A78'), DARK = lin('#2A2C32');
const BED = lin('#E9E4D8'), BLANKET = lin('#5B7FC4'), COUNTER = lin('#D8D2C4'), COUNTER2 = lin('#6B5446');
const FACE_K = {n: 0.88, e: 0.94, s: 1.0, w: 0.97};
const DWE = 1.3, DHE = 2.15;   // walk-in door opening: 1.3 m wide (wider than a real 3 ft door so the game is easy to steer), 2.15 m tall
const hashId = id => { let h = (id * 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return h >>> 0; };
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
let houseTile = null; const houseTop = [], houseRange = [], houseDoor = []; let fadeH = null; const houseFaded = new Set();
const OFF0 = [[0, 0]], OFFM = [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]];
const ENTER = new Map();   // house index -> walk-in house record
const removedTrees = new Set();
function buildHouseTiles() {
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
function inHouseCam(x, y, z) { for (const [ox, oz] of OFFM) { const h = houseAt(x + ox, z + oz); if (h >= 0 && h !== Z.inside && y < houseTop[h] + 0.5) return true; } return false; }
// one house: walls, windows, door, roof. enter = true: windows, door trim and roof only (the walk-in walls are real boxes with a door gap)
function decorate(mb, hi, enter, floorAt) {
  const {tri, quad, box} = mb;
  const edgeStrip = (p, q, c, k) => {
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
  const hs = S.houses[hi], [x0, z0, w, d, , ri, ridgeX, id] = hs, x1 = x0 + w, z1 = z0 + d;
  const lo = Math.min(heightAt(x0, z0), heightAt(x1, z0), heightAt(x0, z1), heightAt(x1, z1));
  const floor = floorAt || lo + 0.15, wallTop = floor + STORY, yb = lo - 0.4;
  const hsh = hashId(id), sid = SIDING_L[hsh % SIDING_L.length], roofC = ROOF_L[ri], doorC = DOOR_L[(hsh >>> 8) % DOOR_L.length], face = houseDoor[hi];
  const span = Math.min(w, d), flat = span > 14 || w * d > 320;
  const wall = (f, ax, az, bx, bz, nx, nz) => {
    const L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, col = mul(sid, FACE_K[f]), trim = mul(WHITE, FACE_K[f]);
    if (!enter) quad([ax, yb, az], [bx, yb, bz], [bx, wallTop, bz], [ax, wallTop, az], col);
    const pt = (s, y, off) => [ax + ux * s + nx * off, y, az + uz * s + nz * off];
    const rect = (s0, s1, y0, y1, off, k) => quad(pt(s0, y0, off), pt(s1, y0, off), pt(s1, y1, off), pt(s0, y1, off), k);
    let doorS = null, dw = enter ? DWE : DOOR_W;
    if (f === face) {
      doorS = L / 2;
      if (enter) {   // open doorway: white trim round the gap
        rect(doorS - dw / 2 - 0.1, doorS - dw / 2, floor, floor + DHE + 0.1, 0.04, trim); rect(doorS + dw / 2, doorS + dw / 2 + 0.1, floor, floor + DHE + 0.1, 0.04, trim);
        rect(doorS - dw / 2 - 0.1, doorS + dw / 2 + 0.1, floor + DHE, floor + DHE + 0.1, 0.04, trim);
      } else {
        const g0 = heightAt(ax + ux * doorS + nx * 0.15, az + uz * doorS + nz * 0.15), g1 = heightAt(ax + ux * doorS + nx * 1.0, az + uz * doorS + nz * 1.0);
        const dy = Math.min(floor + 0.45, Math.max(floor, g0));
        if (dy - Math.min(g0, g1) > 0.15) {
          const c1 = pt(doorS - 0.8, 0, 0), c2 = pt(doorS + 0.8, 0, 0.9);
          box(Math.min(c1[0], c2[0]), Math.max(c1[0], c2[0]), Math.min(g0, g1) - 0.2, dy, Math.min(c1[2], c2[2]), Math.max(c1[2], c2[2]), CONC);
        }
        rect(doorS - DOOR_W / 2 - 0.08, doorS + DOOR_W / 2 + 0.08, dy, dy + DOOR_H + 0.08, 0.04, trim);
        rect(doorS - DOOR_W / 2, doorS + DOOR_W / 2, dy + 0.02, dy + DOOR_H, 0.07, doorC);
      }
    }
    const m = Math.floor((L - 1.0) / 2.7);
    for (let k = 0; k < m; k++) {
      const s = (k + 0.5) / m * L;
      if (s < WIN_W / 2 + 0.5 || s > L - WIN_W / 2 - 0.5) continue;
      if (doorS !== null && Math.abs(s - doorS) < dw / 2 + WIN_W / 2 + 0.45) continue;
      if (heightAt(ax + ux * s + nx * 0.1, az + uz * s + nz * 0.1) > floor + SILL - 0.2) continue;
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
  return {top, floor, wallTop, yb, sid, doorC};
}
function houseMaterial() { const m = new THREE.MeshLambertMaterial({vertexColors: true, flatShading: true, side: THREE.DoubleSide}); fadePatch(m); return m; }
function withFade(g) { const a = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aFade', a); return a; }
function buildHouses() {
  const mb = MB(); houseRange.length = 0;
  S.houses.forEach((hs, hi) => {
    if (ENTER.has(hi)) { houseRange[hi] = null; return; }
    const v0 = mb.P.length / 3, r = decorate(mb, hi, false);
    houseTop[hi] = r.top; houseRange[hi] = [v0, mb.P.length / 3 - v0];
  });
  const g = mb.geom(); fadeH = withFade(g);
  houseMesh = new THREE.Mesh(g, houseMaterial()); houseMesh.castShadow = true; houseMesh.receiveShadow = true; scene.add(houseMesh);
  Z.houseTris = mb.P.length / 9;
}
function setHouseFade(h, v) {
  const E = ENTER.get(h);
  if (E) { E.fade.array.fill(v); E.fade.needsUpdate = true; return; }
  const r = houseRange[h]; if (!r) return; fadeH.array.fill(v, r[0], r[0] + r[1]); fadeH.needsUpdate = true;
}

// ---------- collision grid (0.25 m) and zombie navigation grid (0.5 m) ----------
let NC, coll, NN, navB, distV, distG, bfsQ, gen = 0;
function buildGrid() {
  NC = Math.ceil(SIZE / CELL); coll = new Uint8Array(NC * NC);
  for (let j = 0; j < NC; j++) {
    const tz = Math.floor((j + 0.5) * CELL / TM);
    for (let i = 0; i < NC; i++) {
      const tx = Math.floor((i + 0.5) * CELL / TM); if (tx >= NT || tz >= NT) { coll[j * NC + i] = 1; continue; }
      const k = tz * NT + tx, g = grid.charCodeAt(k);
      if (solid.charCodeAt(k) === 49 && g !== 48 && g !== 57) coll[j * NC + i] = 1;   // houses, pools, creek (tree tiles are handled below)
    }
  }
  // trees block at their real trunk size, not the whole 1.5 m map tile
  for (const t of S.trees) { const dia = t[2] * TM * 0.92, hw = (0.32 + dia * 0.05) / 2 + 0.04; markRect(t[0] - hw, t[0] + hw, t[1] - hw, t[1] + hw, 1); }
}
function markRect(x0, x1, z0, z1, v) {   // v: 0 clears, 1 tall (walls, blocks bullets), 2 low (furniture)
  const i0 = Math.max(0, Math.floor(x0 / CELL)), i1 = Math.min(NC - 1, Math.ceil(x1 / CELL) - 1), j0 = Math.max(0, Math.floor(z0 / CELL)), j1 = Math.min(NC - 1, Math.ceil(z1 / CELL) - 1);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * NC + i; coll[k] = v === 0 ? 0 : v === 1 ? 1 : (coll[k] === 1 ? 1 : 2); }
}
const collAt = (x, z) => { if (x < 0.6 || z < 0.6 || x > SIZE - 0.6 || z > SIZE - 0.6) return 1; return coll[Math.floor(z / CELL) * NC + Math.floor(x / CELL)]; };
function free(x, z, r) { return !collAt(x, z) && !collAt(x - r, z - r) && !collAt(x + r, z - r) && !collAt(x - r, z + r) && !collAt(x + r, z + r); }
function moveCircle(o, dx, dz, r) {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dz)) / 0.12)), sx = dx / n, sz = dz / n; let moved = 0;
  for (let k = 0; k < n; k++) {
    if (free(o.x + sx, o.z + sz, r)) { o.x += sx; o.z += sz; moved += Math.hypot(sx, sz); }
    else if (sx && free(o.x + sx, o.z, r)) { o.x += sx; moved += Math.abs(sx); }
    else if (sz && free(o.x, o.z + sz, r)) { o.z += sz; moved += Math.abs(sz); }
  }
  return moved;
}
function buildNav() {
  NN = Math.ceil(SIZE / NAV); navB = new Uint8Array(NN * NN); distV = new Uint16Array(NN * NN); distG = new Uint16Array(NN * NN); bfsQ = new Int32Array(NN * NN);
  for (let j = 0; j < NN; j++) for (let i = 0; i < NN; i++) {
    let b = 0; for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) { const fi = i * 2 + c, fj = j * 2 + a; if (fi >= NC || fj >= NC || coll[fj * NC + fi]) b = 1; }
    if (i === 0 || j === 0 || i >= NN - 2 || j >= NN - 2) b = 1;
    navB[j * NN + i] = b;
  }
}
const navAt = (x, z) => { const i = Math.floor(x / NAV), j = Math.floor(z / NAV); return (i < 0 || j < 0 || i >= NN || j >= NN) ? 1 : navB[j * NN + i]; };
function bfs(px, pz) {
  gen = (gen + 1) & 0xffff || 1;
  let ci = Math.floor(px / NAV), cj = Math.floor(pz / NAV);
  if (navB[cj * NN + ci]) { let found = false; for (let r = 1; r <= 3 && !found; r++) for (let dj = -r; dj <= r && !found; dj++) for (let di = -r; di <= r; di++) if (!navB[(cj + dj) * NN + ci + di]) { ci += di; cj += dj; found = true; break; } }
  const R = 90, i0 = Math.max(0, ci - R), i1 = Math.min(NN - 1, ci + R), j0 = Math.max(0, cj - R), j1 = Math.min(NN - 1, cj + R);
  let h = 0, t = 0; const s = cj * NN + ci; distV[s] = 0; distG[s] = gen; bfsQ[t++] = s;
  while (h < t) {
    const c = bfsQ[h++], i = c % NN, j = (c / NN) | 0, dv = distV[c] + 1;
    if (i > i0) { const n = c - 1; if (!navB[n] && distG[n] !== gen) { distG[n] = gen; distV[n] = dv; bfsQ[t++] = n; } }
    if (i < i1) { const n = c + 1; if (!navB[n] && distG[n] !== gen) { distG[n] = gen; distV[n] = dv; bfsQ[t++] = n; } }
    if (j > j0) { const n = c - NN; if (!navB[n] && distG[n] !== gen) { distG[n] = gen; distV[n] = dv; bfsQ[t++] = n; } }
    if (j < j1) { const n = c + NN; if (!navB[n] && distG[n] !== gen) { distG[n] = gen; distV[n] = dv; bfsQ[t++] = n; } }
  }
  Z.bfsCells = t;
}
const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
function flowNext(x, z) {
  const i = Math.floor(x / NAV), j = Math.floor(z / NAV), c = j * NN + i;
  let best = -1, bd = distG[c] === gen ? distV[c] : 65535;
  for (const [di, dj] of N8) {
    const ni = i + di, nj = j + dj; if (ni < 0 || nj < 0 || ni >= NN || nj >= NN) continue;
    const n = nj * NN + ni; if (distG[n] !== gen) continue;
    if (di && dj && (navB[j * NN + ni] || navB[nj * NN + i])) continue;
    const v = distV[n] + (di && dj ? 0.4 : 0); if (v < bd) { bd = v; best = n; }
  }
  return best < 0 ? null : [(best % NN + 0.5) * NAV, (((best / NN) | 0) + 0.5) * NAV];
}
const reachable = (x, z) => distG[Math.floor(z / NAV) * NN + Math.floor(x / NAV)] === gen;
function losNav(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz); if (L < 0.01) return true;
  const n = Math.ceil(L / 0.25), px = -dz / L * 0.26, pz = dx / L * 0.26;
  for (let s = 1; s < n; s++) { const x = ax + dx * s / n, z = az + dz * s / n; if (navAt(x, z) || navAt(x + px, z + pz) || navAt(x - px, z - pz)) return false; }
  return true;
}
function losShot(ax, az, bx, bz) {   // walls, houses and tree trunks block bullets; furniture does not
  const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), n = Math.ceil(L / 0.15);
  for (let s = 2; s < n; s++) if (collAt(ax + dx * s / n, az + dz * s / n) === 1) return false;
  return true;
}

// ---------- walk-in houses: real footprint and height, generic room layout (real floor plans are unknown) ----------
function buildEnterable(hi) {
  const hs = S.houses[hi], [x0, z0, w, d] = hs, x1 = x0 + w, z1 = z0 + d, face = houseDoor[hi];
  const full = MB(), cut = MB(), base = MB();
  // the floor sits just above the highest ground inside the footprint, so the sloped lawn never shows through it
  let gMax = -1e9; for (let x = x0 + 0.1; x < x1; x += 0.5) for (let z = z0 + 0.1; z < z1; z += 0.5) gMax = Math.max(gMax, heightAt(x, z));
  const lo0 = Math.min(heightAt(x0, z0), heightAt(x1, z0), heightAt(x0, z1), heightAt(x1, z1));
  const NS = face === 's' || face === 'n', U = NS ? w : d, D = NS ? d : w;
  const map = (u, v) => face === 's' ? [x0 + u, z1 - v] : face === 'n' ? [x0 + u, z0 + v] : face === 'e' ? [x1 - v, z0 + u] : [x0 + v, z0 + u];
  // floor level = the ground at the front door (a small step at most); the lawn inside the footprint is cut away by the terrain shader
  const gd = map(U / 2, -0.4), gDoor = heightAt(gd[0], gd[1]);
  const r = decorate(full, hi, true, Math.min(gMax + 0.12, Math.max(lo0 + 0.15, gDoor + 0.08))), {floor, wallTop, yb, sid, doorC} = r;
  const wr = (u0, u1, v0, v1) => { const a = map(u0, v0), b = map(u1, v1); return [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])]; };
  const T = 0.18, Th = T / 2, CUTH = 1.0, IN_H = 2.45;
  markRect(x0 - 0.2, x1 + 0.2, z0 - 0.2, z1 + 0.2, 0);   // the house tiles become walkable inside
  // a tree standing right in front of the (assumed) front door is left out so the doorway is usable
  { const dp = map(U / 2, -0.9); S.trees.forEach((t, k) => { if (Math.hypot(t[0] - dp[0], t[1] - dp[1]) < 1.9) { removedTrees.add(k); const dia = t[2] * TM * 0.92, hw = (0.32 + dia * 0.05) / 2 + 0.04; markRect(t[0] - hw, t[0] + hw, t[1] - hw, t[1] + hw, 0); } }); }
  const solidBox = (m, u0, u1, v0, v1, y0, y1, col, top) => { const q = wr(u0, u1, v0, v1); m.box(q[0], q[1], y0, y1, q[2], q[3], col, top); };
  const collide = (u0, u1, v0, v1, v) => { const q = wr(u0, u1, v0, v1); markRect(q[0], q[1], q[2], q[3], v); };
  // exterior wall: outer half siding, inner half cream; full height in the closed house, 1 m in the cutaway
  const ext = (u0, u1, v0, v1, outerIsLowV, alongU) => {
    let o, i;
    if (alongU) { o = outerIsLowV ? [u0, u1, v0, v0 + Th] : [u0, u1, v1 - Th, v1]; i = outerIsLowV ? [u0, u1, v0 + Th, v1] : [u0, u1, v0, v1 - Th]; }
    else { o = outerIsLowV ? [u0, u0 + Th, v0, v1] : [u1 - Th, u1, v0, v1]; i = outerIsLowV ? [u0 + Th, u1, v0, v1] : [u0, u1 - Th, v0, v1]; }
    solidBox(full, ...o, yb, wallTop, sid); solidBox(full, ...i, floor, wallTop, CREAM);
    solidBox(cut, ...o, yb, floor + CUTH, sid, WHITE); solidBox(cut, ...i, floor, floor + CUTH, CREAM, WHITE);
    collide(u0, u1, v0, v1, 1);
  };
  const mid = U / 2;
  ext(0, mid - DWE / 2, 0, T, true, true); ext(mid + DWE / 2, U, 0, T, true, true);   // front wall with the doorway
  solidBox(full, mid - DWE / 2, mid + DWE / 2, 0, T, floor + DHE, wallTop, sid);        // lintel
  ext(0, U, D - T, D, false, true);                                                       // back wall
  ext(0, T, T, D - T, true, false); ext(U - T, U, T, D - T, false, false);                // side walls
  const inner = (u0, u1, v0, v1) => { solidBox(full, u0, u1, v0, v1, floor, floor + IN_H, CREAM); solidBox(cut, u0, u1, v0, v1, floor, floor + CUTH, CREAM, WHITE); collide(u0, u1, v0, v1, 1); };
  const IW = 1.2, split = D >= 6.5, Df = split ? Math.round(D * 0.55 * 10) / 10 : D, two = split && U >= 7;
  if (split) {   // wall between the front room and the back rooms, with doorways
    const doors = two ? [U * 0.27, U * 0.73] : [mid];
    let u = T; for (const dc of doors) { inner(u, dc - IW / 2, Df - Th, Df + Th); u = dc + IW / 2; } inner(u, U - T, Df - Th, Df + Th);
    if (two) inner(mid - Th, mid + Th, Df + Th, D - T);
  }
  // floor, rug and furniture (low blocks: they stop walking, not bullets)
  solidBox(base, T, U - T, T, D - T, floor - 0.12, floor, WOOD);
  solidBox(base, mid - Math.min(1.6, U * 0.2), mid + Math.min(1.6, U * 0.2), Math.min(1.6, Df * 0.3), Math.min(Df - 0.6, Df * 0.3 + 2.0), floor, floor + 0.015, RUG);
  const furn = (u0, u1, v0, v1, h, col, top) => { if (u1 - u0 < 0.2 || v1 - v0 < 0.2) return; solidBox(base, u0, u1, v0, v1, floor, floor + h, col, top); collide(u0, u1, v0, v1, 2); };
  const cv1 = Math.min(Df - 0.9, 1.4 + 2.2);
  furn(T + 0.1, T + 1.0, 1.4, cv1, 0.5, COUCH); furn(T + 0.1, T + 0.35, 1.4, cv1, 0.95, COUCH2);          // couch along the left wall
  furn(T + 1.5, T + 2.3, (1.4 + cv1) / 2 - 0.35, (1.4 + cv1) / 2 + 0.35, 0.45, WOOD2);                   // coffee table
  furn(U - T - 0.5, U - T - 0.1, 1.6, Math.min(3.0, Df - 0.8), 0.6, DARK);                                // TV stand
  solidBox(base, U - T - 0.36, U - T - 0.26, 1.75, Math.min(2.85, Df - 0.95), floor + 0.6, floor + 1.3, lin('#15161a'));
  // open front door panel, swung inward against the wall
  solidBox(base, mid - DWE / 2, mid - DWE / 2 + 0.12, T, T + 0.95, floor, floor + 2.05, DOORWOOD, DOORWOOD2);   // wood #8A5A3B, 12 cm thick
  collide(mid - DWE / 2, mid - DWE / 2 + 0.12, T, T + 0.95, 2);
  const pick = [];
  if (split) {
    const bl1 = two ? mid - Th : U - T;   // back-left room (bedroom) runs from T to bl1
    furn(T + 0.15, T + 1.65, D - T - 2.1, D - T - 0.1, 0.5, BED, BLANKET); furn(T + 0.3, T + 1.5, D - T - 0.5, D - T - 0.15, 0.62, BED);   // bed and pillow
    if (two) {   // kitchen in the back-right room
      furn(mid + Th + 0.05, U - T - 0.05, D - T - 0.65, D - T, 0.95, COUNTER2, COUNTER);
      const tc = (mid + U) / 2; furn(tc - 0.6, tc + 0.6, Df + 0.95, Df + 1.75, 0.75, WOOD2);
      pick.push(map(U - T - 0.7, Df + 0.75), map(Math.min(bl1 - 0.6, T + 2.4), (Df + D) / 2));
    } else { furn(U - T - 0.65, U - T, Df + 0.4, D - T - 0.1, 0.95, COUNTER2, COUNTER); pick.push(map(mid, (Df + D) / 2), map(T + 2.4, Df - 1.0)); }
  } else { furn(U - T - 0.65, U - T, D - 2.6, D - T, 0.95, COUNTER2, COUNTER); pick.push(map(mid + 1.4, D - 1.5), map(mid - 1.4, D - 1.5)); }
  // stoop if the ground drops away at the door
  const go = map(mid, -0.5), g0 = heightAt(go[0], go[1]); let plat = null;
  if (floor - g0 > 0.12) { solidBox(base, mid - 0.9, mid + 0.9, -1.1, 0, Math.min(g0, floor) - 0.3, floor, CONC); const q = wr(mid - 0.9, mid + 0.9, -1.1, 0); plat = {x0: q[0], x1: q[1], z0: q[2], z1: q[3], top: floor}; }
  const mat = houseMaterial(), gF = full.geom(), fade = withFade(gF);
  const mFull = new THREE.Mesh(gF, mat); mFull.castShadow = mFull.receiveShadow = true;
  const gC = cut.geom(); withFade(gC); const mCut = new THREE.Mesh(gC, mat); mCut.receiveShadow = mCut.castShadow = true; mCut.visible = false;
  const gB = base.geom(); withFade(gB); const mBase = new THREE.Mesh(gB, mat); mBase.receiveShadow = true;
  scene.add(mFull, mCut, mBase);
  houseTop[hi] = r.top;
  const out = map(mid, -1.6), inn = map(mid, Math.min(2.2, Df - 0.6));
  const E = {hi, x0, x1, z0, z1, floor, face, full: mFull, cut: mCut, base: mBase, fade, plat, pick, door: {out, in: inn, yaw: Math.atan2(inn[1] - out[1], inn[0] - out[0])},
    raised: +(floor - lo0 - 0.15).toFixed(2), tris: (full.P.length + cut.P.length + base.P.length) / 9, U, D, layout: split ? (two ? 'living room, bedroom, kitchen' : 'living room, back room') : 'one room'};
  ENTER.set(hi, E);
  const ci = ENTER.size - 1; if (ci < 5) cutRects[ci].set(x0 + 0.05, z0 + 0.05, x1 - 0.05, z1 - 0.05);
}
function insideAt(x, z) { for (const E of ENTER.values()) if (x > E.x0 + 0.02 && x < E.x1 - 0.02 && z > E.z0 + 0.02 && z < E.z1 - 0.02) return E.hi; return -1; }
function yAt(x, z) {
  const h = insideAt(x, z); if (h >= 0) return ENTER.get(h).floor;
  let y = heightAt(x, z);
  for (const E of ENTER.values()) { const p = E.plat; if (p && x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) y = Math.max(y, p.top); }
  return y;
}
function setInside(h) {
  if (h === Z.inside) return;
  const prev = ENTER.get(Z.inside); if (prev) { prev.full.visible = true; prev.cut.visible = false; }
  Z.inside = h; const E = ENTER.get(h);
  if (E) { E.full.visible = false; E.cut.visible = true; houseFaded.delete(h); }
  shadowDirty = true;
}

// ---------- trees (instanced, same as the 3D page) ----------
const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3();
let fadeT = null; const treeInfo = [], treeCells = new Map(), fadedTrees = new Set();
function buildTrees() {
  const n = S.trees.length;
  fadeT = new THREE.InstancedBufferAttribute(new Float32Array(n), 1); fadeT.setUsage(THREE.DynamicDrawUsage);
  const mk = () => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); g.setAttribute('aFade', fadeT); return g; };
  const tm = new THREE.MeshLambertMaterial({color: 0x6b4423}), cm = new THREE.MeshLambertMaterial({color: 0xffffff, flatShading: true}); fadePatch(tm); fadePatch(cm);
  trunkMesh = new THREE.InstancedMesh(mk(), tm, n); crownA = new THREE.InstancedMesh(mk(), cm, n); crownB = new THREE.InstancedMesh(mk(), cm, n);
  const c = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  S.trees.forEach((t, k) => {
    const L = LEAVES[t[3] % 3]; c.setRGB(L[0][0] / 255, L[0][1] / 255, L[0][2] / 255, THREE.SRGBColorSpace); crownA.setColorAt(k, c);
    c.setRGB(L[1][0] / 255, L[1][1] / 255, L[1][2] / 255, THREE.SRGBColorSpace); crownB.setColorAt(k, c);
    const [x, z, dt] = t, dia = removedTrees.has(k) ? 0.001 : dt * TM * 0.92, y = heightAt(x, z) - 0.2 - (removedTrees.has(k) ? 50 : 0), th = 1.3 + dia * 0.28, rot = ((k * 37) % 90) * Math.PI / 180;
    tmpQ.setFromAxisAngle(up, rot);
    tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(0.32 + dia * 0.05, th + 0.5, 0.32 + dia * 0.05)); trunkMesh.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(x, y + th, z), tmpQ, tmpS.set(dia, dia * 0.62, dia)); crownA.setMatrixAt(k, tmpM);
    tmpM.compose(tmpP.set(x, y + th + dia * 0.62, z), tmpQ, tmpS.set(dia * 0.62, dia * 0.42, dia * 0.62)); crownB.setMatrixAt(k, tmpM);
    treeInfo[k] = {x, z, r: dia * 0.55, y0: y + th, y1: y + th + dia * 1.04, y}; if (removedTrees.has(k)) treeInfo[k] = {x, z, r: 0, y0: -99, y1: -98, y: -99};
    const ck = Math.floor(x / 20) + ',' + Math.floor(z / 20); if (!treeCells.has(ck)) treeCells.set(ck, []); treeCells.get(ck).push(k);
  });
  for (const m of [trunkMesh, crownA, crownB]) { m.instanceMatrix.setUsage(THREE.StaticDrawUsage); m.receiveShadow = true; m.computeBoundingSphere(); scene.add(m); }
  crownA.castShadow = crownB.castShadow = true;
}

// ---------- Randall (billboard from the walk sheet) and his gun ----------
let walker, walkTex, pShadow, gunMesh, flash;
const blobGeo = new THREE.CircleGeometry(0.42, 12).rotateX(-Math.PI / 2), blobMat = new THREE.MeshBasicMaterial({color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false});
function buildWalker(img) {
  walkTex = img; walkTex.colorSpace = THREE.SRGBColorSpace; walkTex.magFilter = THREE.NearestFilter; walkTex.minFilter = THREE.NearestFilter; walkTex.generateMipmaps = false;
  walkTex.repeat.set(1 / 4, 1 / 5);
  walker = new THREE.Sprite(new THREE.SpriteMaterial({map: walkTex, alphaTest: 0.5, fog: true}));
  const hgt = 1.95; walker.scale.set(hgt * 32 / 58, hgt, 1); walker.center.set(0.5, 3 / 58); scene.add(walker);
  pShadow = new THREE.Mesh(blobGeo, blobMat); scene.add(pShadow);
  gunMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 0.09, 0.07).translate(0.5, 0, 0), new THREE.MeshLambertMaterial({color: 0x2a2c32})); scene.add(gunMesh);
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, '#fffbe0'); gr.addColorStop(0.35, '#ffd84a'); gr.addColorStop(1, 'rgba(255,140,0,0)');
  x.fillStyle = gr; x.beginPath(); for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8, rr = k % 2 ? 13 : 31; x.lineTo(32 + Math.cos(a) * rr, 32 + Math.sin(a) * rr); } x.fill();
  const ft = new THREE.CanvasTexture(c); ft.colorSpace = THREE.SRGBColorSpace;
  flash = new THREE.Sprite(new THREE.SpriteMaterial({map: ft, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false})); flash.scale.set(0.7, 0.7, 1); flash.visible = false; scene.add(flash);
}
function setFrame(row, frame) { walkTex.offset.set(frame / 4, 1 - (row + 1) / 5); }

// ---------- zombies: low-poly cartoon, pooled ----------
const ZSKIN = ['#7FA65A'], ZSHIRT = ['#6A3D8F'], ZPANTS = ['#3A4660', '#4B3B2B', '#2F4F3F'];
const gLeg = new THREE.BoxGeometry(0.19, 0.82, 0.21).translate(0, -0.41, 0), gArm = new THREE.BoxGeometry(0.14, 0.66, 0.14).translate(0, -0.33, 0);
const gTorso = new THREE.BoxGeometry(0.56, 0.68, 0.3).translate(0, 0.34, 0), gHead = new THREE.BoxGeometry(0.38, 0.38, 0.36).translate(0, 0.19, 0);
const gEye = new THREE.BoxGeometry(0.08, 0.06, 0.02), gMouth = new THREE.BoxGeometry(0.18, 0.04, 0.02), gHair = new THREE.BoxGeometry(0.4, 0.08, 0.38);
const eyeMat = new THREE.MeshBasicMaterial({color: 0xfff34d}), mouthMat = new THREE.MeshBasicMaterial({color: 0x2a1a1a}), hairMat = new THREE.MeshLambertMaterial({color: 0x3b2f2a, flatShading: true});
const barBgMat = new THREE.SpriteMaterial({color: 0x0b1020, depthWrite: false, fog: false}), MAXZ = 8;
const zombies = [];
function makeZombie(k) {
  const skin = new THREE.MeshLambertMaterial({color: ZSKIN[k % 4], flatShading: true}), shirt = new THREE.MeshLambertMaterial({color: ZSHIRT[k % 6], flatShading: true}), pants = new THREE.MeshLambertMaterial({color: ZPANTS[k % 3], flatShading: true});
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const legL = new THREE.Mesh(gLeg, pants), legR = new THREE.Mesh(gLeg, pants); legL.position.set(-0.13, 0.82, 0); legR.position.set(0.13, 0.82, 0);
  const torso = new THREE.Mesh(gTorso, shirt); torso.position.y = 0.8; torso.rotation.x = 0.16;
  const head = new THREE.Mesh(gHead, skin); head.position.set(0, 0.66, 0.08); head.rotation.z = (k % 2 ? 1 : -1) * 0.12; torso.add(head);
  const e1 = new THREE.Mesh(gEye, eyeMat), e2 = new THREE.Mesh(gEye, eyeMat), mo = new THREE.Mesh(gMouth, mouthMat), hair = new THREE.Mesh(gHair, hairMat);
  e1.position.set(-0.09, 0.23, 0.185); e2.position.set(0.09, 0.23, 0.185); mo.position.set(0, 0.1, 0.185); hair.position.set(0, 0.39, 0); head.add(e1, e2, mo, hair);
  const armL = new THREE.Mesh(gArm, skin), armR = new THREE.Mesh(gArm, skin); armL.position.set(-0.36, 0.6, 0.02); armR.position.set(0.36, 0.6, 0.02); torso.add(armL, armR);
  body.add(legL, legR, torso);
  const blob = new THREE.Mesh(blobGeo, blobMat); blob.position.y = 0.05; g.add(blob);
  const bg = new THREE.Sprite(barBgMat), fg = new THREE.Sprite(new THREE.SpriteMaterial({color: 0x5ad35a, depthWrite: false, fog: false}));
  bg.scale.set(0.8, 0.11, 1); fg.scale.set(0.76, 0.07, 1); bg.position.y = fg.position.y = 2.25; bg.renderOrder = 4; fg.renderOrder = 5; g.add(bg, fg);
  g.visible = false; scene.add(g);
  return {k, g, body, legL, legR, armL, armR, torso, mats: [skin, shirt, pants], bg, fg, x: 0, z: 0, y: 0, hp: 0, alive: false, active: false, yaw: 0, phase: Math.random() * 6,
    flashT: 0, atkT: 0.6, dieT: 0, speed: 1.5, stuckT: 0, puff: null, lunge: 0};
}

// ---------- guns ----------
const GUNS = [
  {name: 'Pistol', dmg: 34, rate: 0.26, spread: 1.6, pellets: 1, range: 40, mag: 12, reserve: Infinity, reload: 1.1, len: 0.3, snd: 'pistol'},
  {name: 'Shotgun', dmg: 18, rate: 0.8, spread: 8, pellets: 7, range: 18, mag: 6, reserve: 18, reload: 1.9, len: 0.75, snd: 'shotgun'},
  {name: 'Rifle', dmg: 24, rate: 0.11, spread: 2.4, pellets: 1, range: 55, mag: 30, reserve: 60, reload: 1.7, len: 0.85, snd: 'rifle'},
];
const P = Z.player = {x: 0, z: 0, y: 0, hp: 100, gun: 0, mag: [], res: [], nextFire: 0, reloadEnd: 0, reloading: false, jy: 0, jv: 0, t: 0, moving: false, dir: 'up', hurtT: 0, lastShot: -9, emptyT: 0};

// ---------- sound: WebAudio synthesized, no recordings ----------
let AC = null, master = null, noiseBuf = null, muted = localStorage.getItem('gzMute') === '1';
function initAudio() {
  try {
    if (!AC) {
      AC = new (window.AudioContext || window.webkitAudioContext)(); master = AC.createGain(); master.gain.value = muted ? 0 : 0.55; master.connect(AC.destination);
      noiseBuf = AC.createBuffer(1, Math.floor(AC.sampleRate * 0.6), AC.sampleRate); const dd = noiseBuf.getChannelData(0); for (let i = 0; i < dd.length; i++) dd[i] = Math.random() * 2 - 1;
    }
    if (AC.state === 'suspended') AC.resume();
  } catch (e) { AC = null; }
}
function noise(dur, f0, f1, vol, delay = 0) {
  const t = AC.currentTime + delay, s = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain();
  s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur); f.Q.value = 0.7;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.02);
}
function tone(type, f0, f1, dur, vol, delay = 0) {
  const t = AC.currentTime + delay, o = AC.createOscillator(), g = AC.createGain();
  o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}
const SFX = {
  pistol: () => { noise(0.16, 3200, 300, 0.8); tone('square', 190, 60, 0.07, 0.22); },
  shotgun: () => { noise(0.38, 2000, 120, 1.1); tone('sine', 95, 38, 0.24, 0.5); },
  rifle: () => { noise(0.09, 4200, 700, 0.55); tone('square', 230, 90, 0.05, 0.16); },
  empty: () => tone('square', 900, 850, 0.03, 0.12),
  reload: () => { tone('square', 520, 480, 0.03, 0.12); tone('square', 380, 360, 0.04, 0.14, 0.18); tone('square', 640, 600, 0.03, 0.12, 0.42); },
  hit: () => tone('triangle', 1300, 900, 0.05, 0.18),
  kill: () => { tone('triangle', 700, 300, 0.18, 0.22); noise(0.25, 900, 200, 0.25); },
  hurt: () => { tone('sawtooth', 170, 70, 0.22, 0.3); noise(0.12, 600, 150, 0.3); },
  pickup: () => { tone('square', 660, 660, 0.07, 0.12); tone('square', 880, 880, 0.07, 0.12, 0.08); tone('square', 1320, 1320, 0.1, 0.12, 0.16); },
  switch: () => tone('square', 300, 420, 0.06, 0.12),
  wave: () => { tone('sawtooth', 110, 90, 0.5, 0.18); tone('sawtooth', 82, 70, 0.6, 0.15, 0.25); },
  groan: v => { const t = AC.currentTime, o = AC.createOscillator(), f = AC.createBiquadFilter(), g = AC.createGain(), lfo = AC.createOscillator(), lg = AC.createGain();
    o.type = 'sawtooth'; const b = 80 + Math.random() * 30; o.frequency.setValueAtTime(b, t); o.frequency.linearRampToValueAtTime(b * 0.75, t + 0.9);
    lfo.frequency.value = 6; lg.gain.value = 6; lfo.connect(lg); lg.connect(o.frequency); f.type = 'lowpass'; f.frequency.value = 420;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.22 * v, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
    o.connect(f); f.connect(g); g.connect(master); o.start(t); lfo.start(t); o.stop(t + 1.05); lfo.stop(t + 1.05); },
};
function sfx(name, v) { Z.lastSfx = name; if (!AC || muted) return; try { SFX[name](v); } catch (e) {} }
function setMute(m) { muted = m; localStorage.setItem('gzMute', m ? '1' : '0'); if (master) master.gain.value = m ? 0 : 0.55; $('bMute').textContent = m ? 'Muted' : 'Sound'; $('bMute').classList.toggle('off', m); $('bMute').setAttribute('aria-pressed', String(m)); }

// ---------- effects: tracers, puffs ----------
const tracers = [], puffs = [];
const tracerGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
for (let k = 0; k < 10; k++) { const m = new THREE.Mesh(tracerGeo, new THREE.MeshBasicMaterial({color: 0xffe27a, transparent: true, opacity: 0.85, fog: false, depthWrite: false})); m.visible = false; m.userData.t = 0; scene.add(m); tracers.push(m); }
const puffGeo = new THREE.IcosahedronGeometry(0.28, 0);
function tracer(x0, y0, z0, x1, y1, z1) {
  const m = tracers.find(t => !t.visible) || tracers[0], L = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
  m.position.set(x0, y0, z0); m.lookAt(x1, y1, z1); m.scale.set(0.035, 0.035, L); m.visible = true; m.userData.t = 0.06;
}
function puff(x, y, z) {
  const parts = [];
  for (let k = 0; k < 8; k++) {
    const m = new THREE.Mesh(puffGeo, new THREE.MeshLambertMaterial({color: k % 2 ? 0xdcdcdc : 0xb8c0a8, transparent: true, opacity: 0.95, flatShading: true}));
    const a = k * Math.PI / 4; m.position.set(x + Math.cos(a) * 0.2, y + 0.3 + (k % 3) * 0.25, z + Math.sin(a) * 0.2); m.userData.v = [Math.cos(a) * 1.2, 0.8 + Math.random(), Math.sin(a) * 1.2];
    scene.add(m); parts.push(m);
  }
  puffs.push({parts, t: 0});
}
function updateEffects(dt) {
  for (const m of tracers) if (m.visible) { m.userData.t -= dt; if (m.userData.t <= 0) m.visible = false; }
  if (flash.visible && Z.t > flash.userData.until) flash.visible = false;
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i]; p.t += dt;
    for (const m of p.parts) { m.position.x += m.userData.v[0] * dt; m.position.y += m.userData.v[1] * dt; m.position.z += m.userData.v[2] * dt; m.scale.setScalar(1 + p.t * 2.2); m.material.opacity = Math.max(0, 0.95 - p.t * 1.4); }
    if (p.t > 0.7) { for (const m of p.parts) { scene.remove(m); m.material.dispose(); } puffs.splice(i, 1); }
  }
}

// ---------- pickups (ammo and health boxes inside the walk-in houses) ----------
const pickups = [];
function buildPickups() {
  const ammoMat = new THREE.MeshLambertMaterial({color: 0x5f6b2f, flatShading: true}), band = new THREE.MeshLambertMaterial({color: 0xf2b544}), white = new THREE.MeshLambertMaterial({color: 0xf7f7f3}), red = new THREE.MeshLambertMaterial({color: 0xd23a3a});
  let n = 0;
  for (const E of ENTER.values()) E.pick.forEach((p, j) => {
    if (E.hi !== S.home_house && j === 1 && n % 2) return;
    const type = (j === 0) === (n % 2 === 0) ? 'ammo' : 'health'; n++;
    const g = new THREE.Group();
    if (type === 'ammo') { g.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.32), ammoMat)); const b = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.07, 0.34), band); g.add(b); }
    else { g.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), white)); for (const s of [[0.3, 0.09, 0.44], [0.09, 0.3, 0.44], [0.44, 0.09, 0.3], [0.44, 0.3, 0.09]]) g.add(new THREE.Mesh(new THREE.BoxGeometry(...s), red)); }
    g.position.set(p[0], E.floor + 0.45, p[1]); scene.add(g);
    pickups.push({x: p[0], z: p[1], y: E.floor, type, g, taken: false, house: E.hi});
  });
}

// ---------- camera: the walkaround's chase camera, aim-driven ----------
const PITCH0 = 0.6;
const cam = {yaw: 0, yawS: 0, pitch: PITCH0, pe: PITCH0, dist: 8.6, used: 8.6, target: new THREE.Vector3(), sh: 0};
const angDiff = (a, b) => { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
function updateCamera(dt, snap) {
  const inside = Z.inside >= 0, aiming = inp.aim && !inside;
  const wantD = inside ? 7.4 : aiming ? 5.4 : 8.6, wantP = inside ? Math.max(cam.pitch, 1.02) : cam.pitch;
  cam.dist += (wantD - cam.dist) * (snap ? 1 : Math.min(1, dt * 6));
  cam.yawS += angDiff(cam.yawS, cam.yaw) * (snap ? 1 : 1 - Math.exp(-dt / 0.05));
  cam.sh += ((aiming ? 0.75 : 0) - cam.sh) * (snap ? 1 : Math.min(1, dt * 8));
  const rx = -Math.sin(cam.yawS), rz = Math.cos(cam.yawS), ty = P.y + PERSON / 2;
  const tx = P.x + rx * cam.sh, tz = P.z + rz * cam.sh;
  if (snap) cam.target.set(tx, ty, tz); else { const k = 1 - Math.exp(-dt / 0.06); cam.target.x += (tx - cam.target.x) * k; cam.target.y += (ty - cam.target.y) * k; cam.target.z += (tz - cam.target.z) * k; }
  const T = cam.target, pos = (pt, d) => [T.x - Math.cos(cam.yawS) * Math.cos(pt) * d, T.y + Math.sin(pt) * d, T.z - Math.sin(cam.yawS) * Math.cos(pt) * d];
  let pitch = wantP, dist = cam.dist, ok = false;
  for (let pt = wantP; pt <= 1.3; pt += 0.07) { const q = pos(pt, cam.dist); if (!inHouseCam(q[0], q[1], q[2])) { pitch = pt; ok = true; break; } }
  if (!ok) { pitch = wantP; for (dist = cam.dist; dist > 3; dist -= 0.5) { const q = pos(pitch, dist); if (!inHouseCam(q[0], q[1], q[2])) break; } }
  if (snap || pitch > cam.pe) cam.pe = pitch; else cam.pe += (pitch - cam.pe) * Math.min(1, dt * 4);
  if (snap || dist < cam.used) cam.used = dist; else cam.used += (dist - cam.used) * Math.min(1, dt * 5);
  const u = Math.min(cam.used, cam.dist), q0 = pos(cam.pe, u);
  let cy = q0[1]; const ground = heightAt(Math.max(0, Math.min(SIZE, q0[0])), Math.max(0, Math.min(SIZE, q0[2]))) + 1.2; if (cy < ground) cy = ground;
  camera.position.set(q0[0], cy, q0[2]); camera.lookAt(T);
  if (P.hurtT > 0) { camera.position.x += (Math.random() - 0.5) * 0.12 * P.hurtT * 3; camera.position.y += (Math.random() - 0.5) * 0.12 * P.hurtT * 3; }
  camera.updateProjectionMatrix(); sky.position.copy(camera.position);
  updateFades();
}
function hitTree(ex, ez, dx, dz, dy, ay, umax, R, ylo, yhi) {
  const qa = dx * dx + dz * dz, qb = 2 * (ex * dx + ez * dz), qc = ex * ex + ez * ez - R * R;
  let u1, u2;
  if (qa < 1e-9) { if (qc > 0) return false; u1 = 0; u2 = umax; }
  else { const disc = qb * qb - 4 * qa * qc; if (disc < 0) return false; const sq = Math.sqrt(disc); u1 = (-qb - sq) / (2 * qa); u2 = (-qb + sq) / (2 * qa); }
  u1 = Math.max(0, u1); u2 = Math.min(umax, u2); if (u1 > u2) return false;
  const y1 = ay + u1 * dy, y2 = ay + u2 * dy; return Math.max(y1, y2) >= ylo && Math.min(y1, y2) <= yhi;
}
function scanBlockers(b, endGap, wantH, wantT) {
  const a = camera.position, dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len = Math.hypot(dx, dy, dz);
  if (len > 90) return;
  const end = Math.max(0, len - endGap), n = Math.max(1, Math.ceil(end / 0.5));
  for (let s = 0; s <= n; s++) {
    const t = s / n * end / len, x = a.x + dx * t, y = a.y + dy * t, z = a.z + dz * t;
    for (const [ox, oz] of OFFM) { const h = houseAt(x + ox, z + oz); if (h >= 0 && h !== Z.inside && y < houseTop[h] + 0.3) wantH.add(h); }
  }
  const minx = Math.min(a.x, b.x) - 8, maxx = Math.max(a.x, b.x) + 8, minz = Math.min(a.z, b.z) - 8, maxz = Math.max(a.z, b.z) + 8, umax = Math.max(0, len - 0.45) / len;
  for (let cx = Math.floor(minx / 20); cx <= Math.floor(maxx / 20); cx++) for (let cz = Math.floor(minz / 20); cz <= Math.floor(maxz / 20); cz++) {
    const list = treeCells.get(cx + ',' + cz); if (!list) continue;
    for (const k of list) {
      const t = treeInfo[k], ex = a.x - t.x, ez = a.z - t.z;
      if (hitTree(ex, ez, dx, dz, dy, a.y, umax, t.r + 0.4, t.y0 - 0.6, t.y1 + 0.5) || hitTree(ex, ez, dx, dz, dy, a.y, umax, 0.6, t.y, t.y0)) wantT.add(k);
    }
  }
}
const _v = new THREE.Vector3();
function updateFades() {
  const wantH = new Set(), wantT = new Set();
  scanBlockers(_v.set(P.x, P.y + PERSON / 2, P.z), 0.8, wantH, wantT);
  // canopies: also check across Randall's width (and a little ahead and behind), and across the targeted zombie, so a canopy that
  // overlaps either of them on screen fades to 30 percent even when the centre line misses it
  const wantHT = new Set(), lx = -Math.sin(cam.yawS), lz = Math.cos(cam.yawS), fx = Math.cos(cam.yawS), fz = Math.sin(cam.yawS);
  const targets = [[P.x, P.y, 0.6, P.z]];
  const lz_ = Z.lock >= 0 ? zombies[Z.lock] : null; if (lz_ && lz_.alive) targets.push([lz_.x, lz_.y, 0.6, lz_.z]);
  for (const [tx, ty, w, tz] of targets) for (const m of [-w, -w / 2, w / 2, w]) for (const k of [-0.3, 0, 0.3]) for (const hy of [0.5, 1.1, 1.75])
    scanBlockers(_v.set(tx + lx * m + fx * k, ty + hy, tz + lz * m + fz * k), 0.3, wantHT, wantT);
  for (const h of houseFaded) if (!wantH.has(h)) { setHouseFade(h, 0); houseFaded.delete(h); }
  for (const h of wantH) if (!houseFaded.has(h)) { setHouseFade(h, 1); houseFaded.add(h); }
  let ct = false;
  for (const k of fadedTrees) if (!wantT.has(k)) { fadeT.array[k] = 0; fadedTrees.delete(k); ct = true; }
  for (const k of wantT) if (!fadedTrees.has(k)) { fadeT.array[k] = 1; fadedTrees.add(k); ct = true; }
  if (ct) fadeT.needsUpdate = true;
}

// ---------- input: controller (Gamepad API), touch, keyboard and mouse ----------
const inp = {mx: 0, my: 0, fire: false, aim: false, src: 'touch'};
const keys = {}; let qEdge = {};
const edge = n => { qEdge[n] = true; };
addEventListener('keydown', e => {
  if (e.repeat) { if (/^(Arrow|Key[WASDF])/.test(e.code)) e.preventDefault(); return; }
  keys[e.code] = true; inp.src = 'keys';
  if (/^(Arrow|Space)/.test(e.code)) e.preventDefault();
  if (e.code === 'KeyR') edge('reload'); if (e.code === 'KeyE') edge('next'); if (e.code === 'KeyQ') edge('prev'); if (e.code === 'Space') edge('jump');
  if (e.code === 'Digit1') edge('g0'); if (e.code === 'Digit2') edge('g1'); if (e.code === 'Digit3') edge('g2');
  if (e.code === 'Escape' || e.code === 'KeyP') edge('pause'); if (e.code === 'Enter') edge('start');
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouseFire = mouseAim = false; touchFire = false; });
// touch stick (analog)
const stick = {x: 0, y: 0, id: null, el: $('stick'), knob: $('knob')};
function stickMove(cx, cy) {
  const r = stick.el.getBoundingClientRect(), R = r.width / 2;
  let dx = (cx - (r.left + R)) / (R * 0.75), dy = (cy - (r.top + R)) / (R * 0.75); const m = Math.hypot(dx, dy);
  if (m > 1) { dx /= m; dy /= m; }
  const dz = 0.12, mm = Math.min(1, m); if (mm < dz) { stick.x = stick.y = 0; } else { const k = (mm - dz) / (1 - dz) / (mm || 1); stick.x = dx * k * (m > 1 ? 1 : 1); stick.y = dy * k; }
  stick.knob.style.transform = 'translate(' + (dx * R * 0.55) + 'px,' + (dy * R * 0.55) + 'px)'; stick.el.classList.add('on'); inp.src = 'touch'; Z.touchStickT = Z.t;
}
function stickEnd() { stick.id = null; stick.x = stick.y = 0; stick.knob.style.transform = ''; stick.el.classList.remove('on'); }
stick.el.addEventListener('touchstart', e => { e.preventDefault(); const t = e.changedTouches[0]; stick.id = t.identifier; stickMove(t.clientX, t.clientY); }, {passive: false});
stick.el.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === stick.id) stickMove(t.clientX, t.clientY); }, {passive: false});
stick.el.addEventListener('touchend', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === stick.id) stickEnd(); }, {passive: false});
stick.el.addEventListener('touchcancel', stickEnd);
let stickMouse = false;
stick.el.addEventListener('mousedown', e => { stickMouse = true; stickMove(e.clientX, e.clientY); });
addEventListener('mousemove', e => { if (stickMouse) stickMove(e.clientX, e.clientY); });
addEventListener('mouseup', () => { if (stickMouse) { stickMouse = false; stickEnd(); } });
// drag anywhere on the view to aim and turn
let aimId = null, ax = 0, ay = 0, mouseFire = false, mouseAim = false, touchFire = false, mouseDrag = false;
function aimMove(dx, dy, k) { cam.yaw += dx * k; cam.pitch = Math.max(0.3, Math.min(1.1, cam.pitch + dy * k * 0.6)); Z.aimInputT = Z.t; }
canvas.addEventListener('touchstart', e => { e.preventDefault(); if (aimId === null) { const t = e.changedTouches[0]; aimId = t.identifier; ax = t.clientX; ay = t.clientY; inp.src = 'touch'; } }, {passive: false});
canvas.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) if (t.identifier === aimId) { aimMove(t.clientX - ax, t.clientY - ay, 3.6 / Math.max(innerWidth, innerHeight)); ax = t.clientX; ay = t.clientY; } }, {passive: false});
const aimEnd = e => { for (const t of e.changedTouches) if (t.identifier === aimId) aimId = null; };
canvas.addEventListener('touchend', aimEnd); canvas.addEventListener('touchcancel', aimEnd);
const finePointer = matchMedia('(pointer: fine)').matches && !('ontouchstart' in window);
canvas.addEventListener('mousedown', e => {
  inp.src = 'mouse';
  if (e.button === 2) { mouseAim = true; return; }
  if (e.button !== 0) return;
  mouseFire = true; mouseDrag = true; ax = e.clientX; ay = e.clientY;
  if (Z.state === 'play' && finePointer && !navigator.webdriver && document.pointerLockElement !== canvas && canvas.requestPointerLock) { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (err) {} }
});
addEventListener('mouseup', e => { if (e.button === 2) mouseAim = false; else { mouseFire = false; mouseDrag = false; } });
addEventListener('mousemove', e => {
  if (document.pointerLockElement === canvas) aimMove(e.movementX, e.movementY, 0.0026);
  else if (mouseDrag) { aimMove(e.clientX - ax, e.clientY - ay, 3.6 / Math.max(innerWidth, innerHeight)); ax = e.clientX; ay = e.clientY; }
});
function tapButton(el, down, up) {
  el.addEventListener('touchstart', e => { e.preventDefault(); el.classList.add('press'); inp.src = 'touch'; down(); }, {passive: false});
  const end = e => { if (e) e.preventDefault(); el.classList.remove('press'); if (up) up(); };
  el.addEventListener('touchend', end, {passive: false}); el.addEventListener('touchcancel', () => end());
  el.addEventListener('mousedown', e => { if (e.button === 0) { el.classList.add('press'); down(); } });
  el.addEventListener('mouseup', () => { el.classList.remove('press'); if (up) up(); }); el.addEventListener('mouseleave', () => { if (el.classList.contains('press')) { el.classList.remove('press'); if (up) up(); } });
}
tapButton($('bFire'), () => { touchFire = true; }, () => { touchFire = false; });
tapButton($('bReload'), () => edge('reload'));
tapButton($('bSwitch'), () => edge('next'));
tapButton($('bPause'), () => edge('pause'));
tapButton($('bMute'), () => { initAudio(); setMute(!muted); });
tapButton($('bStart'), () => startGame());
tapButton($('bResume'), () => setPaused(false));
tapButton($('bRestart'), () => startGame());
tapButton($('bRestart2'), () => startGame());
document.querySelectorAll('a.back').forEach(a => a.addEventListener('touchstart', e => { e.preventDefault(); location.href = a.href; }, {passive: false}));
// controller: standard mapping. Safari only reports a controller after a button is pressed.
let padPrev = [];
function onPadConnect(gp) {
  if (Z.padConnected && Z.padId === gp.id) return;
  Z.padConnected = true; Z.padId = gp.id; Z.padMapping = gp.mapping;
  const nm = (gp.id || 'Controller').replace(/\s*\(.*$/, '').slice(0, 40);
  $('padStatus').textContent = 'Controller connected: ' + nm; $('padStatus').classList.add('ok');
  toast('Controller connected', 2400);
}
addEventListener('gamepadconnected', e => onPadConnect(e.gamepad));
addEventListener('gamepaddisconnected', () => { Z.padConnected = false; Z.padId = ''; $('padStatus').textContent = 'Controller disconnected. Press any button to reconnect.'; $('padStatus').classList.remove('ok'); toast('Controller disconnected'); if (Z.state === 'play') setPaused(true); });
function pollPad() {
  let list = []; try { list = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) {}
  for (const g of list || []) if (g && g.connected !== false) { if (!Z.padConnected) onPadConnect(g); return g; }
  return null;
}
const dzone = (x, y, d) => { const m = Math.hypot(x, y); if (m < d) return [0, 0]; const k = Math.min(1, (m - d) / (1 - d)) / m; return [x * k, y * k]; };
function readInput(dt) {
  let mx = 0, my = 0, fire = touchFire || mouseFire || !!keys.KeyF, aim = mouseAim || !!keys.ShiftLeft || !!keys.ShiftRight;
  if (keys.KeyA) mx -= 1; if (keys.KeyD) mx += 1; if (keys.KeyW || keys.ArrowUp) my -= 1; if (keys.KeyS || keys.ArrowDown) my += 1;
  if (keys.ArrowLeft) cam.yaw -= 2.2 * dt; if (keys.ArrowRight) cam.yaw += 2.2 * dt;
  mx += stick.x; my += stick.y;
  const e = qEdge; qEdge = {};
  const gp = pollPad();
  if (gp) {
    const B = i => { const b = gp.buttons[i]; return !!b && (b.pressed || b.value > 0.35); }, ax_ = i => gp.axes[i] || 0;
    const now = gp.buttons.map((b, i) => B(i)), was = i => !!padPrev[i], pe = i => now[i] && !was(i);
    const [lx, ly] = dzone(ax_(0), ax_(1), 0.2), [rx, ry] = dzone(ax_(2), ax_(3), 0.18);
    let dx = lx, dy = ly; if (B(12)) dy -= 1; if (B(13)) dy += 1; if (B(14)) dx -= 1; if (B(15)) dx += 1;
    if (dx || dy || rx || ry || now.some(v => v)) inp.src = 'pad';
    mx += dx; my += dy;
    if (rx || ry) { cam.yaw += Math.sign(rx) * rx * rx * 3.0 * dt; cam.pitch = Math.max(0.3, Math.min(1.1, cam.pitch + ry * 1.1 * dt)); Z.aimInputT = Z.t; Z.padRightT = Z.t; }
    if (B(7) || B(1)) fire = true; if (B(6)) aim = true;
    if (pe(2)) e.reload = true; if (pe(3) || pe(5)) e.next = true; if (pe(4)) e.prev = true; if (pe(0)) { e.jump = true; e.start = true; } if (pe(9)) e.pause = true;
    if (Z.state !== 'play' && now.some((v, i) => v && !was(i))) e.anyPad = true;
    padPrev = now; Z.padFrame = {lx, ly, rx, ry, fire: B(7) || B(1)};
  }
  const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
  inp.mx = mx; inp.my = my; inp.fire = fire; inp.aim = aim;
  return e;
}

// ---------- game flow ----------
const WAVES = [2, 3, 3];
Z.waves = WAVES;
function toast(msg, ms = 2600) { const d = $('toast'); d.textContent = msg; d.classList.remove('hidden'); Z.toastText = msg; toastT = performance.now() + ms; }
let toastT = 0;
function resetPlayer() {
  P.x = S.start[0]; P.z = S.start[1]; P.y = yAt(P.x, P.z); P.hp = 100; P.gun = 0; P.mag = GUNS.map(g => g.mag); P.res = GUNS.map(g => g.reserve);
  P.reloading = false; P.nextFire = 0; P.jy = P.jv = 0; P.hurtT = 0;
  const hc = S.houses[S.home_house]; cam.yaw = cam.yawS = Math.atan2((hc[1] + hc[3] / 2) - P.z, (hc[0] + hc[2] / 2) - P.x) + Math.PI;   // facing away from the house, toward the street
  cam.pitch = PITCH0; setInside(insideAt(P.x, P.z));
}
function startGame() {
  initAudio(); setMute(muted);
  resetPlayer();
  for (const zb of zombies) { zb.active = zb.alive = false; zb.g.visible = false; }
  for (const p of pickups) { p.taken = false; p.g.visible = true; }
  Z.wave = 0; Z.spawned = 0; Z.kills = 0; Z.nextWaveT = Z.t + 1.2; Z.waveLive = false; Z.fired = 0; Z.hits = 0;
  for (const id of ['start', 'pause', 'end']) $(id).classList.add('hidden');
  Z.state = 'play'; bfs(P.x, P.z); updateCamera(0, true); shadowDirty = true;
  toast('Wave 1 is coming. Find the zombies and stop them.', 3000);
}
function setPaused(on) {
  if (on && Z.state === 'play') { Z.state = 'pause'; $('pause').classList.remove('hidden'); touchFire = mouseFire = false; if (document.exitPointerLock && document.pointerLockElement) document.exitPointerLock(); }
  else if (!on && Z.state === 'pause') { Z.state = 'play'; $('pause').classList.add('hidden'); initAudio(); }
}
function endGame(won) {
  Z.state = won ? 'win' : 'over'; touchFire = mouseFire = false;
  $('endTitle').textContent = won ? 'Area 1 is clear' : 'Game over';
  $('endText').textContent = won ? 'You stopped all ' + Z.kills + ' zombies. Nice shooting.' : 'The zombies got you. You stopped ' + Z.kills + ' of 8.';
  $('end').classList.remove('hidden'); if (document.exitPointerLock && document.pointerLockElement) document.exitPointerLock();
}
document.addEventListener('visibilitychange', () => { if (document.hidden) setPaused(true); });
function spawnSpot() {
  for (let tries = 0; tries < 200; tries++) {
    const a = Math.random() * Math.PI * 2, r = 18 + Math.random() * 14, x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
    if (x < 3 || z < 3 || x > SIZE - 3 || z > SIZE - 3 || !free(x, z, 0.45) || insideAt(x, z) >= 0 || !reachable(x, z)) continue;
    if (zombies.some(o => o.active && Math.hypot(o.x - x, o.z - z) < 3)) continue;
    return [x, z];
  }
  return null;
}
function spawnZombie() {
  const zb = zombies.find(o => !o.active); if (!zb) return null;
  const s = spawnSpot(); if (!s) return null;
  zb.x = s[0]; zb.z = s[1]; zb.y = yAt(zb.x, zb.z); zb.hp = 100; zb.alive = zb.active = true; zb.dieT = 0; zb.flashT = 0; zb.atkT = 0.6; zb.stuckT = 0;
  zb.speed = 1.35 + Math.random() * 0.35; zb.yaw = Math.atan2(P.z - zb.z, P.x - zb.x); zb.body.rotation.set(0, 0, 0); zb.body.position.set(0, 0, 0); zb.g.scale.setScalar(1);
  zb.groanT = 1 + Math.random() * 3; zb.g.visible = true; for (const m of zb.mats) m.emissive.setRGB(0, 0, 0);
  return zb;
}
function updateWaves() {
  if (!Z.waveLive && Z.t >= Z.nextWaveT) {
    if (Z.wave >= WAVES.length) return;
    let n = 0; for (let k = 0; k < WAVES[Z.wave]; k++) if (spawnZombie()) n++;
    Z.spawned += n; Z.waveLive = true; sfx('wave');
    toast('Wave ' + (Z.wave + 1) + ' of ' + WAVES.length + ': ' + n + ' zombie' + (n === 1 ? '' : 's'), 2400);
  }
  if (Z.waveLive && !zombies.some(o => o.alive)) {
    Z.waveLive = false; Z.wave++;
    if (Z.wave >= WAVES.length) { setTimeout(() => { if (Z.state === 'play') endGame(true); }, 1200); Z.nextWaveT = 1e9; }
    else { Z.nextWaveT = Z.t + 3.5; toast('Wave ' + Z.wave + ' cleared. More are coming.', 2600); }
  }
}

// ---------- shooting ----------
function aimLock() {
  const cone = inp.src === 'touch' ? 0.38 : inp.src === 'pad' ? 0.3 : 0.12, g = GUNS[P.gun];
  let best = -1, bs = 1e9;
  for (const zb of zombies) {
    if (!zb.alive) continue;
    const dx = zb.x - P.x, dz = zb.z - P.z, d = Math.hypot(dx, dz); if (d > g.range || d < 0.2) continue;
    const a = Math.abs(angDiff(cam.yaw, Math.atan2(dz, dx))); if (a > cone) continue;
    if (!losShot(P.x, P.z, zb.x, zb.z)) continue;
    const s = a * 8 + d * 0.15; if (s < bs) { bs = s; best = zb.k; }
  }
  return best;
}
function rayHit(ang, range) {
  const dx = Math.cos(ang), dz = Math.sin(ang); let tz = range, hit = null;
  for (const zb of zombies) {
    if (!zb.alive) continue;
    const rx = zb.x - P.x, rz = zb.z - P.z, t = rx * dx + rz * dz; if (t < 0 || t > range) continue;
    const pd = Math.abs(rx * dz - rz * dx), R = 0.42; if (pd > R) continue;
    const th = t - Math.sqrt(R * R - pd * pd); if (th < tz) { tz = th; hit = zb; }
  }
  for (let s = 0.4; s < tz; s += 0.12) if (collAt(P.x + dx * s, P.z + dz * s) === 1) return {t: s, zb: null};
  return {t: tz, zb: hit};
}
function shoot() {
  const g = GUNS[P.gun]; P.mag[P.gun]--; P.nextFire = Z.t + g.rate; P.lastShot = Z.t; Z.fired++;
  sfx(g.snd);
  const lockZ = Z.lock >= 0 ? zombies[Z.lock] : null;
  const base = lockZ ? Math.atan2(lockZ.z - P.z, lockZ.x - P.x) : cam.yaw, sp = g.spread * Math.PI / 180 * (inp.aim ? 0.5 : 1);
  const dmg = new Map(); let anyHit = false;
  const fx = Math.cos(base), fz = Math.sin(base), mx = P.x + fx * (0.35 + g.len) - Math.sin(base) * 0.28, mz = P.z + fz * (0.35 + g.len) + Math.cos(base) * 0.28, my = P.y + P.jy + 1.05;
  for (let k = 0; k < g.pellets; k++) {
    const ang = base + (Math.random() * 2 - 1) * sp, r = rayHit(ang, g.range);
    if (r.zb) { dmg.set(r.zb, (dmg.get(r.zb) || 0) + g.dmg); anyHit = true; }
    if (k < 4) tracer(mx, my, mz, P.x + Math.cos(ang) * r.t, r.zb ? r.zb.y + 1.2 : my, P.z + Math.sin(ang) * r.t);
  }
  flash.position.set(mx + fx * 0.15, my, mz + fz * 0.15); flash.material.rotation = Math.random() * 3; flash.visible = true; flash.userData.until = Z.t + 0.05;
  let killed = false;
  for (const [zb, d] of dmg) {
    zb.hp -= d; zb.flashT = 0.09; Z.hits++;
    const kx = zb.x - P.x, kz = zb.z - P.z, kl = Math.hypot(kx, kz) || 1; moveCircle(zb, kx / kl * Math.min(0.5, d / 90), kz / kl * Math.min(0.5, d / 90), ZR);   // small knockback
    if (zb.hp <= 0) { killZombie(zb); killed = true; }
  }
  if (anyHit) { hitMark(killed); sfx(killed ? 'kill' : 'hit'); }
}
function killZombie(zb) { zb.alive = false; zb.hp = 0; zb.dieT = 0; Z.kills++; zb.bg.visible = zb.fg.visible = false; }
let hitT = 0;
function hitMark(kill) { const h = $('hitmark'); h.classList.toggle('kill', kill); h.style.opacity = '1'; hitT = performance.now() + (kill ? 260 : 120); }
function startReload() {
  const g = GUNS[P.gun]; if (P.reloading || P.mag[P.gun] >= g.mag || P.res[P.gun] <= 0) return false;
  P.reloading = true; P.reloadEnd = Z.t + g.reload; sfx('reload'); return true;
}
function switchGun(i) {
  i = ((i % GUNS.length) + GUNS.length) % GUNS.length; if (i === P.gun) return;
  P.gun = i; P.reloading = false; P.nextFire = Math.max(P.nextFire, Z.t + 0.2); sfx('switch'); toast(GUNS[i].name, 900);
}
function hurtPlayer(d) {
  if (Z.debug.god) d = 0;
  P.hp = Math.max(0, P.hp - d); P.hurtT = 0.35; sfx('hurt'); $('hurt').style.opacity = '1';
  if (P.hp <= 0) endGame(false);
}

// ---------- update ----------
let bfsT = 0;
function update(dt) {
  const e = readInput(dt);
  if (Z.state !== 'play') {
    if (Z.state === 'start' && (e.start || e.anyPad && e.pause)) startGame();
    else if (Z.state === 'pause' && (e.pause || e.start)) setPaused(false);
    else if ((Z.state === 'over' || Z.state === 'win') && e.start) startGame();
    return;
  }
  if (e.pause) { setPaused(true); return; }
  Z.t += dt;
  // steering help: on touch or a D-pad-only controller, pushing the stick sideways also swings the view
  if ((inp.src === 'touch' || (inp.src === 'pad' && Z.t - (Z.padRightT || -9) > 1.5)) && Z.t - (Z.aimInputT || -9) > 0.6 && Math.abs(inp.mx) > 0.3 && inp.my < 0.5)
    cam.yaw += inp.mx * 1.25 * dt;
  // move, relative to the camera
  const fx = Math.cos(cam.yawS), fz = Math.sin(cam.yawS), m = Math.hypot(inp.mx, inp.my);
  if (m > 0.01) {
    const sp = WALK * (inp.aim ? 0.6 : 1), dx = (fx * -inp.my - fz * inp.mx) * sp * dt, dz = (fz * -inp.my + fx * inp.mx) * sp * dt;
    moveCircle(P, dx, dz, PR); P.moving = true; P.t += dt * Math.min(1, m * 1.4);
    P.dir = Math.abs(inp.mx) > Math.abs(inp.my) ? (inp.mx > 0 ? 'right' : 'left') : (inp.my > 0 ? 'down' : 'up');
  } else { P.moving = false; P.t += dt; }
  if (Z.t - P.lastShot < 0.6 || inp.aim) P.dir = 'up';   // shooting: face away from the camera, down the sights
  if (e.jump && P.jy === 0) P.jv = 4.2;
  if (P.jv || P.jy) { P.jy += P.jv * dt; P.jv -= 13 * dt; if (P.jy <= 0) { P.jy = 0; P.jv = 0; } }
  P.y = yAt(P.x, P.z); setInside(insideAt(P.x, P.z));
  if (P.hurtT > 0) P.hurtT = Math.max(0, P.hurtT - dt);
  // guns
  if (e.g0) switchGun(0); if (e.g1) switchGun(1); if (e.g2) switchGun(2);
  if (e.next) switchGun(P.gun + 1); if (e.prev) switchGun(P.gun - 1);
  if (e.reload) startReload();
  if (P.reloading && Z.t >= P.reloadEnd) {
    const g = GUNS[P.gun], take = Math.min(g.mag - P.mag[P.gun], P.res[P.gun]); P.mag[P.gun] += take; P.res[P.gun] -= take; P.reloading = false; Z.reloads = (Z.reloads || 0) + 1;
  }
  Z.lock = aimLock();
  if (inp.fire && !P.reloading && Z.t >= P.nextFire) {
    if (P.mag[P.gun] > 0) shoot();
    else if (!startReload() && Z.t > P.emptyT) { sfx('empty'); P.emptyT = Z.t + 0.6; toast('Out of ' + GUNS[P.gun].name.toLowerCase() + ' ammo. Switch guns or find an ammo box.', 1800); }
  }
  // pickups
  for (const p of pickups) {
    if (p.taken || Math.hypot(p.x - P.x, p.z - P.z) > 0.95) continue;
    if (p.type === 'health') { if (P.hp >= 100) continue; P.hp = Math.min(100, P.hp + 40); toast('Health +40', 1500); }
    else { P.res[1] += 12; P.res[2] += 60; toast('Ammo: +12 shotgun, +60 rifle', 1800); }
    p.taken = true; p.g.visible = false; sfx('pickup'); Z.pickups = (Z.pickups || 0) + 1;
  }
  // zombies
  bfsT -= dt; if (bfsT <= 0) { bfs(P.x, P.z); bfsT = 0.35; }
  updateZombies(dt);
  updateWaves();
}
function updateZombies(dt) {
  for (const zb of zombies) {
    if (!zb.active) continue;
    if (!zb.alive) {   // cartoon fall-over, then a puff of dust
      zb.dieT += dt; zb.body.rotation.x = -Math.min(1, zb.dieT / 0.45) * Math.PI / 2 * 0.95; zb.body.position.y = Math.min(1, zb.dieT / 0.45) * 0.12;
      if (zb.dieT > 1.0 && !zb.puffed) { zb.puffed = true; puff(zb.x, zb.y, zb.z); }
      if (zb.dieT > 1.0) zb.g.scale.setScalar(Math.max(0.01, 1 - (zb.dieT - 1.0) * 4));
      if (zb.dieT > 1.3) { zb.active = false; zb.g.visible = false; zb.puffed = false; }
      continue;
    }
    const dx = P.x - zb.x, dz = P.z - zb.z, d = Math.hypot(dx, dz);
    let tx = P.x, tz = P.z;
    if (!(d < 24 && losNav(zb.x, zb.z, P.x, P.z))) { const n = flowNext(zb.x, zb.z); if (n) { tx = n[0]; tz = n[1]; } }
    let vx = tx - zb.x, vz = tz - zb.z; const vl = Math.hypot(vx, vz) || 1; vx /= vl; vz /= vl;
    for (const o of zombies) {   // keep a little space between zombies
      if (o === zb || !o.alive) continue; const ox = zb.x - o.x, oz = zb.z - o.z, od = Math.hypot(ox, oz);
      if (od < 0.9 && od > 0.001) { vx += ox / od * (0.9 - od) * 1.6; vz += oz / od * (0.9 - od) * 1.6; }
    }
    const sp = (d < 4 ? 2.0 : zb.speed) * (Z.debug.freeze ? 0 : 1);
    if (d > 0.8 && sp > 0) {
      const mv = moveCircle(zb, vx * sp * dt, vz * sp * dt, ZR);
      zb.stuckT = mv < sp * dt * 0.25 ? zb.stuckT + dt : 0;
      if (zb.stuckT > 1.2) { const a = Math.random() * Math.PI * 2; moveCircle(zb, Math.cos(a) * 0.4, Math.sin(a) * 0.4, ZR); zb.stuckT = 0; }
      zb.phase += dt * sp * 3.2;
    }
    zb.yaw += angDiff(zb.yaw, Math.atan2(d > 0.8 ? vz : dz, d > 0.8 ? vx : dx)) * Math.min(1, dt * 6);
    zb.y = yAt(zb.x, zb.z);
    if (d < 1.05 && Math.abs(zb.y - P.y) < 0.9 && !Z.debug.freeze) { zb.atkT -= dt; zb.lunge = Math.min(1, zb.lunge + dt * 4); if (zb.atkT <= 0) { hurtPlayer(12); zb.atkT = 1.1; } }
    else { zb.atkT = Math.max(zb.atkT, 0.45); zb.lunge = Math.max(0, zb.lunge - dt * 3); }
    if (zb.flashT > 0) zb.flashT -= dt;
    zb.groanT -= dt; if (zb.groanT <= 0) { zb.groanT = 3 + Math.random() * 4; if (d < 30) sfx('groan', Math.max(0.15, 1 - d / 30)); }
  }
}
function renderActors() {
  const rows = {down: 1, up: 2, left: 3, right: 4};
  if (P.moving) setFrame(rows[P.dir], Math.floor(P.t * 8) % 4);
  else if (P.dir === 'down') setFrame(0, Math.floor(P.t * 1.5) % 2); else setFrame(rows[P.dir], 0);
  walker.position.set(P.x, P.y + P.jy, P.z); pShadow.position.set(P.x, P.y + 0.06, P.z);
  const lockZ = Z.lock >= 0 ? zombies[Z.lock] : null, ang = lockZ ? Math.atan2(lockZ.z - P.z, lockZ.x - P.x) : cam.yaw, g = GUNS[P.gun];
  gunMesh.position.set(P.x + Math.cos(ang) * 0.35 - Math.sin(ang) * 0.28, P.y + P.jy + 1.05, P.z + Math.sin(ang) * 0.35 + Math.cos(ang) * 0.28);
  gunMesh.rotation.set(0, -ang, 0); gunMesh.scale.set(g.len, P.gun === 1 ? 1.4 : 1, 1);
  for (const zb of zombies) {
    if (!zb.active) continue;
    zb.g.position.set(zb.x, zb.y, zb.z); zb.g.rotation.y = Math.PI / 2 - zb.yaw;
    if (zb.alive) {
      const s = Math.sin(zb.phase), sway = Math.sin(zb.phase * 0.5) * 0.12;
      zb.legL.rotation.x = s * 0.45; zb.legR.rotation.x = -s * 0.45; zb.body.rotation.z = Math.sin(zb.phase) * 0.06;
      zb.armL.rotation.x = -1.35 + sway - zb.lunge * 0.35 * Math.sin(Z.t * 12); zb.armR.rotation.x = -1.35 - sway - zb.lunge * 0.35 * Math.cos(Z.t * 12);
      const f = zb.flashT > 0 ? 0.65 : 0; for (const m of zb.mats) m.emissive.setRGB(f, f, f);
      const show = zb.hp < 100; zb.bg.visible = zb.fg.visible = show;
      if (show) { const fr = Math.max(0.02, zb.hp / 100); zb.fg.scale.x = 0.76 * fr; zb.fg.center.x = 0.5 / fr; zb.fg.material.color.setHex(fr > 0.5 ? 0x5ad35a : fr > 0.25 ? 0xf2b544 : 0xe04646); }
    } else for (const m of zb.mats) m.emissive.setRGB(0, 0, 0);
  }
  for (const p of pickups) if (!p.taken) { p.g.rotation.y += 0.03; p.g.position.y = p.y + 0.45 + Math.sin(performance.now() / 300 + p.x) * 0.06; }
}

// ---------- HUD ----------
const _p = new THREE.Vector3(); let hudKey = '';
function updateHud() {
  const nowMs = performance.now();
  if (nowMs > toastT) $('toast').classList.add('hidden');
  if (nowMs > hitT) $('hitmark').style.opacity = '0';
  $('hurt').style.opacity = String(Math.min(1, P.hurtT * 3));
  const playing = Z.state === 'play', ret = $('reticle'), hm = $('hitmark');
  ret.style.display = playing ? 'block' : 'none';
  if (playing) {
    const lockZ = Z.lock >= 0 ? zombies[Z.lock] : null;
    if (lockZ) _p.set(lockZ.x, lockZ.y + 1.25, lockZ.z); else _p.set(P.x + Math.cos(cam.yaw) * 12, P.y + 1.2, P.z + Math.sin(cam.yaw) * 12);
    _p.project(camera);
    const sx = (_p.x + 1) / 2 * innerWidth, sy = (1 - _p.y) / 2 * innerHeight;
    ret.style.transform = hm.style.transform = 'translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px)'; ret.classList.toggle('lock', !!lockZ);
    Z.reticle = {x: sx, y: sy, lock: !!lockZ};
  }
  const g = GUNS[P.gun], alive = zombies.filter(o => o.alive).length;
  const key = [P.hp, P.gun, P.mag[P.gun], P.res[P.gun], P.reloading, Z.wave, alive, Z.state].join('|');
  if (key === hudKey) return; hudKey = key;
  $('hpFill').style.width = P.hp + '%'; $('hpFill').classList.toggle('low', P.hp <= 30); $('hpTxt').textContent = String(Math.ceil(P.hp));
  $('gunName').textContent = g.name;
  $('ammo').textContent = P.reloading ? 'Reloading...' : P.mag[P.gun] + ' / ' + (P.res[P.gun] === Infinity ? '\u221e' : P.res[P.gun]);
  $('wave').textContent = 'Wave ' + Math.min(WAVES.length, Z.wave + 1) + ' of ' + WAVES.length + '  |  Zombies ' + alive;
}

// ---------- layout ----------
function layout() {
  const W = innerWidth, H = innerHeight, s = Math.min(W, H);
  const padS = Math.round(Math.max(112, Math.min(170, s * 0.3))), btn = Math.round(Math.max(50, Math.min(60, s * 0.11))), big = Math.round(Math.max(84, Math.min(116, s * 0.2)));
  const R = document.documentElement.style; R.setProperty('--pad', padS + 'px'); R.setProperty('--btn', btn + 'px'); R.setProperty('--big', big + 'px');
  renderer.setSize(W, H, false); camera.aspect = W / H; camera.setViewOffset(W, H, 0, -Math.round(H * 0.12), W, H);
}
addEventListener('resize', layout);
addEventListener('orientationchange', () => setTimeout(layout, 200));

// ---------- quality guard (as on the 3D page) ----------
let slowN = 0, seenN = 0;
function adaptQuality(ms) {
  if (Z.pixelRatio <= 1 || seenN > 400) return;
  seenN++; if (seenN < 30) return;
  slowN = ms > 24 ? slowN + 1 : Math.max(0, slowN - 1);
  if (slowN > 45) { Z.pixelRatio = 1; renderer.setPixelRatio(1); layout(); Z.droppedTo1x = true; }
}
let last = performance.now();
function loop(t) {
  const raw = (t - last) / 1000, dt = Math.min(0.1, Math.max(0, raw)); last = t;
  try {
    update(dt); renderActors(); updateCamera(dt); updateShadow(); updateEffects(dt); updateHud(); renderer.render(scene, camera);
    adaptQuality(raw * 1000);
    Z.tris = renderer.info.render.triangles; Z.calls = renderer.info.render.calls; Z.trisMax = Math.max(Z.trisMax || 0, Z.tris);
  } catch (e) { Z.errors.push(String(e && e.stack || e)); throw e; }
  requestAnimationFrame(loop);
}

// ---------- test hooks (read-only views plus a few helpers the automated tests use) ----------
Z.zombies = zombies; Z.guns = GUNS; Z.pickupsList = pickups; Z.cam = cam;
Z.houses = () => [...ENTER.values()].map(E => ({hi: E.hi, home: E.hi === S.home_house, rect: [E.x0, E.z0, E.x1, E.z1], face: E.face, door: E.door, floor: E.floor, raised: E.raised, layout: E.layout, U: E.U, D: E.D, cutVisible: E.cut.visible, roofVisible: E.full.visible, tris: E.tris}));
Z.homeIndex = () => S.home_house;
Z.debug.teleport = (x, z, yaw) => { P.x = x; P.z = z; P.y = yAt(x, z); if (yaw !== undefined) cam.yaw = cam.yawS = yaw; setInside(insideAt(x, z)); updateCamera(0, true); bfs(P.x, P.z); };
Z.debug.placeZombieAhead = (k, dist, side = 0) => {   // put zombie k on open ground in front of Randall
  const zb = zombies[k]; if (!zb.active) { const s = zombies.indexOf(spawnZombie()); if (s < 0) return null; return Z.debug.placeZombieAhead(s, dist, side); }
  const a = cam.yaw + side, x = P.x + Math.cos(a) * dist, z = P.z + Math.sin(a) * dist; if (!free(x, z, ZR)) return null;
  zb.x = x; zb.z = z; zb.y = yAt(x, z); zb.yaw = a + Math.PI; return k;
};
Z.debug.free = (x, z) => free(x, z, PR);
Z.debug.yAt = yAt;
Z.debug.losShot = losShot;

// ---------- start ----------
Promise.all([getJSON('../3d/data/scene.json'), loadTex('../3d/data/ground.png'), loadTex('../img/randall_sheet.png')]).then(([sc, ground, sheet]) => {
  S = Z.scene = sc; SIZE = sc.meta.size_m; TM = sc.meta.tile_m; NT = sc.meta.tiles; TN = sc.terrain.n; TSTEP = sc.terrain.step;
  H0 = new Float32Array(sc.terrain.cm.length); for (let k = 0; k < H0.length; k++) H0[k] = sc.terrain.cm[k] / 100;
  solid = sc.solid; grid = sc.grid;
  buildTerrain(ground); buildHouseTiles(); buildGrid();
  // walk-in houses: Randall's house plus the four nearest real houses (garages and sheds under 75 square metres are skipped)
  const hh = sc.houses[sc.home_house], hcx = hh[0] + hh[2] / 2, hcz = hh[1] + hh[3] / 2;
  const near = sc.houses.map((h, i) => [i, Math.hypot(h[0] + h[2] / 2 - hcx, h[1] + h[3] / 2 - hcz), h[2] * h[3]]).filter(r => r[0] !== sc.home_house && r[2] >= 75).sort((a, b) => a[1] - b[1]).slice(0, 4);
  for (const hi of [sc.home_house, ...near.map(r => r[0])]) buildEnterable(hi);
  buildHouses(); buildNav(); buildTrees(); buildWalker(sheet); buildPickups();
  for (let k = 0; k < MAXZ; k++) zombies.push(makeZombie(k));
  resetPlayer(); layout(); updateCamera(1, true); updateShadow(); setMute(muted);
  $('loadMsg').classList.add('hidden');
  Z.ready = true; Z.state = 'start';
  requestAnimationFrame(loop);
}).catch(e => { Z.errors.push(String(e && e.stack || e)); $('loadMsg').textContent = 'Could not load Area 1: ' + e.message; });
