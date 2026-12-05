
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Water } from 'three/addons/objects/Water.js';

{ const P = GLTFLoader.prototype.parse; GLTFLoader.prototype.parse = function (data, path, onLoad, onError) { let done = false;
  const t = setTimeout(() => { if (done) return; done = true; console.warn('model load timed out'); window.__slowModels = (window.__slowModels || 0) + 1; if (onError) onError(new Error('timeout')); }, 25000);
  return P.call(this, data, path, (g) => { if (done) return; done = true; clearTimeout(t); onLoad(g); }, (e) => { if (done) return; done = true; clearTimeout(t); if (onError) onError(e); }); }; }

const D = JSON.parse(document.getElementById('data').textContent);
const $ = (id) => document.getElementById(id);
// Blender (x, y, z-up) -> three (x, z, -y)
const B = (x, y, z = 0) => new THREE.Vector3(x, z, -y);

// ---------- height field ----------
const HM = D.hm, G = HM.grid, HV = HM.h;
function heightAt(X, Z) {
  const G_ = window.__grade; if (G_ && G_.on) { const g = gradeAt(X, Z); if (g !== null) return g; }
  return terrainAt(X, Z);
}
function terrainAt(X, Z) {
  const x = X, y = -Z;
  const fi = (x - HM.x0) / (HM.x1 - HM.x0) * G, fj = (y - HM.y0) / (HM.y1 - HM.y0) * G;
  const i = Math.max(0, Math.min(G - 1, Math.floor(fi))), j = Math.max(0, Math.min(G - 1, Math.floor(fj)));
  const a = Math.min(1, Math.max(0, fi - i)), b = Math.min(1, Math.max(0, fj - j));
  const r = G + 1, h = (k, l) => HV[l * r + k];
  return a >= b ? h(i, j) + (h(i + 1, j) - h(i, j)) * a + (h(i + 1, j + 1) - h(i + 1, j)) * b : h(i, j) + (h(i, j + 1) - h(i, j)) * b + (h(i + 1, j + 1) - h(i, j + 1)) * a;
}
const inBounds = (X, Z) => X > HM.x0 + 20 && X < HM.x1 - 20 && -Z > HM.y0 + 20 && -Z < HM.y1 - 20;

// ---------- spatial grids: buildings + roads ----------
const CELL = 25, key = (cx, cz) => cx * 100003 + cz;
const bGrid = new Map(), rGrid = new Map();
const polys = D.buildings.map((b) => { const p = []; for (let k = 0; k < b[0].length; k += 2) p.push([b[0][k], -b[0][k + 1]]); return p; });
polys.forEach((p, idx) => {
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
    const k = key(cx, cz); if (!bGrid.has(k)) bGrid.set(k, []); bGrid.get(k).push(idx);
  }
});
const roads = D.roads.map((r) => { const p = []; for (let k = 0; k < r.p.length; k += 2) p.push([r.p[k], -r.p[k + 1]]); return { n: r.n, k: r.k, w: r.w, p }; });
roads.forEach((r, ri) => {
  for (let s = 0; s < r.p.length - 1; s++) {
    const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1];
    const len = Math.hypot(bx - ax, bz - az), steps = Math.ceil(len / 10) + 1;
    const seen = new Set();
    for (let t = 0; t <= steps; t++) {
      const x = ax + (bx - ax) * t / steps, z = az + (bz - az) * t / steps;
      const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
      if (seen.has(k)) continue; seen.add(k);
      if (!rGrid.has(k)) rGrid.set(k, []); rGrid.get(k).push([ri, s]);
    }
  }
});
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
  let t = ((px - ax) * dx + (pz - az) * dz) / l2; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
function hitsBuilding(x, z, r) {
  const list = bGrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))); if (!list) return false;
  for (const idx of list) {
    const p = polys[idx]; let inside = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, zi] = p[i], [xj, zj] = p[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
      if (segDist(x, z, xi, zi, xj, zj) < r) return true;
    }
    if (inside) return true;
  }
  return false;
}
function nearestRoad(x, z) {
  let best = null, bd = 1e9;
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    const list = rGrid.get(key(Math.floor(x / CELL) + dx, Math.floor(z / CELL) + dz)); if (!list) continue;
    for (const [ri, s] of list) {
      const r = roads[ri], [ax, az] = r.p[s], [bx, bz] = r.p[s + 1];
      const d = segDist(x, z, ax, az, bx, bz);
      if (d < bd) { bd = d; best = r; }
    }
  }
  return { road: best, d: bd };
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
const __mob = matchMedia('(pointer: coarse)').matches; window.__fpsCap = __mob ? 30 : 0; renderer.setPixelRatio(Math.min(devicePixelRatio, __mob ? 1 : 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.85;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 45000);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const sky = new Sky(); sky.scale.setScalar(20000); scene.add(sky);
const su = sky.material.uniforms; su.turbidity.value = 6; su.rayleigh.value = 1.4; su.mieCoefficient.value = 0.006; su.mieDirectionalG.value = 0.85;
const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(130));
su.sunPosition.value.copy(sunDir);
scene.fog = new THREE.Fog(0xcfe3ea, 250, 2200);
const hemi = new THREE.HemisphereLight(0xdbefff, 0x6a7a4a, 1.3); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 3.2); sun.castShadow = true;
sun.shadow.mapSize.set(__mob ? 1024 : 4096, __mob ? 1024 : 4096); const sc = sun.shadow.camera; sc.left = sc.bottom = -85; sc.right = sc.top = 85; sc.near = 1; sc.far = 800;
sun.shadow.bias = -0.0005; scene.add(sun, sun.target);

// sea
const seaMat = new THREE.MeshStandardMaterial({ color: 0x0c6f7d, roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.93 });
const sea = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000, 1, 1), seaMat); sea.rotation.x = -Math.PI / 2; sea.position.y = 0.05; scene.add(sea);

// ---------- facade textures (generated) ----------
function facade(lit) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 512; const g = c.getContext('2d');
  // top half = upper floor (windows), bottom half = ground-floor shop
  g.fillStyle = lit ? '#000' : '#fff'; g.fillRect(0, 0, 256, 512);
  if (!lit) { g.fillStyle = 'rgba(0,0,0,.06)'; for (let i = 0; i < 900; i++) g.fillRect(Math.random() * 256, Math.random() * 512, 2, 2); }
  for (const wx of [28, 148]) {
    if (!lit) { g.fillStyle = '#d9d4c7'; g.fillRect(wx - 8, 56, 96, 150); g.fillStyle = '#6b6f73'; g.fillRect(wx - 12, 48, 104, 10); }
    g.fillStyle = lit ? (Math.random() < 0.6 ? '#ffcf87' : '#000') : '#2d3b44'; g.fillRect(wx, 64, 80, 130);
    if (!lit) { g.fillStyle = '#c9c4b5'; g.fillRect(wx + 38, 64, 4, 130); g.fillRect(wx, 126, 80, 4); for (let b = 0; b < 6; b++) g.fillRect(wx + b * 14, 64, 2, 130); }
  }
  if (!lit) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 246, 256, 10); }
  // shop: signboard + open shutter with goods / closed shutter
  const signCols = ['#c1121f', '#1d3557', '#2a9d8f', '#e9c46a', '#6a4c93'];
  g.fillStyle = lit ? '#ffffff' : signCols[Math.floor(Math.random() * signCols.length)]; g.fillRect(10, 270, 236, 50);
  if (!lit) { g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.fillText('STORES', 70, 306); }
  if (lit) { g.fillStyle = '#ffd59a'; g.fillRect(20, 336, 216, 170); }
  else {
    g.fillStyle = '#3a2e25'; g.fillRect(20, 336, 216, 170);
    for (let i = 0; i < 40; i++) { g.fillStyle = `hsl(${Math.random() * 360},55%,${40 + Math.random() * 30}%)`; g.fillRect(30 + Math.random() * 190, 380 + Math.random() * 110, 14, 18); }
    g.fillStyle = '#8d939a'; g.fillRect(20, 336, 216, 34); g.fillStyle = '#6d737a'; for (let y = 338; y < 370; y += 6) g.fillRect(20, y, 216, 2);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
const facadeTex = facade(false), facadeLit = facade(true);
const wallMats = [];

// ---------- load the Blender map (embedded GLB) ----------
setTimeout(() => { try { buildWorld(); start(); } catch (e) { console.error(e); $('loadmsg').textContent = 'Could not build the map: ' + e; } }, 30);
let roadMat = null;

// ---------- vegetation + tanks (instanced) ----------
function buildInstances() {
  const dummy = new THREE.Object3D();
  const palmTrunk = new THREE.CylinderGeometry(0.18, 0.3, 11, 6); palmTrunk.translate(0, 5.5, 0);
  const fronds = []; for (let k = 0; k < 9; k++) { const f = new THREE.PlaneGeometry(1.2, 5, 1, 3); const pos = f.attributes.position; for (let i = 0; i < pos.count; i++) { const y = pos.getY(i) + 2.5; pos.setY(i, y); pos.setZ(i, -0.06 * y * y); } f.rotateX(-1.2); f.rotateY(k / 9 * Math.PI * 2); f.translate(0, 10.8, 0); fronds.push(f); }
  const palmLeaves = mergeGeometries(fronds); palmLeaves.computeVertexNormals();
  const canTrunk = new THREE.CylinderGeometry(0.35, 0.5, 6, 6); canTrunk.translate(0, 3, 0);
  const blobs = []; for (let k = 0; k < 4; k++) { const s = new THREE.IcosahedronGeometry(3 + Math.random() * 1.5, 1); s.scale(1, 0.75, 1); s.translate((Math.random() - .5) * 3, 7.5 + Math.random() * 2, (Math.random() - .5) * 3); blobs.push(s); }
  const canLeaves = mergeGeometries(blobs); canLeaves.computeVertexNormals();
  const trunkM = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 1 });
  const palmM = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, emissive: 0x0c2208 });
  const canM = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, emissive: 0x081a06 });
  const palms = D.trees.filter((t) => t[3] === 0), cans = D.trees.filter((t) => t[3] === 1);
  const mk = (geo, mat, list, tint) => {
    const by = new Map(); for (const t of list) { const k = Math.floor(t[0] / 600) + ':' + Math.floor(t[1] / 600); if (!by.has(k)) by.set(k, []); by.get(k).push(t); }
    for (const sub of by.values()) { mk0(geo, mat, sub, tint); const im = scene.children[scene.children.length - 1]; im.computeBoundingSphere(); (window.__chunks = window.__chunks || []).push(im); }
  };
  const mk0 = (geo, mat, list, tint) => {
    const im = new THREE.InstancedMesh(geo, mat, list.length); im.castShadow = true; im.receiveShadow = true;
    const col = new THREE.Color();
    list.forEach((t, i) => { dummy.position.copy(B(t[0], t[1], t[2])); dummy.rotation.set((Math.random() - .5) * .15, t[5], (Math.random() - .5) * .15); dummy.scale.setScalar(t[4]); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); if (tint) { col.setHSL(0.25 + Math.random() * 0.08, 0.55, 0.28 + Math.random() * 0.14); im.setColorAt(i, col); } });
    scene.add(im);
  };
  mk(palmTrunk, trunkM, palms); mk(palmLeaves, palmM, palms, true); mk(canTrunk, trunkM, cans); mk(canLeaves, canM, cans, true);
  const tankGeo = new THREE.CylinderGeometry(0.7, 0.7, 1.4, 12); tankGeo.translate(0, 0.7, 0);
  const tm = new THREE.InstancedMesh(tankGeo, new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.5 }), D.tanks.length); tm.castShadow = true;
  D.tanks.forEach((t, i) => { dummy.position.copy(B(t[0], t[1], t[2])); dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); tm.setMatrixAt(i, dummy.matrix); });
  scene.add(tm);
  // street lamps along main roads
  const lampPts = [];
  for (const r of roads) { if (!['primary', 'secondary', 'tertiary'].includes(r.k)) continue; let acc = 0; for (let s = 0; s < r.p.length - 1; s++) { const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1]; const L = Math.hypot(bx - ax, bz - az); for (let d = (35 - acc); d < L; d += 35) { const t = d / L, x = ax + (bx - ax) * t, z = az + (bz - az) * t; const nx = -(bz - az) / L, nz = (bx - ax) / L; { const lx = x + nx * (r.w / 2 + 1), lz = z + nz * (r.w / 2 + 1); if (!onAnyRoad(lx, lz, 0.5)) lampPts.push([lx, lz]); } } acc = (acc + L) % 35; } }
  const pole = new THREE.CylinderGeometry(0.08, 0.1, 7, 5); pole.translate(0, 3.5, 0);
  const head = new THREE.SphereGeometry(0.35, 8, 6); head.translate(0, 7, 0);
  const poleM = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ color: 0x777777 }), lampPts.length);
  lampHeadMat = new THREE.MeshStandardMaterial({ color: 0xfff3d0, emissive: 0x000000 });
  const headM = new THREE.InstancedMesh(head, lampHeadMat, lampPts.length);
  lampPts.forEach(([x, z], i) => { dummy.position.set(x, heightAt(x, z), z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); poleM.setMatrixAt(i, dummy.matrix); headM.setMatrixAt(i, dummy.matrix); });
  scene.add(poleM, headM);
}
let lampHeadMat;

// ---------- the auto-rickshaw ----------
function makeAuto() {
  const g = new THREE.Group();
  const yellow = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.45, metalness: 0.1 });
  const green = new THREE.MeshStandardMaterial({ color: 0x1f7a3a, roughness: 0.5 });
  const black = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.7 });
  const add = (geo, mat, x, y, z, rx = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.x = rx; m.castShadow = true; g.add(m); return m; };
  add(new THREE.BoxGeometry(1.35, 0.55, 2.1), green, 0, 0.62, -0.25);          // lower body
  add(new THREE.BoxGeometry(1.0, 0.75, 0.6), green, 0, 0.75, 1.0);             // front nose
  add(new THREE.BoxGeometry(1.45, 0.08, 2.6), black, 0, 1.95, -0.15);          // canvas roof
  const top = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 1.45, 16, 1, false, 0, Math.PI), yellow); top.rotation.z = Math.PI / 2; top.scale.set(0.25, 1, 1); top.position.set(0, 1.9, -0.6); g.add(top);
  add(new THREE.BoxGeometry(1.36, 0.85, 0.08), black, 0, 1.5, -1.4);            // back canvas
  for (const [x, z] of [[-0.68, 0.75], [0.68, 0.75], [-0.68, -1.38], [0.68, -1.38]]) add(new THREE.BoxGeometry(0.05, 1.1, 0.05), black, x, 1.4, z);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.6), new THREE.MeshStandardMaterial({ color: 0x9fd0e0, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
  glass.position.set(0, 1.55, 0.98); glass.rotation.x = -0.18; g.add(glass);
  add(new THREE.BoxGeometry(1.2, 0.35, 0.5), black, 0, 0.9, -0.9);            // passenger seat
  const wheelG = new THREE.CylinderGeometry(0.3, 0.3, 0.18, 14); wheelG.rotateZ(Math.PI / 2);
  for (const p of [[0, 0.3, 1.25], [-0.72, 0.3, -1.0], [0.72, 0.3, -1.0]]) add(wheelG, black, ...p);
  const hl = add(new THREE.CircleGeometry(0.13, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff1c4, emissiveIntensity: 0.3 }), 0, 1.05, 1.31);
  const spot = new THREE.SpotLight(0xfff0c8, 0, 60, 0.55, 0.5, 1.2); spot.position.set(0, 1.1, 1.4); spot.target.position.set(0, 0, 14); g.add(spot, spot.target);
  g.userData = { hl, spot };
  return g;
}
const auto = makeAuto(); scene.add(auto);

// ---------- traffic ----------
const traffic = [];
function makeTraffic() {
  const main = roads.filter((r) => ['primary', 'secondary', 'tertiary', 'residential', 'unclassified'].includes(r.k) && r.p.length > 1 && r.p.reduce((L, q, i) => i ? L + Math.hypot(q[0] - r.p[i - 1][0], q[1] - r.p[i - 1][1]) : 0, 0) > 150);
  if (!main.length) return;
  const cols = [0xffffff, 0xc0392b, 0x2c3e50, 0x95a5a6, 0x2980b9, 0xf1c40f];
  for (let i = 0; i < 90; i++) {
    const r = main[Math.floor(Math.random() * main.length)];
    const kind = Math.random();
    let mesh;
    if (kind < 0.5) { // scooter + rider
      mesh = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.6, 1.6), new THREE.MeshStandardMaterial({ color: cols[i % cols.length] })); b.position.y = 0.55; mesh.add(b);
      const rider = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.6, 3, 6), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(Math.random(), 0.4, 0.4) })); rider.position.set(0, 1.35, -0.15); mesh.add(rider);
      const helm = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), new THREE.MeshStandardMaterial({ color: 0x111111 })); helm.position.set(0, 1.9, -0.1); mesh.add(helm);
    } else if (kind < 0.85) { // car
      mesh = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 3.9), new THREE.MeshStandardMaterial({ color: cols[i % cols.length], roughness: 0.3, metalness: 0.4 })); b.position.y = 0.65; mesh.add(b);
      const c = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.55, 2.0), new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.1 })); c.position.set(0, 1.25, -0.2); mesh.add(c);
    } else { // STS bus
      mesh = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.6, 10), new THREE.MeshStandardMaterial({ color: 0xd35400 })); b.position.y = 1.7; mesh.add(b);
      const w = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.8, 9), new THREE.MeshStandardMaterial({ color: 0x1b2631 })); w.position.y = 2.3; mesh.add(w);
    }
    mesh.traverse((m) => { if (m.isMesh) m.castShadow = true; });
    scene.add(mesh);
    traffic.push({ kind: kind < 0.5 ? 'scooter' : kind < 0.85 ? 'car' : 'bus', mesh, r, s: Math.floor(Math.random() * (r.p.length - 1)), t: Math.random(), dir: Math.random() < 0.5 ? 1 : -1, v: 5 + Math.random() * 6 });
  }
}
function stepTraffic(dt) {
  for (const c of traffic) {
    const p = c.r.p; let [ax, az] = p[c.s], [bx, bz] = p[c.s + 1];
    const L = Math.hypot(bx - ax, bz - az) || 1;
    c.t += (c.v * (c.slow ?? 1) * dt / L) * c.dir;
    if (c.t > 1 || c.t < 0) {
      c.s += c.dir; c.t = c.dir > 0 ? 0 : 1;
      if (c.s < 0 || c.s >= p.length - 1) { c.dir *= -1; c.s = Math.max(0, Math.min(p.length - 2, c.s)); c.t = c.dir > 0 ? 0 : 1; }
      continue;
    }
    const nx = -(bz - az) / L * c.dir, nz = (bx - ax) / L * c.dir; // keep left (India)
    const off = Math.max(1.2, c.r.w / 4);
    const x = ax + (bx - ax) * c.t - nx * off, z = az + (bz - az) * c.t - nz * off;
    { const ya = Math.atan2((bx - ax) * c.dir, (bz - az) * c.dir), ux = Math.sin(ya), uz = Math.cos(ya), hl = c.kind === 'bus' ? 4.2 : c.kind === 'car' ? 1.6 : 0.7;
      const hf = heightAt(x + ux * hl, z + uz * hl), hb = heightAt(x - ux * hl, z - uz * hl), hL = heightAt(x + uz * 0.8, z - ux * 0.8), hR = heightAt(x - uz * 0.8, z + ux * 0.8);
      const yT = (hf + hb) / 2 + 0.25, pT = Math.max(-0.35, Math.min(0.35, -Math.atan2(hf - hb, 2 * hl))), rT = Math.max(-0.04, Math.min(0.04, Math.atan2(hL - hR, 1.6) * 0.8));
      c.gy = c.gy === undefined || Math.abs(c.gy - yT) > 3 ? yT : c.gy + (yT - c.gy) * 0.25; c.gp = c.gp === undefined ? pT : c.gp + (pT - c.gp) * 0.15; c.gr = c.gr === undefined ? rT : c.gr + (rT - c.gr) * 0.15;
      c.mesh.position.set(x, c.gy, z); c.mesh.rotation.order = 'YXZ'; c.mesh.rotation.y = ya; c.mesh.rotation.x = c.gp; c.mesh.rotation.z = c.gr; }
  }
}

// ---------- rain ----------
const rainN = 6000, rainGeo = new THREE.BufferGeometry(), rainPos = new Float32Array(rainN * 6);
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xaaccdd, transparent: true, opacity: 0.45 }));
rain.frustumCulled = false; rain.visible = false; scene.add(rain);
for (let i = 0; i < rainN; i++) { const x = (Math.random() - .5) * 120, y = Math.random() * 60, z = (Math.random() - .5) * 120; rainPos.set([x, y, z, x, y - 0.9, z], i * 6); }

// ---------- input ----------
const keys = {};
let night = false, raining = false, camMode = 0, audio;
function horn() { try { audio = audio || new AudioContext(); const o = audio.createOscillator(), o2 = audio.createOscillator(), g = audio.createGain(); o.type = o2.type = 'square'; o.frequency.value = 410; o2.frequency.value = 520; g.gain.value = 0.06; o.connect(g); o2.connect(g); g.connect(audio.destination); o.start(); o2.start(); o.stop(audio.currentTime + 0.3); o2.stop(audio.currentTime + 0.3); } catch (e) {} }
addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyH') horn();
  if (e.code === 'KeyN') setNight(!night);
  if (e.code === 'KeyR') { if (window.__rainKey) window.__rainKey(); else { raining = !raining; rain.visible = raining; applyAtmos(); } }
  if (e.code === 'KeyC') camMode = (camMode + 1) % 2;
  if (e.code === 'KeyT' && !window.__onFoot) { if (!(typeof unstuck === 'function' && unstuck())) reset(); }
  
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

function applyAtmos() { applyAtmos0(); if (typeof atmosExtra === "function") atmosExtra(); window.__sunBase = sun.intensity; }
function applyAtmos0() {
  const dark = night ? 1 : 0;
  scene.fog.color.set(night ? 0x0b1424 : raining ? 0x8e9aa3 : 0xcfe3ea);
  scene.fog.near = raining ? 40 : 250; scene.fog.far = raining ? 600 : 2200;
  sky.visible = !night; scene.background = night ? new THREE.Color(0x060b18) : null;
  sun.intensity = night ? 0.12 : raining ? 1.0 : 3.2; sun.color.set(night ? 0x8fa8ff : 0xfff0d8);
  hemi.intensity = night ? 0.35 : raining ? 1.0 : 1.3;
  renderer.toneMappingExposure = night ? 1.1 : raining ? 0.8 : 0.85;
  for (const m of wallMats) { m.emissive.set(night ? 0xffffff : 0x000000); m.emissiveIntensity = night ? 0.9 : 0; }
  if (lampHeadMat) lampHeadMat.emissive.set(night ? 0xffe9b0 : 0x000000);
  auto.userData.spot.intensity = night ? 40 : 0; auto.userData.spot.decay = 1.6; auto.userData.hl.material.emissiveIntensity = night ? 4 : 0.3;
  if (roadMat) wetRoad();
  seaMat.color.set(night ? 0x06303a : raining ? 0x3d6a70 : 0x0c6f7d);
  void dark;
}
function setNight(v) { night = v; applyAtmos(); }

// ---------- vehicle physics ----------
const car = { x: 0, z: 0, y: 0, heading: 0, speed: 0, pitch: 0, roll: 0 };
function reset() {
  const s = D.spawn; car.x = s[0]; car.z = -s[1]; car.heading = s[2] || 0; car.speed = 0;
  // nudge onto a free spot
  for (let k = 0; k < 60 && hitsBuilding(car.x, car.z, 1.6); k++) { car.x += (Math.random() - .5) * 6; car.z += (Math.random() - .5) * 6; }
}
const blocked = (x, z) => extraHit(x, z) || !inBounds(x, z) || heightAt(x, z) < 0.35 || hitsBuilding(x, z, 1.15);
function stepCar(dt) {
  const fz0 = !!window.__freeze || !!window.__onFoot, fwd = !fz0 && !window.__noFuel && (keys.KeyW || keys.ArrowUp), back = !fz0 && (keys.KeyS || keys.ArrowDown), left = keys.KeyA || keys.ArrowLeft, right = keys.KeyD || keys.ArrowRight, brake = keys.Space;
  const nr = nearestRoad(car.x, car.z); const onRoad = (nr.road && nr.d < nr.road.w / 2 + 1.5) || (window.__ring && Math.hypot(car.x - window.__ring[0], car.z - window.__ring[1]) < window.__ring[2]);
  const MAX = window.__puncture ? 3.5 : (onRoad ? 15.5 : 7);
  if (fwd) car.speed += (car.speed < 0 ? 9 : (onRoad ? 5.0 : 3.0) * (1 - 0.6 * Math.max(0, car.speed) / MAX)) * dt;
  if (back) car.speed -= (car.speed > 0.5 ? 10 : 3.5) * dt;
  if (brake) car.speed -= Math.sign(car.speed) * Math.min(Math.abs(car.speed), (raining ? 6.5 : 9) * dt);
  if (!fwd && !back) car.speed *= 1 - (onRoad ? 0.8 : 2) * dt;
  car.speed -= 9.8 * Math.sin(car.pitch) * 0.55 * dt;   // hills slow you down / speed you up
  if (!fwd && !back && Math.abs(car.speed) < 0.9 && Math.abs(car.pitch) < 0.22) car.speed = 0; // tyres hold on gentle slopes
  if (car.speed > MAX) car.speed -= (car.speed - MAX) * 2.5 * dt;
  car.speed = Math.max(-5, car.speed);
  const steer = window.__onFoot ? 0 : (window.__touch && window.__touch.steer ? window.__touch.steer : (left ? 1 : 0) - (right ? 1 : 0)); /* v2.4.0 touch */
  const grip = raining ? 0.75 : 1;
  car.heading += steer * 1.9 * grip * Math.max(0.3, Math.min(1, Math.abs(car.speed) / 4)) * dt * Math.sign(car.speed || 1);
  const nx = car.x + Math.sin(car.heading) * car.speed * dt, nz = car.z + Math.cos(car.heading) * car.speed * dt;
  if (!blocked(nx, nz) || blocked(car.x, car.z)) { car.x = nx; car.z = nz; }
  else if (!blocked(nx, car.z)) { car.x = nx; window.__hit = Math.max(window.__hit || 0, Math.abs(car.speed) * 0.15); car.speed *= 1 - 3 * dt; }
  else if (!blocked(car.x, nz)) { car.z = nz; window.__hit = Math.max(window.__hit || 0, Math.abs(car.speed) * 0.15); car.speed *= 1 - 3 * dt; }
  else { window.__hit = Math.max(window.__hit || 0, Math.abs(car.speed)); car.speed *= -0.25; }
  poseCar(dt, steer, nr, onRoad);
  return { onRoad, road: nr };
}

// ---------- camera ----------
const camLook = new THREE.Vector3();
function stepCamera(dt) {
  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  let target;
  if (camMode === 0) {
    target = new THREE.Vector3(car.x - fx * 8.5, 0, car.z - fz * 8.5);
    target.y = Math.max(car.y + 3.6, heightAt(target.x, target.z) + 2);
  } else target = new THREE.Vector3(car.x + fx * 0.2, car.y + 1.55, car.z + fz * 0.2);
  camera.position.lerp(target, camMode === 0 ? 1 - Math.pow(0.002, dt) : 1);
  const look = new THREE.Vector3(car.x + fx * (camMode ? 10 : 2), car.y + (camMode ? 1.3 : 1.4), car.z + fz * (camMode ? 10 : 2));
  camLook.lerp(look, camMode === 0 ? 1 - Math.pow(0.0005, dt) : 1); camera.lookAt(camLook);
  sun.position.set(car.x + sunDir.x * 300, car.y + sunDir.y * 300, car.z + sunDir.z * 300); sun.target.position.set(car.x, car.y, car.z);
  if (raining) { rain.position.set(camera.position.x, camera.position.y - 20, camera.position.z); const a = rainGeo.attributes.position.array; for (let i = 0; i < rainN; i++) { let y = a[i * 6 + 1] - 40 * dt; if (y < 0) y += 60; a[i * 6 + 1] = y; a[i * 6 + 4] = y - 0.9; } rainGeo.attributes.position.needsUpdate = true; }
}

// ---------- minimap ----------
const mini = $('mini'), mg = mini.getContext('2d');
const MAP_SCALE = 0.6; // px per metre in the offscreen map
let mapCanvas;
function buildMinimap() {
  const W = (HM.x1 - HM.x0) * MAP_SCALE, H = (HM.y1 - HM.y0) * MAP_SCALE;
  mapCanvas = document.createElement('canvas'); mapCanvas.width = W; mapCanvas.height = H; const g = mapCanvas.getContext('2d');
  const DS = 6, w6 = Math.ceil(W / DS), h6 = Math.ceil(H / DS), c6 = document.createElement('canvas'); c6.width = w6; c6.height = h6; const g6 = c6.getContext('2d');
  const img = g6.createImageData(w6, h6);
  for (let py = 0; py < h6; py++) for (let px = 0; px < w6; px++) {
    const X = HM.x0 + px * DS / MAP_SCALE, Z = -(HM.y1 - py * DS / MAP_SCALE); const h = heightAt(X, Z); const i = (py * w6 + px) * 4;
    if (h < 0.35) { img.data[i] = 28; img.data[i + 1] = 105; img.data[i + 2] = 130; } else { const s = Math.min(1, h / 90); img.data[i] = 50 + s * 60; img.data[i + 1] = 85 + s * 40; img.data[i + 2] = 45 + s * 20; }
    img.data[i + 3] = 255;
  }
  g6.putImageData(img, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(c6, 0, 0, w6 * DS, h6 * DS);
  const toPx = (x, z) => [(x - HM.x0) * MAP_SCALE, (HM.y1 + z) * MAP_SCALE];
  g.fillStyle = '#c9b99a'; for (const p of polys) { g.beginPath(); p.forEach(([x, z], i) => { const [a, b] = toPx(x, z); i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.fill(); }
  g.lineCap = 'round';
  for (const r of roads) { g.strokeStyle = ['primary', 'secondary'].includes(r.k) ? '#ffe08a' : '#eeeeee'; g.lineWidth = Math.max(1.5, r.w * MAP_SCALE); g.beginPath(); r.p.forEach(([x, z], i) => { const [a, b] = toPx(x, z); i ? g.lineTo(a, b) : g.moveTo(a, b); }); g.stroke(); }
}
function drawMinimap() {
  const S = 380, zoom = 1.6; mg.save(); mg.clearRect(0, 0, S, S); mg.beginPath(); mg.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); mg.clip();
  mg.translate(S / 2, S / 2); mg.rotate(VIEWP.heading + Math.PI); mg.scale(zoom, zoom);
  mg.drawImage(mapCanvas, -(VIEWP.x - HM.x0) * MAP_SCALE, -(HM.y1 + VIEWP.z) * MAP_SCALE);
  mg.restore();
  miniExtras(S, zoom); mg.fillStyle = '#ff3b30'; mg.beginPath(); mg.moveTo(S / 2, S / 2 - 14); mg.lineTo(S / 2 - 9, S / 2 + 10); mg.lineTo(S / 2 + 9, S / 2 + 10); mg.fill();
}

// ---------- zone label ----------
function zoneName(roadInfo) {
  let lm = null, ld = 1e9;
  for (const l of D.landmarks) { const d = Math.hypot(VIEWP.x - l[1], VIEWP.z + l[2]); if (d < ld) { ld = d; lm = l[0]; } }
  const rn = roadInfo.road && roadInfo.d < 25 && roadInfo.road.n ? roadInfo.road.n : null;
  if (ld < 260) return rn ? `${rn} · ${lm}` : lm;
  return rn || 'Port Blair';
}

// ---------- v0.3: real 3D models ----------
const ROT = {"auto": 0, "sts_bus": Math.PI, "scooter": Math.PI, "clock_tower": 0, "cellular_jail": 0};
const M = {}; const npcs = []; let extraCols = []; let autoModel = null;
function extraHit(x, z) { for (const c of extraCols) if (Math.hypot(x - c[0], z - c[1]) < c[2]) return true; return false; }
async function loadModels() {
  const el = document.getElementById('models'); if (!el) return;
  const src = JSON.parse(el.textContent); const loader = new GLTFLoader();
  $('load').style.display = 'flex'; $('loadmsg').textContent = 'Loading Vicky, autos and buses…';
  for (const k of Object.keys(src)) { $('loadmsg').textContent = 'Loading Vicky, autos and buses ' + k + ' (' + (Object.keys(src).indexOf(k) + 1) + ' / ' + Object.keys(src).length + ')'; await new Promise((r) => setTimeout(r, 30));
    try {
      const buf = window.__b64u8(src[k]).buffer;
      M[k] = await new Promise((res, rej) => loader.parse(buf, '', (g) => res(g.scene), rej));
      M[k].traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    } catch (e) { console.warn('model failed', k, e); }
  }
}
function noseAngle(obj) {
  // turn a vehicle so its long side runs along +Z and its narrower end (the nose) points forward
  obj.rotation.y = 0; obj.updateMatrixWorld(true);
  const pts = []; const v = new THREE.Vector3();
  obj.traverse((m) => { if (!m.isMesh) return; const p = m.geometry.attributes.position; const step = Math.max(1, Math.floor(p.count / 4000));
    for (let i = 0; i < p.count; i += step) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); pts.push([v.x, v.z]); } });
  if (!pts.length) return 0;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const alongX = (x1 - x0) > (z1 - z0);
  const lo = alongX ? x0 : z0, hi = alongX ? x1 : z1, len = hi - lo, mid = alongX ? (z0 + z1) / 2 : (x0 + x1) / 2;
  let wLo = 0, wHi = 0;
  for (const [x, z] of pts) { const a = alongX ? x : z, c = Math.abs((alongX ? z : x) - mid);
    if (a < lo + len * 0.2) wLo = Math.max(wLo, c); if (a > hi - len * 0.2) wHi = Math.max(wHi, c); }
  const noseAtHigh = wHi <= wLo;
  if (alongX) return noseAtHigh ? -Math.PI / 2 : Math.PI / 2;
  return noseAtHigh ? 0 : Math.PI;
}
function fit(obj, target, axis, rot, vehicle) {
  obj.rotation.y = (vehicle ? noseAngle(obj) : 0) + (rot || 0); obj.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(obj); const s = new THREE.Vector3(); box.getSize(s);
  const cur = axis === 'h' ? Math.max(s.x, s.z) : s[axis];
  obj.scale.multiplyScalar(target / (cur || 1)); obj.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(obj); const c = new THREE.Vector3(); box.getCenter(c);
  obj.position.x -= c.x; obj.position.z -= c.z; obj.position.y -= box.min.y;
  const g = new THREE.Group(); g.add(obj); return g;
}
const lm = (n) => { const l = D.landmarks.find((q) => q[0] === n); return l ? [l[1], -l[2]] : null; };
function tag(text, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(16, 16, 480, 96); g.fillStyle = color; g.font = 'bold 56px sans-serif'; g.textAlign = 'center'; g.fillText(text, 256, 84);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true })); sp.scale.set(3.2, 0.8, 1); sp.renderOrder = 10; sp.userData = { label: text, color }; return sp;
}
function freeSpot(x, z) {
  for (let r = 0; r < 60; r += 2) for (let a = 0; a < 6.28; a += 0.5) {
    const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
    if (!hitsBuilding(px, pz, 1.2) && heightAt(px, pz) > 0.6) return [px, pz];
  }
  return [x, z];
}
function applyModels() {
  if (M.auto) { auto.children.forEach((ch) => { if (ch.isMesh) ch.visible = false; }); autoModel = fit(M.auto, 2.75, 'h', ROT.auto, true); auto.add(autoModel); }
  const place = (key, name, size, axis, col) => {
    const p = lm(name); if (!M[key] || !p) return;
    const g = fit(M[key], size, axis, ROT[key]); g.position.set(p[0], heightAt(p[0], p[1]) - 0.2, p[1]); scene.add(g);
    if (col) extraCols.push([p[0], p[1], col]);
    return g;
  };
  towerG = place('clock_tower', 'Clock Tower', 16, 'y', 3.2);
  place('cellular_jail', 'Cellular Jail', 85, 'h', 32);
  const cast = [['vicky', 'Vicky', null, '#7fffd4'], ['shankar_mama', 'Shankar Mama', 'Junglighat', '#ffd166'], ['pinky', 'Pinky', 'Aberdeen Bazaar', '#ff8fab'], ['tiger', 'Tiger', 'Phoenix Bay', '#ff6b35']];
  for (const [key, label, near, color] of cast) {
    if (!M[key]) continue;
    const base = near ? lm(near) : [D.spawn[0] + 5, -D.spawn[1] + 3]; if (!base) continue;
    const [x, z] = freeSpot(base[0], base[1]);
    const g = fit(M[key], 1.75, 'y', 0); g.position.set(x, heightAt(x, z) + 0.05, z); g.rotation.y = Math.atan2(car.x - x, car.z - z);
    const t = tag(label, color); t.position.y = 2.35; g.add(t); scene.add(g); npcs.push(g); g.userData.key = key; g.userData.col = [x, z, 0.7]; extraCols.push(g.userData.col);
  }
  for (const c of traffic) {
    if (c.kind === 'scooter' && M.scooter) { c.mesh.children[0].visible = false; c.mesh.add(fit(M.scooter.clone(), 1.85, 'h', ROT.scooter, true)); }
    else if (c.kind === 'bus' && M.sts_bus) { c.mesh.children.forEach((m) => { m.visible = false; }); c.mesh.add(fit(M.sts_bus.clone(), 10.5, 'h', ROT.sts_bus, true)); }
  }
}

// ---------- v0.3.2: realism pass ----------
let composer = null, bloom = null, water = null, hq = !__mob; window.__toggleHQ = () => { hq = !hq; return hq; };
const rnd = (a, b) => a + Math.random() * (b - a);
function cnv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h || w; return c; }
function tx(c, srgb) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb !== false) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
function blob(g, S, x, y, r, col) { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { g.fillStyle = col; g.beginPath(); g.arc(x + ox, y + oy, r, 0, 6.283); g.fill(); } }
function detailTex(base, kind) {
  const S = 512, c = cnv(S), g = c.getContext('2d'); g.fillStyle = base; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 260; i++) blob(g, S, rnd(0, S), rnd(0, S), rnd(10, 70), `rgba(${kind === 'grass' ? '40,60,20' : '0,0,0'},${rnd(0.03, 0.09)})`);
  for (let i = 0; i < 160; i++) blob(g, S, rnd(0, S), rnd(0, S), rnd(8, 50), `rgba(255,255,255,${rnd(0.02, 0.07)})`);
  for (let i = 0; i < 9000; i++) { const v = rnd(0, 1) < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${rnd(0.05, 0.22)})`; g.fillRect(rnd(0, S), rnd(0, S), rnd(1, 3), rnd(1, 3)); }
  if (kind === 'asphalt') {
    g.strokeStyle = 'rgba(0,0,0,0.45)'; g.lineWidth = 1.5;
    for (let i = 0; i < 18; i++) { let x = rnd(0, S), y = rnd(0, S); g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 8; k++) { x += rnd(-18, 18); y += rnd(-18, 18); g.lineTo(x, y); } g.stroke(); }
    for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(0,0,0,${rnd(0.12, 0.22)})`; g.fillRect(rnd(0, S), rnd(0, S), rnd(30, 90), rnd(20, 60)); }
  }
  if (kind === 'grass') for (let i = 0; i < 2500; i++) { g.strokeStyle = `rgba(${rnd(20, 60)},${rnd(60, 110)},${rnd(10, 40)},0.35)`; const x = rnd(0, S), y = rnd(0, S); g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-2, 2), y - rnd(3, 8)); g.stroke(); }
  if (kind === 'roof') for (let i = 0; i < 40; i++) { const x = rnd(0, S); const grd = g.createLinearGradient(x, 0, x + 20, 0); grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(0.5, 'rgba(40,35,25,0.18)'); grd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = grd; g.fillRect(x, rnd(0, S), 20, rnd(60, 300)); }
  return tx(c);
}
function worldMap(mat, scale) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.wScale = { value: scale };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform float wScale;').replace('#include <map_fragment>', 'vec4 sampledDiffuseColor = texture2D(map, vWPos.xz * wScale);\ndiffuseColor *= sampledDiffuseColor;');
  };
  mat.customProgramCacheKey = () => 'wmap' + scale; mat.needsUpdate = true;
}
const SIGNS = ['SHARMA GENERAL STORE', 'ISLAND MOBILES', 'BLAIR MEDICALS', 'LAKSHMI HOTEL', 'ANDAMAN TAILORS', 'FRESH FISH MART', 'RAJA HARDWARE', 'COCONUT BAKERY'];
function facadeV2(variant, lit) {
  const c = cnv(256, 512), g = c.getContext('2d');
  g.fillStyle = lit ? '#000' : '#f4f1ea'; g.fillRect(0, 0, 256, 512);
  if (!lit) {
    for (let i = 0; i < 120; i++) { g.fillStyle = `rgba(90,80,60,${rnd(0.02, 0.06)})`; g.beginPath(); g.arc(rnd(0, 256), rnd(0, 512), rnd(6, 30), 0, 6.283); g.fill(); }
    for (let i = 0; i < 26; i++) { const x = rnd(0, 256), w = rnd(4, 16), y = rnd(0, 230), grd = g.createLinearGradient(0, y, 0, y + rnd(40, 160)); grd.addColorStop(0, 'rgba(50,45,35,0.30)'); grd.addColorStop(1, 'rgba(50,45,35,0)'); g.fillStyle = grd; g.fillRect(x, y, w, 200); }
    const grd = g.createLinearGradient(0, 0, 0, 30); grd.addColorStop(0, 'rgba(40,35,30,0.35)'); grd.addColorStop(1, 'rgba(40,35,30,0)'); g.fillStyle = grd; g.fillRect(0, 0, 256, 30);
  }
  for (const wx of [24, 146]) {
    if (!lit) { g.fillStyle = '#8f8a80'; g.fillRect(wx - 10, 52, 106, 10); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(wx - 6, 62, 98, 6); g.fillStyle = '#d8d2c4'; g.fillRect(wx - 6, 66, 98, 134); }
    if (lit) { g.fillStyle = Math.random() < 0.65 ? '#ffcf8a' : '#000'; g.fillRect(wx, 70, 86, 124); continue; }
    if (variant === 3) { g.fillStyle = '#2f6f8f'; g.fillRect(wx, 70, 40, 124); g.fillRect(wx + 46, 70, 40, 124); g.fillStyle = '#1d4a60'; for (let y = 76; y < 190; y += 9) { g.fillRect(wx + 2, y, 36, 3); g.fillRect(wx + 48, y, 36, 3); } }
    else { const gg = g.createLinearGradient(wx, 70, wx + 86, 194); gg.addColorStop(0, '#3b4c58'); gg.addColorStop(0.5, '#5d7382'); gg.addColorStop(1, '#2a3640'); g.fillStyle = gg; g.fillRect(wx, 70, 86, 124); }
    g.fillStyle = '#26332b'; for (let x = wx + 6; x < wx + 86; x += 10) g.fillRect(x, 70, 2, 124); g.fillRect(wx, 110, 86, 2); g.fillRect(wx, 152, 86, 2);
    g.fillStyle = '#7a756b'; g.fillRect(wx - 4, 194, 94, 6);
  }
  if (!lit && variant === 1) { g.fillStyle = '#d9dadb'; g.fillRect(186, 202, 56, 34); g.fillStyle = '#9a9c9e'; for (let x = 190; x < 238; x += 5) g.fillRect(x, 206, 2, 26); }
  if (!lit && variant === 2) { g.fillStyle = '#5a5650'; g.fillRect(0, 214, 256, 4); g.fillRect(0, 246, 256, 4); for (let x = 4; x < 256; x += 12) g.fillRect(x, 214, 3, 36); }
  if (!lit) { g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(0, 250, 256, 8); }
  const signCols = ['#b3121f', '#14365f', '#1d7f73', '#c48a12'];
  g.fillStyle = lit ? '#fff7d6' : signCols[variant]; g.fillRect(8, 264, 240, 52);
  if (false) { const name = SIGNS[0]; g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; const w = g.measureText(name).width; g.save(); g.translate(128, 300); g.scale(Math.min(1, 224 / w), 1); g.textAlign = 'center'; g.fillText(name, 0, 0); g.restore(); }
  if (!lit) for (let x = 8; x < 248; x += 20) { g.fillStyle = (x / 20) % 2 ? '#e6e1d3' : signCols[(variant + 1) % 4]; g.fillRect(x, 318, 20, 16); }
  if (lit) { g.fillStyle = '#ffd08a'; g.fillRect(16, 336, 224, 170); }
  else {
    g.fillStyle = '#2b231d'; g.fillRect(16, 336, 224, 170);
    for (let y = 372; y < 500; y += 30) { g.fillStyle = '#5a4634'; g.fillRect(20, y + 22, 216, 4); for (let i = 0; i < 16; i++) { g.fillStyle = `hsl(${rnd(0, 360)},${rnd(40, 70)}%,${rnd(35, 65)}%)`; g.fillRect(24 + i * 13, y + rnd(2, 8), 10, rnd(12, 20)); } }
    g.fillStyle = '#8b9096'; g.fillRect(16, 336, 224, 32); g.fillStyle = '#6c7177'; for (let y = 338; y < 368; y += 5) g.fillRect(16, y, 224, 2);
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(16, 368, 224, 10);
  }
  const t = tx(c); t.flipY = false; return t;
}
function waterNormals() {
  const S = 256, c = cnv(S), g = c.getContext('2d'), img = g.createImageData(S, S); const tau = Math.PI * 2;
  const waves = Array.from({ length: 8 }, () => [Math.ceil(rnd(1, 7)), Math.ceil(rnd(1, 7)) * (Math.random() < 0.5 ? -1 : 1), rnd(0, tau), rnd(0.3, 1)]);
  const h = (x, y) => waves.reduce((s, [a, b, p, w]) => s + w * Math.sin(tau * (a * x + b * y) / S + p), 0);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const dx = h(x + 1, y) - h(x - 1, y), dy = h(x, y + 1) - h(x, y - 1); const n = new THREE.Vector3(-dx, -dy, 2).normalize(); const i = (y * S + x) * 4; img.data[i] = (n.x * 0.5 + 0.5) * 255; img.data[i + 1] = (n.y * 0.5 + 0.5) * 255; img.data[i + 2] = (n.z * 0.5 + 0.5) * 255; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0); return tx(c, false);
}
function realism() {
  // image-based lighting from the sky
  try { const pm = new THREE.PMREMGenerator(renderer); const s2 = new THREE.Scene(); const sk = new Sky(); sk.scale.setScalar(1000); for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) sk.material.uniforms[k].value = su[k].value; sk.material.uniforms.sunPosition.value.copy(sunDir); s2.add(sk); scene.environment = pm.fromScene(s2).texture; scene.environmentIntensity = 0.55; } catch (e) { console.warn(e); }
  hemi.intensity = 0.7; sun.shadow.mapSize.set(__mob ? 1024 : 4096, __mob ? 1024 : 4096); sun.shadow.normalBias = 0.04; if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  // ground, road and roof textures
  const grass = detailTex('#e4e4e4', 'grass'), asph = detailTex('#d2d2d2', 'asphalt'), roof = detailTex('#ececec', 'roof');
  scene.traverse((o) => {
    if (!o.isMesh || !o.material || !o.material.name && !o.material.vertexColors && o.material !== roadMat) return;
    const m = o.material, n = m.name || '';
    if (m.vertexColors && m.name === 'TerrainMat') { m.map = grass; worldMap(m, 0.06); }
    else if (m === roadMat) { m.map = asph; m.color.set(0x3a3a3c); worldMap(m, 0.12); }
    else if (n.startsWith('Roof')) { m.map = roof; worldMap(m, 0.08); }
  });
  // building facades: 4 styles, bump from the same picture
  const vars = [0, 1, 2, 3].map((v) => ({ map: facadeV2(v, false), lit: facadeV2(v, true) }));
  wallMats.forEach((m, i) => { const v = vars[i % 4]; m.map = v.map; m.emissiveMap = v.lit; m.bumpMap = v.map; m.bumpScale = 2.5; m.roughness = 0.95; m.needsUpdate = true; });
  // sea
  try {
    water = new Water(new THREE.PlaneGeometry(80000, 80000), { textureWidth: 512, textureHeight: 512, waterNormals: waterNormals(), sunDirection: sunDir.clone(), sunColor: 0xfff4e0, waterColor: 0x0a5560, distortionScale: 2.2, fog: true });
    water.material.uniforms.size.value = 6; water.rotation.x = -Math.PI / 2; water.position.y = 0.06; scene.add(water); sea.visible = false;
  } catch (e) { console.warn('water', e); }
  // street furniture along the main roads
  const major = roads.filter((r) => ['trunk', 'primary', 'secondary', 'tertiary'].includes(r.k));
  const dashes = [], wires = [], poles = [], curbs = [];
  for (const r of major) {
    let prevPole = null, acc = 0;
    for (let s = 0; s < r.p.length - 1; s++) {
      const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.5) continue;
      const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx;
      for (let d = 0; d < L - 3; d += 8) { const x = ax + fx * d, z = az + fz * d; if (!inJunction(x, z)) dashes.push([x, z, fx, fz]); }
      for (let d = 0.5; d < L; d += 1.0) for (const side of [-1, 1]) { const x = ax + fx * d + nx * side * (r.w / 2 + 0.2), z = az + fz * d + nz * side * (r.w / 2 + 0.2); if (curbs.length < 40000 && !inJunction(x, z)) curbs.push([x, z, Math.atan2(fx, fz), Math.floor(d) % 2]); }
      for (let d = (32 - acc); d < L; d += 32) { const x = ax + fx * d - nx * (r.w / 2 + 1.0), z = az + fz * d - nz * (r.w / 2 + 1.0); const p = [x, heightAt(x, z), z, Math.atan2(fx, fz)]; if (hitsBuilding(x, z, 0.4) || onAnyRoad(x, z, 0.6)) { prevPole = null; continue; } poles.push(p); if (prevPole) wires.push([prevPole, p]); prevPole = p; }
      acc = (acc + L) % 32;
    }
  }
  const dummy = new THREE.Object3D();
  // centre line dashes
  const dg = new THREE.PlaneGeometry(0.16, 3); dg.rotateX(-Math.PI / 2);
  const dm = new THREE.InstancedMesh(dg, new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4 }), dashes.length);
  dashes.forEach(([x, z, fx, fz], i) => { dummy.position.set(x + fx * 1.5, heightAt(x + fx * 1.5, z + fz * 1.5) + 0.27, z + fz * 1.5); dummy.rotation.set(0, Math.atan2(fx, fz), 0); dummy.rotateX(-Math.atan2(heightAt(x + fx * 3, z + fz * 3) - heightAt(x, z), 3)); dummy.scale.setScalar(1); dummy.updateMatrix(); dm.setMatrixAt(i, dummy.matrix); });
  dm.receiveShadow = true; scene.add(dm);
  // yellow-black painted curbs
  const cg = new THREE.BoxGeometry(0.3, 0.22, 0.98); const cm = new THREE.InstancedMesh(cg, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }), curbs.length);
  const yel = new THREE.Color(0xf2c230), blk = new THREE.Color(0x1c1c1c);
  curbs.forEach(([x, z, a, k], i) => { dummy.position.set(x, heightAt(x, z) + 0.3, z); dummy.rotation.set(0, a, 0); dummy.updateMatrix(); cm.setMatrixAt(i, dummy.matrix); cm.setColorAt(i, k ? yel : blk); });
  cm.receiveShadow = true; scene.add(cm);
  // concrete electric poles with sagging wires
  const pg = new THREE.CylinderGeometry(0.11, 0.16, 9, 6); pg.translate(0, 4.5, 0);
  const arm = new THREE.BoxGeometry(1.8, 0.12, 0.12); arm.translate(0, 8.4, 0);
  const pm = new THREE.InstancedMesh(mergeGeometries([pg, arm]), new THREE.MeshStandardMaterial({ color: 0x9c9890, roughness: 0.9 }), poles.length); pm.castShadow = true;
  poles.forEach(([x, y, z, a], i) => { dummy.position.set(x, y, z); dummy.rotation.set(0, a + Math.PI / 2, 0); dummy.updateMatrix(); pm.setMatrixAt(i, dummy.matrix); });
  scene.add(pm);
  const wv = [];
  for (const [p, q] of wires) for (const off of [-0.8, 0, 0.8]) {
    const ox = Math.cos(p[3]) * off, oz = -Math.sin(p[3]) * off, top = off === 0 ? 8.95 : 8.45;
    for (let k = 0; k < 8; k++) { const t0 = k / 8, t1 = (k + 1) / 8; const sag = (t) => 0.9 * 4 * t * (1 - t);
      wv.push(p[0] + (q[0] - p[0]) * t0 + ox, p[1] + (q[1] - p[1]) * t0 + top - sag(t0), p[2] + (q[2] - p[2]) * t0 + oz, p[0] + (q[0] - p[0]) * t1 + ox, p[1] + (q[1] - p[1]) * t1 + top - sag(t1), p[2] + (q[2] - p[2]) * t1 + oz); }
  }
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wv, 3));
  scene.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1a1a1a })));
  // roadside bushes
  const bushes = [];
  for (let i = 0; i < 6000 && major.length; i++) {
    const r = roads[Math.floor(Math.random() * roads.length)]; const s = Math.floor(Math.random() * (r.p.length - 1)); const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1]; const L = Math.hypot(bx - ax, bz - az) || 1; const t = Math.random();
    const side = Math.random() < 0.5 ? -1 : 1, off = r.w / 2 + rnd(1.5, 6); const x = ax + (bx - ax) * t - (bz - az) / L * off * side, z = az + (bz - az) * t + (bx - ax) / L * off * side;
    if (heightAt(x, z) < 0.8 || hitsBuilding(x, z, 1.2) || onAnyRoad(x, z, 1.2) || nearRing(x, z, 12)) continue; bushes.push([x, z]);
  }
  const bg = shrubGeo(); // v2.0.4: rounded leafy shrubs
  const bm = new THREE.InstancedMesh(bg, new THREE.MeshStandardMaterial({ color: 0xffffff, map: leafTex(), roughness: 0.95 }), bushes.length); const col = new THREE.Color();
  bushes.forEach(([x, z], i) => { const s = rnd(0.6, 1.5); dummy.position.set(x, heightAt(x, z) + s * 0.35, z); dummy.rotation.set(0, rnd(0, 6), 0); dummy.scale.set(s, s, s); dummy.updateMatrix(); bm.setMatrixAt(i, dummy.matrix); col.setHSL(rnd(0.22, 0.32), 0.5, rnd(0.18, 0.32)); bm.setColorAt(i, col); });
  bm.receiveShadow = true; scene.add(bm); window.__bushes = bm; window.__bushPts = bushes;
  // post-processing: ambient occlusion + glow
  try {
    composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
    const ao = new GTAOPass(scene, camera, innerWidth, innerHeight); ao.updateGtaoMaterial({ radius: 2.0, distanceExponent: 1, thickness: 1.5, scale: 1 }); ao.blendIntensity = 1.0; ao.enabled = false; window.__ao = ao; composer.addPass(ao);
    bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.2, 0.5, 0.9); composer.addPass(bloom); composer.addPass(new OutputPass());
    addEventListener('resize', () => composer.setSize(innerWidth, innerHeight));
  } catch (e) { console.warn('post', e); composer = null; }
  addEventListener('keydown', (e) => { if (e.code === 'KeyQ' && window.__ao) { window.__ao.enabled = !window.__ao.enabled; if (typeof toast === 'function') toast(window.__ao.enabled ? 'Ultra graphics (ambient occlusion on, slower)' : 'Fast graphics (ambient occlusion off)', 2); } });
  // name tags as crisp on-screen labels
  for (const g of npcs) { const sp = g.children.find((c) => c.isSprite); if (!sp) continue; sp.visible = false;
    const d = document.createElement('div'); d.textContent = sp.userData.label || ''; d.style.cssText = 'position:fixed;transform:translate(-50%,-100%);padding:3px 10px;border-radius:12px;background:rgba(0,0,0,.6);font:600 13px system-ui;pointer-events:none;white-space:nowrap;color:' + (sp.userData.color || '#fff');
    document.body.appendChild(d); labels.push([g, d]); }
}
const labels = [], _lv = new THREE.Vector3();
function updateLabels() {
  for (const [g, d] of labels) { if (!g.visible || g.userData.riding) { d.style.display = 'none'; continue; } g.getWorldPosition(_lv); _lv.y += 2.3 * g.scale.y; const dist = _lv.distanceTo(camera.position); _lv.project(camera);
    const vis = _lv.z < 1 && dist < 140; d.style.display = vis ? 'block' : 'none'; if (vis) { d.style.left = ((_lv.x + 1) / 2 * innerWidth) + 'px'; d.style.top = ((1 - _lv.y) / 2 * innerHeight) + 'px'; } }
}
function renderFrame() {
  stepPeople();
  if (water) { water.material.uniforms.time.value += window.__dt || 1 / 60; water.material.uniforms.waterColor.value.set(night ? 0x031a22 : raining ? 0x2f5a60 : 0x0a5560); }
  scene.environmentIntensity = night ? 0.04 : raining ? 0.3 : 0.55; updateLabels();
  if (composer && hq && (night || (window.__ao && window.__ao.enabled))) { bloom.strength = night ? 0.9 : 0.12; composer.render(); } else renderer.render(scene, camera);
}

// ---------- v0.4.1: infill ----------
// continuous 2-4 storey shophouse rows along the town-centre roads where the map has gaps
function infill() {
  const centre = lm('Aberdeen Bazaar') || lm('Clock Tower'); if (!centre) return;
  const lmCT = lm('Clock Tower');
  const per = wallMats.map(() => ({ pos: [], uv: [], idx: [] })), roofPos = [];
  const addQuad = (bucket, a, b, c, d, uvs) => { const o = bucket.pos.length / 3; bucket.pos.push(...a, ...b, ...c, ...d); bucket.uv.push(...uvs); bucket.idx.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  let made = 0;
  for (const r of roads) {
    if (r.w < 5) continue;
    for (let s = 0; s < r.p.length - 1; s++) {
      const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 10) continue;
      const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx;
      for (const side of [-1, 1]) {
        let d = 4;
        while (d < L - 4) {
          const w = rnd(6, 10), dep = rnd(8, 12), cxr = ax + fx * (d + w / 2), czr = az + fz * (d + w / 2);
          d += w + rnd(0, 0.6);
          if (Math.hypot(cxr - centre[0], czr - centre[1]) > 700) continue;
          if (nearRing(cxr, czr, 14)) continue;
          const off = r.w / 2 + 2.2 + dep / 2, cx = cxr + nx * side * off, cz = czr + nz * side * off;
          const ux = fx, uz = fz, vx = nx * side, vz = nz * side;
          const corners = [[-w / 2, -dep / 2], [w / 2, -dep / 2], [w / 2, dep / 2], [-w / 2, dep / 2]].map(([u, v]) => [cx + ux * u + vx * v, cz + uz * u + vz * v]);
          let ok = true;
          for (const [x, z] of corners.concat([[cx, cz]])) { if (hitsBuilding(x, z, 1.0) || heightAt(x, z) < 1.0) { ok = false; break; } const nr = nearestRoad(x, z); if (nr.road && nr.road !== r && nr.d < nr.road.w / 2 + 1.2) { ok = false; break; } }
          if (!ok) continue;
          const hs = corners.map(([x, z]) => heightAt(x, z)); const base = Math.min(...hs) - 0.6, levels = Math.floor(rnd(2, 4.99));
          const mi = Math.floor(Math.random() * wallMats.length), bucket = per[mi];
          const floors = [[base, base + 4.2, 0.0, 0.5]]; for (let f = 1; f < levels; f++) floors.push([base + 4.2 + (f - 1) * 3.2, base + 4.2 + f * 3.2, 0.5, 1.0]);
          const top = floors[floors.length - 1][1];
          for (const [y0, y1, v0, v1] of floors) { let acc = 0;
            for (let k = 0; k < 4; k++) { const p = corners[k], q = corners[(k + 1) % 4], Lk = Math.hypot(q[0] - p[0], q[1] - p[1]);
              const shopFace = k === 0 ? true : false; const vv0 = (y0 === base && !shopFace) ? 0.5 : v0, vv1 = (y0 === base && !shopFace) ? 1.0 : v1;
              addQuad(bucket, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], [acc / 4.2, 1 - vv0, (acc + Lk) / 4.2, 1 - vv0, (acc + Lk) / 4.2, 1 - vv1, acc / 4.2, 1 - vv1]); acc += Lk; } }
          const c4 = corners.map(([x, z]) => [x, top, z]); roofPos.push(...c4[0], ...c4[1], ...c4[2], ...c4[0], ...c4[2], ...c4[3]);
          const flat = []; corners.forEach(([x, z]) => flat.push(+x.toFixed(1), +(-z).toFixed(1)));
          D.buildings.push([flat, base, top]);
          const poly = corners.map(([x, z]) => [x, z]); polys.push(poly); const idx = polys.length - 1;
          let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of poly) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
          for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) { const k = key(gx, gz); if (!bGrid.has(k)) bGrid.set(k, []); bGrid.get(k).push(idx); }
          made++;
        }
      }
    }
  }
  per.forEach((b, i) => { if (!b.pos.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2)); g.setIndex(b.idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, wallMats[i]); m.material.side = THREE.DoubleSide; m.castShadow = true; m.receiveShadow = true; scene.add(m); });
  if (roofPos.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x9a9a96, roughness: 0.95, side: THREE.DoubleSide })); m.receiveShadow = true; scene.add(m); }
  // dusty, paved ground along town roads instead of lawn
  scene.traverse((o) => { if (!o.isMesh || !o.material || !o.material.vertexColors || !o.geometry.attributes.color || o.geometry.attributes.color.count < 2000 || o.material.name !== 'TerrainMat') return;
    const pa = o.geometry.attributes.position, ca = o.geometry.attributes.color, v = new THREE.Vector3(), dust = new THREE.Color(0x8a8172), tmp = new THREE.Color();
    for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld); const dc = Math.hypot(v.x - centre[0], v.z - centre[1]); if (dc > 900) continue;
      const nr = nearestRoad(v.x, v.z); if (!nr.road) continue; const edge = nr.d - nr.road.w / 2; const k = Math.max(0, Math.min(1, (14 - edge) / 10)) * Math.max(0, Math.min(1, (900 - dc) / 300)) * 0.85;
      if (k <= 0) continue; tmp.fromBufferAttribute(ca, i); tmp.lerp(dust, k); ca.setXYZ(i, tmp.r, tmp.g, tmp.b); }
    ca.needsUpdate = true; });
  console.log('infill buildings', made);
}

// ---------- v0.4.0: aberdeen look ----------
let towerG = null, overcast = true; const people = [];
function atmosExtra() {
  const oc = overcast && !night && !raining;
  su.turbidity.value = oc ? 10 : 6; su.rayleigh.value = oc ? 0.5 : 1.4; su.mieCoefficient.value = oc ? 0.025 : 0.006; su.mieDirectionalG.value = oc ? 0.6 : 0.85;
  if (oc) { sun.intensity = 1.5; hemi.intensity = 1.25; scene.fog.color.set(0xdfe3e6); scene.fog.near = 180; scene.fog.far = 1500; renderer.toneMappingExposure = 0.8; }
}
function canvasTex(w, h, draw) { const c = cnv(w, h), g = c.getContext('2d'); draw(g); return tx(c); }
// stripPlane: replaced in v0.5.1
function findJunctions(kinds, near, radius) {
  const cnt = new Map();
  roads.forEach((r, ri) => { if (!kinds.includes(r.k)) return; for (const [x, z] of r.p) { const k = Math.round(x / 3) + ':' + Math.round(z / 3); if (!cnt.has(k)) cnt.set(k, { x, z, rs: new Set() }); cnt.get(k).rs.add(ri); } });
  const out = []; for (const v of cnt.values()) if (v.rs.size >= 2 && (!near || Math.hypot(v.x - near[0], v.z - near[1]) < radius)) out.push(v);
  if (near) out.sort((a, b) => Math.hypot(a.x - near[0], a.z - near[1]) - Math.hypot(b.x - near[0], b.z - near[1]));
  return out;
}
function aberdeen() {
  const dummy = new THREE.Object3D(); const MAJ = ['trunk', 'primary', 'secondary', 'tertiary'];
  const paint = new THREE.MeshStandardMaterial({ color: 0xf0eee6, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -4 });
  // --- road markings: edge lines, centre dashes on 2-lane roads, zebra crossings ---
  const edges = [], dashes2 = [], zebra = [];
  for (const r of roads) {
    if (r.w < 5) continue;
    for (let s = 0; s < r.p.length - 1; s++) {
      const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 1) continue;
      const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx, a = Math.atan2(fx, fz), mx = (ax + bx) / 2, mz = (az + bz) / 2;
      for (const side of [-1, 1]) edges.push([mx + nx * side * (r.w / 2 - 0.35), mz + nz * side * (r.w / 2 - 0.35), a, L]);
      if (!MAJ.includes(r.k)) for (let d = 1; d < L - 2; d += 7) dashes2.push([ax + fx * (d + 1), az + fz * (d + 1), a, 2.2]);
    }
    if (MAJ.includes(r.k) && r.p.length > 1) for (const [i0, i1] of [[0, 1], [r.p.length - 1, r.p.length - 2]]) {
      const [ax, az] = r.p[i0], [bx, bz] = r.p[i1], L = Math.hypot(bx - ax, bz - az); if (L < 12) continue;
      const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx, cx = ax + fx * 7, cz = az + fz * 7;
      for (let o = -r.w / 2 + 0.6; o < r.w / 2 - 0.3; o += 0.9) zebra.push([cx + nx * o, cz + nz * o, Math.atan2(fx, fz), 3]);
    }
  }
  stripPlane(edges, 0.13, paint, 0.265); stripPlane(dashes2, 0.12, paint, 0.265); stripPlane(zebra, 0.45, paint, 0.268);
  // --- Clock Tower on the real junction, with its garden island ---
  const lmCT = lm('Clock Tower'); const jn = lmCT ? findJunctions(MAJ.concat(['residential', 'unclassified']), lmCT, 160) : [];
  const ct = ringC() || (jn.length ? [jn[0].x, jn[0].z] : lmCT);
  if (ct) {
    if (towerG) towerG.position.set(ct[0], heightAt(ct[0], ct[1]) + 0.05, ct[1]);
    const lmRow = D.landmarks.find((q) => q[0] === 'Clock Tower'); if (lmRow) { lmRow[1] = ct[0]; lmRow[2] = -ct[1]; }
    extraCols.forEach((c) => { if (c[2] === 3.2) { c[0] = ct[0]; c[1] = ct[1]; c[2] = D.ring ? D.ring[2] - D.ring[3] / 2 : 4.4; } }); window.__ring = [ct[0], ct[1], RING_R]; /* v0.4.2 */
    const y0 = heightAt(ct[0], ct[1]); const g = new THREE.Group(); g.position.set(ct[0], y0, ct[1]); scene.add(g); { const ri = D.ring ? D.ring[2] - D.ring[3] / 2 - 0.4 : 4; g.scale.set(ri / 7.4, 1, ri / 7.4); } // garden island fills the circle
    { const disc = new THREE.Mesh(drapedDisc(ct[0], ct[1], RING_R), roadMat); disc.receiveShadow = true; scene.add(disc);
      if (towerG) { const bb = new THREE.Box3().setFromObject(towerG), sz = new THREE.Vector3(); bb.getSize(sz); const wmax = Math.max(sz.x, sz.z); if (wmax > 5) towerG.scale.set(5 / wmax, 1, 5 / wmax); } }
    const isl = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.4, 0.45, 40), new THREE.MeshStandardMaterial({ color: 0x4f7a34, roughness: 1 })); isl.position.y = 0.2; isl.receiveShadow = true; g.add(isl);
    const ring = new THREE.InstancedMesh(new THREE.BoxGeometry(0.35, 0.35, 1.0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }), 46);
    for (let i = 0; i < 46; i++) { const a = i / 46 * Math.PI * 2; dummy.position.set(Math.sin(a) * 7.45, 0.25, Math.cos(a) * 7.45); dummy.rotation.set(0, a + Math.PI / 2, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix(); ring.setMatrixAt(i, dummy.matrix); ring.setColorAt(i, new THREE.Color(i % 2 ? 0xf2c230 : 0x1c1c1c)); } g.add(ring);
    const hedge = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.75, 8, 40), new THREE.MeshLambertMaterial({ color: 0x3d6b2c, flatShading: true })); hedge.rotation.x = Math.PI / 2; hedge.position.y = 0.8; hedge.scale.z = 0.9; g.add(hedge);
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.28, 1.1, 0.28), new THREE.MeshStandardMaterial({ color: 0xece4cc, roughness: 0.8 }), 18);
    for (let i = 0; i < 18; i++) { const a = i / 18 * Math.PI * 2; dummy.position.set(Math.sin(a) * 6.7, 0.95, Math.cos(a) * 6.7); dummy.rotation.set(0, a, 0); dummy.updateMatrix(); posts.setMatrixAt(i, dummy.matrix); } posts.castShadow = true; g.add(posts);
    { let best = null, bd = 1e9; for (const r of roads) { if (r.w < 5) continue; for (let s = 0; s < r.p.length - 1; s++) { const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1]; for (const t of [0.25, 0.5, 0.75]) { const x = ax + (bx - ax) * t, z = az + (bz - az) * t; const d = Math.hypot(x - ct[0], z - ct[1]); if (d > 28 && d < 60 && Math.abs(d - 35) < bd && !hitsBuilding(x, z, 2)) { bd = Math.abs(d - 35); best = [x, z, Math.atan2(ct[0] - x, ct[1] - z)]; } } } }
      if (best) { D.spawn = [best[0], -best[1], best[2]]; reset(); const vg = npcs[0]; if (vg) { const [vx, vz] = freeSpot(best[0] + Math.cos(best[2]) * 5, best[1] - Math.sin(best[2]) * 5); vg.position.set(vx, heightAt(vx, vz) + 0.05, vz); } } }
    for (const hgt of [0.75, 1.2]) { const rail = new THREE.Mesh(new THREE.TorusGeometry(6.7, 0.035, 6, 60), new THREE.MeshStandardMaterial({ color: 0x2f6b4a, roughness: 0.5, metalness: 0.4 })); rail.rotation.x = Math.PI / 2; rail.position.y = hgt; g.add(rail); }
  }
  // --- traffic police booths + thatched umbrella on other junctions near the bazaar ---
  const lmAB = lm('Aberdeen Bazaar') || ct;
  const others = lmAB ? findJunctions(MAJ, lmAB, 700).filter((j) => !ct || Math.hypot(j.x - ct[0], j.z - ct[1]) > 40) : [];
  const drumTex = canvasTex(1024, 128, (g) => { g.fillStyle = '#fbfbf7'; g.fillRect(0, 0, 1024, 128); g.fillStyle = '#20307a'; g.font = 'bold 64px serif'; g.textAlign = 'center'; g.fillText('TRAFFIC POLICE', 300, 88); g.fillText('TRAFFIC POLICE', 812, 88); });
  const stripeTex = canvasTex(256, 64, (g) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f4f4f0' : '#1f2a5c'; g.fillRect(i * 32, 0, 32, 64); } });
  const straw = canvasTex(256, 256, (g) => { g.fillStyle = '#8a6a3c'; g.fillRect(0, 0, 256, 256); for (let i = 0; i < 1600; i++) { g.strokeStyle = `rgba(${rnd(80, 190)},${rnd(60, 140)},${rnd(30, 70)},0.7)`; const x = rnd(0, 256), y = rnd(0, 256); g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-3, 3), y + rnd(8, 20)); g.stroke(); } });
  others.slice(0, 4).forEach((j, i) => {
    const g = new THREE.Group(); g.position.set(j.x, heightAt(j.x, j.z), j.z); scene.add(g); extraCols.push([j.x, j.z, 2.0]); (window.__booths = window.__booths || []).push([j.x, j.z]);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.6, 0.45, 24, 1, true), new THREE.MeshStandardMaterial({ map: stripeTex, side: THREE.DoubleSide })); base.position.y = 0.45; g.add(base);
    const top = new THREE.Mesh(new THREE.CircleGeometry(1.5, 24), new THREE.MeshStandardMaterial({ color: 0xdedede })); top.rotation.x = -Math.PI / 2; top.position.y = 0.67; g.add(top);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 3.2, 8), new THREE.MeshStandardMaterial({ map: stripeTex })); pole.position.y = 2.2; pole.castShadow = true; g.add(pole);
    if (i % 2 === 0) {
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 0.55, 32, 1, true), new THREE.MeshStandardMaterial({ map: drumTex, side: THREE.DoubleSide })); drum.position.y = 3.6; g.add(drum);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(1.6, 0.5, 32), new THREE.MeshStandardMaterial({ color: 0xe8e8e8 })); cap.position.y = 4.1; cap.castShadow = true; g.add(cap);
      for (let k = 0; k < 14; k++) { const a = k / 14 * Math.PI * 2; const b = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.8, 0.04), new THREE.MeshStandardMaterial({ color: 0x1f2a5c })); b.position.set(Math.sin(a) * 1.3, 1.1, Math.cos(a) * 1.3); g.add(b); }
    } else {
      const um = new THREE.Mesh(new THREE.ConeGeometry(2.0, 0.9, 16, 1, true), new THREE.MeshStandardMaterial({ map: straw, side: THREE.DoubleSide, roughness: 1 })); um.position.y = 3.9; um.castShadow = true; g.add(um);
    }
  });
  // --- tin roofs on the low bazaar buildings ---
  const corr = canvasTex(64, 64, (g) => { for (let x = 0; x < 64; x++) { const v = 200 + 55 * Math.sin(x / 64 * Math.PI * 8); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, 64); } for (let i = 0; i < 80; i++) { g.fillStyle = `rgba(90,45,20,${rnd(0.05, 0.2)})`; g.fillRect(rnd(0, 64), rnd(0, 64), rnd(2, 10), rnd(4, 20)); } });
  const roofCols = [0x2f6db3, 0x3a7bd5, 0x2a5d9c, 0xa8322a, 0x8b3a2a, 0x2e7d4f, 0x3f8f5a, 0x9aa0a6, 0xb4b8bc, 0x7d8288, 0x6b4a3a, 0x8f5a3a].map((c) => new THREE.Color(c));
  const pos = [], colA = [];
  D.buildings.forEach(([flat, base, top], bi) => {
    if (!hasTin(bi, top - base)) return;
    const p = []; for (let k = 0; k < flat.length; k += 2) p.push([flat[k], -flat[k + 1]]);
    let best = 0, ang = 0; for (let k = 0; k < p.length; k++) { const q = p[(k + 1) % p.length]; const l = Math.hypot(q[0] - p[k][0], q[1] - p[k][1]); if (l > best) { best = l; ang = Math.atan2(q[1] - p[k][1], q[0] - p[k][0]); } }
    const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux; let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const [x, z] of p) { const u = x * ux + z * uz, v = x * vx + z * vz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    u0 -= 0.5; u1 += 0.5; v0 -= 0.5; v1 += 0.5; const L = u1 - u0, W = v1 - v0; if (W < 3 || W > 26) return;
    const h = Math.min(2.6, W * 0.3), y = top + 0.05, vm = (v0 + v1) / 2, r0 = u0 + Math.min(W / 2, L / 2), r1 = u1 - Math.min(W / 2, L / 2);
    const P = (u, v, yy) => [u * ux + v * vx, yy, u * uz + v * vz];
    const A = P(u0, v0, y), B = P(u1, v0, y), C = P(u1, v1, y), Dd = P(u0, v1, y), R0 = P(r0, vm, y + h), R1 = P(r1, vm, y + h);
    const tri = (a, b, c) => pos.push(...a, ...b, ...c);
    tri(A, B, R1); tri(A, R1, R0); tri(C, Dd, R0); tri(C, R0, R1); tri(B, C, R1); tri(Dd, A, R0);
    const cc = roofCols[Math.floor(Math.random() * roofCols.length)]; for (let k = 0; k < 18; k++) colA.push(cc.r, cc.g, cc.b);
  });
  if (pos.length) {
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); rg.setAttribute('color', new THREE.Float32BufferAttribute(colA, 3)); rg.computeVertexNormals();
    const rm = new THREE.MeshStandardMaterial({ vertexColors: true, map: corr, roughness: 0.55, metalness: 0.35, side: THREE.DoubleSide }); worldMap(rm, 0.35);
    const roofMesh = new THREE.Mesh(rg, rm); roofMesh.castShadow = true; roofMesh.receiveShadow = true; scene.add(roofMesh);
  }
  // --- direction gantry on the main road nearest Marina Park ---
  const lmMP = lm('Marina Park');
  if (lmMP) {
    let bestR = null, bd = 1e9, bs = 0; for (const r of roads) { if (!MAJ.includes(r.k)) continue; r.p.forEach(([x, z], s) => { const d = Math.hypot(x - lmMP[0], z - lmMP[1]); if (d < bd && s < r.p.length - 1) { bd = d; bestR = r; bs = s; } }); }
    if (bestR && bd < 400) {
      const [ax, az] = bestR.p[bs], [bx, bz] = bestR.p[bs + 1], L = Math.hypot(bx - ax, bz - az) || 1, fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx;
      const px = ax - nx * (bestR.w / 2 + 1), pz = az - nz * (bestR.w / 2 + 1), y = heightAt(px, pz);
      const g = new THREE.Group(); g.position.set(px, y, pz); g.rotation.y = Math.atan2(fx, fz); scene.add(g); extraCols.push([px, pz, 0.6]);
      const wm = new THREE.MeshStandardMaterial({ color: 0xd9d9d6, roughness: 0.6 });
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.45, 7, 0.45), wm); post.position.y = 3.5; post.castShadow = true; g.add(post);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(bestR.w * 0.75, 0.4, 0.4), wm); arm.position.set(bestR.w * 0.37, 6.8, 0); arm.castShadow = true; g.add(arm);
      const signTex = canvasTex(512, 300, (c) => { c.fillStyle = '#1d4f9a'; c.fillRect(0, 0, 512, 300); c.strokeStyle = '#fff'; c.lineWidth = 6; c.strokeRect(8, 8, 496, 284); c.fillStyle = '#fff'; c.font = 'bold 30px sans-serif';
        const rows = [['अबरडीन बाज़ार', 'ABERDEEN BAZAAR', '↑'], ['नेताजी स्टेडियम', 'NETAJI STADIUM', '↰'], ['सेल्युलर जेल', 'CELLULAR JAIL', '→']];
        rows.forEach(([hi, en, ar], i) => { const yy = 40 + i * 90; c.font = '24px sans-serif'; c.fillText(hi, 28, yy + 10); c.font = 'bold 30px sans-serif'; c.fillText(en, 28, yy + 46); c.font = 'bold 54px sans-serif'; c.fillText(ar, 430, yy + 44); if (i < 2) { c.fillRect(20, yy + 62, 472, 3); } }); });
      const board = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.1), new THREE.MeshStandardMaterial({ map: signTex, side: THREE.DoubleSide })); board.position.set(bestR.w * 0.55, 5.4, 0.22); board.rotation.y = Math.PI; g.add(board);
    }
  }
  // --- seafront: low white walls with green railing + red-flowering gulmohar trees ---
  const walls = [], guls = [];
  for (const r of roads) { if (!MAJ.includes(r.k)) continue;
    for (let s = 0; s < r.p.length - 1; s++) { const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 2) continue; const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx;
      for (const side of [-1, 1]) { const mx = (ax + bx) / 2 + nx * side * 14, mz = (az + bz) / 2 + nz * side * 14; const seaSide = heightAt(mx, mz) < 0.6;
        if (seaSide) walls.push([(ax + bx) / 2 + nx * side * (r.w / 2 + 0.9), (az + bz) / 2 + nz * side * (r.w / 2 + 0.9), Math.atan2(fx, fz), L]);
        for (let d = rnd(4, 20); d < L; d += rnd(22, 40)) { const x = ax + fx * d + nx * side * (r.w / 2 + 4), z = az + fz * d + nz * side * (r.w / 2 + 4); if (heightAt(x, z) > 0.8 && heightAt(x, z) < 14 && !hitsBuilding(x, z, 3) && !onAnyRoad(x, z, 2.5) && guls.length < 70 && heightAt(x, z) < 7 && Math.random() < 0.5) guls.push([x, z]); } } } }
  if (walls.length) {
    const wg = new THREE.BoxGeometry(0.3, 0.8, 1); const wm2 = new THREE.InstancedMesh(wg, new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.85 }), walls.length);
    const rg2 = new THREE.BoxGeometry(0.06, 0.06, 1); const rm2 = new THREE.InstancedMesh(rg2, new THREE.MeshStandardMaterial({ color: 0x2e8b6a, roughness: 0.5, metalness: 0.3 }), walls.length * 2);
    walls.forEach(([x, z, a, len], i) => { const y = heightAt(x, z); dummy.position.set(x, y + 0.6, z); dummy.rotation.set(0, a, 0); dummy.scale.set(1, 1, len); dummy.updateMatrix(); wm2.setMatrixAt(i, dummy.matrix);
      for (const k of [0, 1]) { dummy.position.set(x, y + 1.25 + k * 0.35, z); dummy.updateMatrix(); rm2.setMatrixAt(i * 2 + k, dummy.matrix); } });
    wm2.castShadow = true; wm2.receiveShadow = true; scene.add(wm2, rm2);
  }
  if (guls.length) {
    const blobs = []; for (let k = 0; k < 6; k++) { const s = new THREE.IcosahedronGeometry(rnd(1.6, 2.4), 1); s.scale(1.25, 0.6, 1.25); s.translate(rnd(-2.2, 2.2), rnd(6.2, 7.6), rnd(-2.2, 2.2)); blobs.push(s); }
    const cg = mergeGeometries(blobs); const n = cg.attributes.position.count, col = new Float32Array(n * 3); const red = new THREE.Color(0xe8572a), grn = new THREE.Color(0x3f7f34), grn2 = new THREE.Color(0x4f8f3c);
    for (let k = 0; k < n; k++) { const rr = Math.random(); const c = rr < 0.22 ? red : rr < 0.6 ? grn : grn2; col.set([c.r, c.g, c.b], k * 3); } cg.setAttribute('color', new THREE.BufferAttribute(col, 3)); cg.computeVertexNormals();
    const tg = new THREE.CylinderGeometry(0.22, 0.35, 6.5, 6); tg.translate(0, 3.25, 0);
    const cm = new THREE.InstancedMesh(cg, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), guls.length), tm = new THREE.InstancedMesh(tg, new THREE.MeshStandardMaterial({ color: 0x5b4636 }), guls.length);
    guls.forEach(([x, z], i) => { dummy.position.set(x, heightAt(x, z) - 0.2, z); dummy.rotation.set(0, rnd(0, 6), 0); const s = rnd(0.8, 1.2); dummy.scale.set(s, s, s); dummy.updateMatrix(); cm.setMatrixAt(i, dummy.matrix); tm.setMatrixAt(i, dummy.matrix); });
    cm.castShadow = true; tm.castShadow = true; scene.add(cm, tm);
  }
  // --- bazaar life: parked scooters, tarp stalls, people ---
  const bz = lmAB; const bazRoads = roads.filter((r) => r.w >= 5 && bz && r.p.some(([x, z]) => Math.hypot(x - bz[0], z - bz[1]) < 350));
  let parked = 0; const stalls = [];
  for (const r of bazRoads) for (let s = 0; s < r.p.length - 1; s++) {
    const [ax, az] = r.p[s], [bx, bz2] = r.p[s + 1], L = Math.hypot(bx - ax, bz2 - az); if (L < 6) continue; const fx = (bx - ax) / L, fz = (bz2 - az) / L, nx = -fz, nz = fx;
    for (let d = rnd(2, 8); d < L - 2; d += rnd(5, 14)) { const side = Math.random() < 0.5 ? -1 : 1, x = ax + fx * d + nx * side * (r.w / 2 + 0.6), z = az + fz * d + nz * side * (r.w / 2 + 0.6);
      if (hitsBuilding(x, z, 0.5) || heightAt(x, z) < 0.6 || onAnyRoad(x, z, 0.3) || nearRing(x, z, 10)) continue;
      if (Math.random() < 0.6 && M.scooter && parked < 45) { const k = Math.floor(rnd(2, 5)); for (let q = 0; q < k && parked < 45; q++) { const sc = fit(M.scooter.clone(), 1.85, 'h', ROT.scooter, true); sc.position.set(x + fx * q * 0.9, heightAt(x, z) + 0.25, z + fz * q * 0.9); sc.rotation.y = Math.atan2(nx * side, nz * side) + 0.5; scene.add(sc); parked++; } }
      else if (stalls.length < 40) stalls.push([x, z, Math.atan2(fx, fz)]);
    }
  }
  const tarpCols = [0x2f6fb5, 0x2f6fb5, 0x3a8a4a, 0xd04a2f, 0xe0b23a];
  for (const [x, z, a] of stalls) {
    const g = new THREE.Group(); g.position.set(x, heightAt(x, z) + 0.25, z); g.rotation.y = a; scene.add(g); extraCols.push([x, z, 1.0]);
    const table = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.9, 2.0), new THREE.MeshStandardMaterial({ color: 0x6b4a32 })); table.position.y = 0.45; table.castShadow = true; g.add(table);
    for (let k = 0; k < 10; k++) { const it = new THREE.Mesh(new THREE.BoxGeometry(0.22, rnd(0.15, 0.4), 0.22), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(rnd(0, 1), 0.6, 0.5) })); it.position.set(rnd(-0.4, 0.4), 1.0, rnd(-0.9, 0.9)); g.add(it); }
    const tarp = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.6), new THREE.MeshStandardMaterial({ color: tarpCols[Math.floor(Math.random() * tarpCols.length)], side: THREE.DoubleSide, roughness: 0.6 })); tarp.rotation.set(-Math.PI / 2 + 0.25, 0, Math.PI / 2); tarp.position.y = 2.3; tarp.castShadow = true; g.add(tarp);
  }
  const body = new THREE.CapsuleGeometry(0.22, 0.85, 3, 8); body.translate(0, 0.75, 0); const head = new THREE.SphereGeometry(0.13, 10, 8); head.translate(0, 1.55, 0);
  const pplCount = 90; const bodyM = new THREE.InstancedMesh(body, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), pplCount), headM = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ color: 0x5a3b28, roughness: 0.7 }), pplCount);
  const cloth = [0xd23f6a, 0xf4f1ea, 0x2c5aa0, 0xe8a33c, 0x6b8f3a, 0x8e44ad, 0xc0392b, 0x34495e, 0xffffff, 0x16a085];
  const walkRoads = bazRoads.length ? bazRoads : roads.filter((r) => r.w >= 5);
  for (let i = 0; i < pplCount && walkRoads.length; i++) { const r = walkRoads[Math.floor(Math.random() * walkRoads.length)]; people.push({ r, s: Math.floor(Math.random() * (r.p.length - 1)), t: Math.random(), dir: Math.random() < 0.5 ? 1 : -1, side: Math.random() < 0.5 ? -1 : 1, v: rnd(0.9, 1.5), ph: rnd(0, 6) }); bodyM.setColorAt(i, new THREE.Color(cloth[i % cloth.length])); }
  bodyM.castShadow = true; scene.add(bodyM, headM); window.__ppl = { bodyM, headM, dummy };
  addEventListener('keydown', (e) => { if (e.code === 'KeyO') { overcast = !overcast; applyAtmos(); } });
  applyAtmos();
}
function stepPeople() { if (window.__ppl2) return stepPeople2();
  const P = window.__ppl; if (!P) return; const { bodyM, headM, dummy } = P; const dt = window.__dt || 1 / 60;
  people.forEach((c, i) => {
    const p = c.r.p; let [ax, az] = p[c.s], [bx, bz] = p[c.s + 1]; const L = Math.hypot(bx - ax, bz - az) || 1;
    c.t += c.v * dt / L * c.dir; if (c.t > 1 || c.t < 0) { c.s += c.dir; c.t = c.dir > 0 ? 0 : 1; if (c.s < 0 || c.s >= p.length - 1) { c.s = Math.max(0, Math.min(p.length - 2, c.s)); if (!walkOn(c)) { c.dir *= -1; c.t = c.dir > 0 ? 0 : 1; } } return; }
    const nx = -(bz - az) / L, nz = (bx - ax) / L, off = c.r.w / 2 + 0.9; const x = ax + (bx - ax) * c.t + nx * off * c.side, z = az + (bz - az) * c.t + nz * off * c.side;
    c.ph += dt * 7; dummy.position.set(x, heightAt(x, z) + 0.2 + Math.abs(Math.sin(c.ph)) * 0.04, z); dummy.rotation.set(0, Math.atan2((bx - ax) * c.dir, (bz - az) * c.dir), Math.sin(c.ph) * 0.04); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
    bodyM.setMatrixAt(i, dummy.matrix); headM.setMatrixAt(i, dummy.matrix);
  });
  bodyM.instanceMatrix.needsUpdate = true; headM.instanceMatrix.needsUpdate = true;
}

// ---------- v0.5.0: missions, GPS, street fares, realism ----------
// story jobs with Vicky, Pinky, Shankar Mama and Tiger, a road-graph GPS, passengers that ride in the auto,
// traffic that brakes for you and can be hit, auto condition + passenger comfort, fines, engine sound, save game
const HS = { state: 'free', cash: 0, done: [], fares: 0, odo: 0, muted: false, m: null, step: 0, timer: 0, comfort: 100, cond: 100,
  target: null, targetKind: null, route: null, routeLen: 0, routeT: 0, dlg: null, banner: null, fare: null, hail: null, hailT: 25,
  fineCD: 0, crashCD: 0, prevSpeed: 0, shake: 0, shakeOff: new THREE.Vector3(), holdT: 0, rival: null, countdown: 0, journal: false,
  passenger: null, start: null, prevAtmos: null, resetArm: 0, hudT: 0, toastT: 0, nextWarn: 0 };
const SAVE_KEY = 'pbh_save_v1';
function saveGame() { try { localStorage.setItem(SAVE_KEY, JSON.stringify({ cash: HS.cash, done: HS.done, fares: HS.fares, odo: HS.odo, muted: HS.muted })); } catch (e) {} }
function loadGame() { try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); if (s) { HS.cash = s.cash || 0; HS.done = s.done || []; HS.fares = s.fares || 0; HS.odo = s.odo || 0; HS.muted = !!s.muted; } } catch (e) {} }
const rupees = (n) => '₹' + Math.round(n).toLocaleString('en-IN');

// ---- road graph + A* GPS ----
const GR = { nodes: [], map: new Map(), main: 0 };
function buildGraph() {
  const skip = ['steps', 'path', 'footway', 'pedestrian', 'runway', 'taxiway', 'cycleway', 'track'];
  const obst = extraCols.filter((c) => c[2] >= 2 && c[2] <= 5).map((c) => [c[0], c[1], c[2] + 3]); // police booths + Clock Tower: route around them
  const around = (x, z) => { for (const [ox, oz, r] of obst) { const d = Math.hypot(x - ox, z - oz); if (d < r) { const k = r / (d || 0.01); return [ox + (x - ox) * k, oz + (z - oz) * k]; } } return [x, z]; };
  const id = (x0, z0, w) => { const k = Math.round(x0) + ':' + Math.round(z0); let i = GR.map.get(k); if (i === undefined) { const [x, z] = around(x0, z0); i = GR.nodes.length; GR.map.set(k, i); GR.nodes.push({ x, z, e: [], w: 0, c: -1 }); } GR.nodes[i].w = Math.max(GR.nodes[i].w, w); return i; };
  const link = (a, b) => { if (a === b) return; const A = GR.nodes[a], Bn = GR.nodes[b], L = Math.hypot(A.x - Bn.x, A.z - Bn.z); A.e.push([b, L]); Bn.e.push([a, L]); };
  for (const r of roads) {
    if (skip.includes(r.k) || r.p.length < 2) continue;
    let prev = id(r.p[0][0], r.p[0][1], r.w);
    for (let s = 1; s < r.p.length; s++) {
      const [ax, az] = r.p[s - 1], [bx, bz] = r.p[s], L = Math.hypot(bx - ax, bz - az), near = obst.some(([ox, oz, rr]) => segDist(ox, oz, ax, az, bx, bz) < rr + 4), n = Math.max(1, Math.ceil(L / (near ? 2.5 : 15)));
      for (let k = 1; k <= n; k++) { const t = k / n; const cur = id(ax + (bx - ax) * t, az + (bz - az) * t, r.w); link(prev, cur); prev = cur; }
    }
  }
  // the Clock Tower ring joins every road that touches it
  if (window.__ring) {
    const [rx, rz, rr] = window.__ring, K = 28, RR = 11, ring = [];
    // no shortcuts across the island: drop road links that pass near the tower
    for (const n of GR.nodes) n.e = n.e.filter(([v]) => segDist(rx, rz, n.x, n.z, GR.nodes[v].x, GR.nodes[v].z) > 6.5);
    for (let k = 0; k < K; k++) { const an = k / K * Math.PI * 2; ring.push(GR.nodes.length); GR.nodes.push({ x: rx + Math.sin(an) * RR, z: rz + Math.cos(an) * RR, e: [], w: 8, c: -1, ring: true }); }
    for (let k = 0; k < K; k++) link(ring[k], ring[(k + 1) % K]);
    GR.nodes.forEach((n, i) => { if (ring.includes(i) || Math.hypot(n.x - rx, n.z - rz) > rr + 7) return; let best = ring[0], bd = 1e9; for (const j of ring) { const dd = Math.hypot(GR.nodes[j].x - n.x, GR.nodes[j].z - n.z); if (dd < bd) { bd = dd; best = j; } } link(i, best); });
  }
  // roads that run into buildings (map data vs. generated shophouses) are not drivable: drop them
  let cut = 0;
  for (const n of GR.nodes) { n.bad = hitsBuilding(n.x, n.z, 0.6); }
  for (const n of GR.nodes) n.e = n.e.filter(([v]) => { const m = GR.nodes[v]; if (n.bad || m.bad) { cut++; return false; } const L = Math.hypot(m.x - n.x, m.z - n.z), k = Math.ceil(L / 2); for (let s = 1; s < k; s++) { const t = s / k; if (hitsBuilding(n.x + (m.x - n.x) * t, n.z + (m.z - n.z) * t, 0.6)) { cut++; return false; } } return true; });
  console.log('road links blocked by buildings', cut / 2);
  // connected components: targets snap to the biggest one
  let best = 0, bestN = 0, c = 0;
  for (let i = 0; i < GR.nodes.length; i++) { if (GR.nodes[i].c >= 0) continue; let n = 0; const st = [i]; GR.nodes[i].c = c;
    while (st.length) { const u = st.pop(); n++; for (const [v] of GR.nodes[u].e) if (GR.nodes[v].c < 0) { GR.nodes[v].c = c; st.push(v); } }
    if (n > bestN) { bestN = n; best = c; } c++; }
  GR.main = best;
  console.log('road graph', GR.nodes.length, 'nodes, main component', bestN);
}
function nearestNode(x, z, mainOnly) {
  let bi = -1, bd = 1e18;
  for (let i = 0; i < GR.nodes.length; i++) { const n = GR.nodes[i]; if ((mainOnly && (n.c !== GR.main || n.ring || (typeof nearRing === "function" && nearRing(n.x, n.z, 6)))) || n.bad || !n.e.length) continue; const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd && !extraHit(n.x, n.z)) { bd = d; bi = i; } }
  return bi;
}
function astar(s, t) {
  const N = GR.nodes; if (s < 0 || t < 0) return null; if (s === t) return [s];
  const g = new Float64Array(N.length).fill(Infinity), from = new Int32Array(N.length).fill(-1), closed = new Uint8Array(N.length);
  const T = N[t], h = (i) => Math.hypot(N[i].x - T.x, N[i].z - T.z);
  const heap = []; const push = (it) => { heap.push(it); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  g[s] = 0; push([h(s), s]);
  while (heap.length) { const [, u] = pop(); if (closed[u]) continue; if (u === t) break; closed[u] = 1;
    for (const [v, L] of N[u].e) { const ng = g[u] + L; if (ng < g[v]) { g[v] = ng; from[v] = u; push([ng + h(v), v]); } } }
  if (from[t] < 0) return null;
  const path = []; for (let u = t; u !== -1; u = from[u]) path.push(u); return path.reverse();
}
function routeLength(ids) { let L = 0; for (let i = 1; i < ids.length; i++) L += Math.hypot(GR.nodes[ids[i]].x - GR.nodes[ids[i - 1]].x, GR.nodes[ids[i]].z - GR.nodes[ids[i - 1]].z); return L; }
function routeBetween(a, b) { const p = astar(nearestNode(a[0], a[1], false), nearestNode(b[0], b[1], true)); return p ? p : null; }
function roadside(i, side = 1) {
  const n = GR.nodes[i]; const nb = n.e.length ? GR.nodes[n.e[0][0]] : null; if (!nb) return [n.x, n.z];
  const L = Math.hypot(nb.x - n.x, nb.z - n.z) || 1, px = -(nb.z - n.z) / L, pz = (nb.x - n.x) / L;
  for (const off of [(n.w || 6) / 2 + 1.6, (n.w || 6) / 2 + 3]) for (const sd of [side, -side]) { const x = n.x + px * off * sd, z = n.z + pz * off * sd; if (!hitsBuilding(x, z, 0.8) && heightAt(x, z) > 0.5 && !extraHit(x, z)) return [x, z]; }
  return [n.x, n.z];
}
const placeOf = (name) => { const q3 = window.__places3 && window.__places3[name]; if (q3) return q3; const p = lm(name); if (!p) return null; const i = nearestNode(p[0], p[1], true); return i < 0 ? p : [GR.nodes[i].x, GR.nodes[i].z]; };
const spotAt = (name) => { const p = lm(name); if (!p) return null; const i = nearestNode(p[0], p[1], true); return i < 0 ? p : roadside(i); };

// ---- story jobs ----
const MISSIONS = [
  { id: 'm1', title: 'Pehli Sawari', sub: 'First ride of the day', giver: 'vicky', pay: 150, pace: 6,
    intro: [['Vicky', 'Arre bhai! First day on the auto? Perfect timing.'], ['Vicky', 'Drop me at Marina Park, my shift at the café starts soon. Drive gently, okay?'], ['Tip', 'Follow the blue GPS line on the minimap. Stop inside the yellow beacon to drop your passenger.']],
    steps: [{ go: 'Marina Park', text: 'Drop Vicky at Marina Park', drop: true }],
    outro: [['Vicky', 'Not bad for a first-timer! Come find me here later, I might need you again.']] },
  { id: 'm2', title: 'Bazaar Run', sub: 'Shopping with Pinky', giver: 'pinky', pay: 300, pace: 6.5,
    intro: [['Pinky', 'Uff, the bazaar is so crowded today! Auto! Auto!'], ['Pinky', 'First the sweet shop near the Clock Tower. Wait while I grab the laddoos, then take me home to Delanipur.']],
    steps: [{ go: 'Clock Tower', text: 'Wait at the Clock Tower sweet shop', hold: 5 }, { go: 'Delanipur', text: 'Take Pinky home to Delanipur', drop: true }],
    outro: [['Pinky', 'Thank you bhaiya! Keep the change.']] },
  { id: 'm3', title: 'Machli Express', sub: 'Fresh catch for Phoenix Bay', giver: 'shankar_mama', pay: 450, pace: 7.5, cargo: 'Fish freshness', spoil: 0.07,
    intro: [['Shankar Mama', 'Beta! The morning catch is in and the ice is already melting.'], ['Shankar Mama', 'Get me and these fish to the Phoenix Bay market, fast! Every bump bruises my tuna.']],
    steps: [{ go: 'Phoenix Bay', text: 'Rush the fish to Phoenix Bay market', drop: true }],
    outro: [['Shankar Mama', 'Shabash! Still fresh. You have a future in this business.']] },
  { id: 'm4', title: "Tiger's Challenge", sub: 'Race to the Cellular Jail', giver: 'tiger', pay: 600, race: true,
    intro: [['Tiger', 'So you are the new auto-wala everyone is talking about?'], ['Tiger', 'My scooter against your rickshaw. First one to the Cellular Jail gate wins. Loser buys chai.']],
    steps: [{ go: 'Cellular Jail', text: 'Beat Tiger to the Cellular Jail', drop: true }],
    outro: [['Tiger', 'What?! In a three-wheeler? ...Fine. Chai is on me.']] },
  { id: 'm5', title: 'Heritage Tour', sub: 'Tourists at the Cellular Jail', giver: 'tourist', pay: 700, pace: 6, smooth: true,
    intro: [['Tourist', 'Hello! Can you show us the island? Our ferry to Havelock leaves tomorrow.'], ['Tourist', 'Atlanta Point for the view first, then the water sports complex. Smooth driving please, my wife gets motion sick!']],
    steps: [{ go: 'Atlanta Point', text: 'Stop at Atlanta Point for the view', hold: 6 }, { go: 'Rajiv Gandhi Water Sports Complex', text: 'Drop the tourists at the Water Sports Complex', drop: true }],
    outro: [['Tourist', 'Wonderful! Five stars. Here is a little extra for you.']] },
  { id: 'm6', title: 'Barish Ki Raat', sub: 'A rainy night errand', giver: 'vicky', pay: 800, pace: 6, night: true, rain: true,
    intro: [['Vicky', 'Bhai, thank god you are here. Ma has a fever and the chemist closes soon.'], ['Vicky', 'Aberdeen Bazaar chemist first, then home to Goal Ghar. The roads are slippery, be careful!']],
    steps: [{ go: 'Aberdeen Bazaar', text: 'Wait at the Aberdeen Bazaar chemist', hold: 5 }, { go: 'Goal Ghar', text: 'Get Vicky home to Goal Ghar', drop: true }],
    outro: [['Vicky', 'You are a lifesaver. Ma says you must come for dinner on Sunday.']] },
  { id: 'm7', title: 'The Big Hustle', sub: "Shankar Mama's collection round", giver: 'shankar_mama', pay: 1500, pace: 6.8,
    intro: [['Shankar Mama', 'Beta, half of Port Blair owes me money. Today we collect all of it.'], ['Shankar Mama', 'Junglighat, Delanipur, the Cellular Jail, then back to the Clock Tower. Chalo!']],
    steps: [{ go: 'Junglighat', text: 'Collect the money at Junglighat', hold: 4 }, { go: 'Delanipur', text: 'Collect the money at Delanipur', hold: 4 }, { go: 'Cellular Jail', text: 'Collect the money at the Cellular Jail', hold: 4 }, { go: 'Clock Tower', text: 'Bring Shankar Mama back to the Clock Tower', drop: true }],
    outro: [['Shankar Mama', 'Every rupee collected! From today, you are the King of Port Blair autos.']] },
];
const HOME = { shankar_mama: 'Junglighat', pinky: 'Aberdeen Bazaar', tiger: 'Phoenix Bay', tourist: 'Cellular Jail' };
const NAMES = { vicky: 'Vicky', shankar_mama: 'Shankar Mama', pinky: 'Pinky', tiger: 'Tiger', tourist: 'Tourists' };
const nextMission = () => MISSIONS.find((m) => !HS.done.includes(m.id)) || null;
const npcBy = (k) => npcs.find((g) => g.userData.key === k) || (k === 'tourist' ? HS.tourist : null);

// ---- people helpers ----
function addLabel(g, text, color) {
  const d = document.createElement('div'); d.textContent = text; d.style.cssText = 'position:fixed;transform:translate(-50%,-100%);padding:3px 10px;border-radius:12px;background:rgba(0,0,0,.6);font:600 13px system-ui;pointer-events:none;white-space:nowrap;color:' + color;
  document.body.appendChild(d); labels.push([g, d]); g.userData.labelEl = d; return d;
}
function makePerson(cloth, label, color) {
  if (typeof makePerson2 === 'function') return makePerson2(cloth, label, color);
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.8, 4, 10), new THREE.MeshStandardMaterial({ color: cloth, roughness: 0.85 })); body.position.y = 0.72; body.castShadow = true; g.add(body);
  const legs = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 0.55, 8), new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.9 })); legs.position.y = 0.28; g.add(legs);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), new THREE.MeshStandardMaterial({ color: 0x6b4630, roughness: 0.7 })); head.position.y = 1.5; head.castShadow = true; g.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x15110e })); hair.position.y = 1.52; g.add(hair);
  const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.5, 3, 6), body.material); arm.position.set(0.26, 1.45, 0); arm.rotation.z = -0.35; g.add(arm); g.userData.arm = arm;
  scene.add(g); if (label) addLabel(g, label, color || '#fff');
  return g;
}
function placeNpc(g, p, face) {
  if (!g || !p) return; scene.add(g); g.userData.riding = false; g.visible = true; g.scale.setScalar(1);
  g.position.set(p[0], heightAt(p[0], p[1]) + 0.05, p[1]); g.rotation.set(0, face !== undefined ? face : Math.atan2(car.x - p[0], car.z - p[1]), 0);
  if (g.userData.col) { g.userData.col[0] = p[0]; g.userData.col[1] = p[1]; g.userData.col[2] = 0.7; }
}
function board(g) {
  if (!g) return; if (g.userData.col) g.userData.col[2] = 0;
  g.userData.riding = true; auto.add(g); g.position.set(0, 0.38, -0.62); g.rotation.set(0, 0, 0); g.scale.setScalar(0.78);
  if (g.userData.arm) g.userData.arm.rotation.z = -0.35; HS.passenger = g; sndTone([[660, 0, 0.08], [880, 0.09, 0.1]], 0.12);
}
function alight(g, p) { if (!g) return; placeNpc(g, p || roadside(Math.max(0, nearestNode(car.x, car.z, false)))); if (HS.passenger === g) HS.passenger = null; }
function placeCast() {
  // put everyone where the story left them, on the roadside near their landmark
  for (const g of npcs) if (g.userData.col) g.userData.col[2] = 0;
  const where = {}; for (const m of MISSIONS) if (HS.done.includes(m.id)) { const g2 = m.endAt || m.steps[m.steps.length - 1].go; if (g2) where[m.giver] = g2; }
  for (const g of npcs) {
    const k = g.userData.key, at = where[k] || HOME[k];
    if (at) placeNpc(g, spotAt(at));
    else { const i = nearestNode(g.position.x, g.position.z, true); placeNpc(g, i >= 0 ? roadside(i) : [g.position.x, g.position.z]); }
  }
  if (!HS.done.includes('m5')) { if (!HS.tourist) { HS.tourist = makePerson(0xe8a33c, 'Tourists', '#9be7ff'); HS.tourist.userData.key = 'tourist'; HS.tourist.userData.col = [0, 0, 0]; extraCols.push(HS.tourist.userData.col); } placeNpc(HS.tourist, spotAt('Cellular Jail')); }
  else if (HS.tourist) HS.tourist.visible = false;
}

// ---- markers: beacon on the target, spinning diamond over whoever has a job for you ----
let beacon, beaconRing, giverMark, hailMark;
function makeMarkers() {
  const grad = cnv(4, 128), gg = grad.getContext('2d'), gr = gg.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,1)'); gg.fillStyle = gr; gg.fillRect(0, 0, 4, 128);
  const at = new THREE.CanvasTexture(grad);
  beacon = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 70, 32, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd23f, alphaMap: at, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
  beacon.geometry.translate(0, 35, 0); beacon.visible = false; beacon.renderOrder = 5; scene.add(beacon);
  beaconRing = new THREE.Mesh(new THREE.RingGeometry(4.0, 4.8, 48), new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  beaconRing.rotation.x = -Math.PI / 2; beaconRing.visible = false; scene.add(beaconRing);
  const dia = new THREE.OctahedronGeometry(0.42, 0); dia.scale(1, 1.5, 1);
  giverMark = new THREE.Mesh(dia, new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffa800, emissiveIntensity: 0.9, roughness: 0.3 })); giverMark.visible = false; scene.add(giverMark);
  hailMark = new THREE.Mesh(dia, new THREE.MeshStandardMaterial({ color: 0x5dff8a, emissive: 0x22aa44, emissiveIntensity: 0.9, roughness: 0.3 })); hailMark.visible = false; scene.add(hailMark);
}
function setTarget(p, kind) { HS.target = p; HS.targetKind = kind; HS.route = null; HS.routeT = 0; }

// ---- sound ----
const SND = { ctx: null };
function sndInit() {
  if (SND.ctx) { if (SND.ctx.state === 'suspended') SND.ctx.resume(); return; }
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)(); SND.ctx = c;
    const master = c.createGain(); master.gain.value = HS.muted ? 0 : gameVol(); master.connect(c.destination); SND.master = master;
    const o1 = c.createOscillator(); o1.type = 'sawtooth'; const o2 = c.createOscillator(); o2.type = 'square';
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 520; f.Q.value = 3;
    const g = c.createGain(); g.gain.value = 0.03; const g2 = c.createGain(); g2.gain.value = 0.5;
    const lfo = c.createOscillator(); lfo.type = 'sine'; const lg = c.createGain(); lg.gain.value = 0.009; lfo.connect(lg); lg.connect(g.gain);
    o1.connect(f); o2.connect(g2); g2.connect(f); f.connect(g); g.connect(master); o1.start(); o2.start(); lfo.start();
    Object.assign(SND, { o1, o2, f, g, lfo, lg });
  } catch (e) { SND.ctx = null; }
}
function sndEngine(throttle) {
  if (!SND.o1) return; { const nowMs = performance.now(); if (nowMs - (SND.lastE || 0) < 100) return; SND.lastE = nowMs; } const c = SND.ctx, t = c.currentTime, v = Math.abs(car.speed);
  const rpm = 26 + v * 3.1 + throttle * 9 + (v > 9 ? -6 : 0);
  SND.o1.frequency.setTargetAtTime(rpm, t, 0.08); SND.o2.frequency.setTargetAtTime(rpm * 0.5, t, 0.08); SND.lfo.frequency.setTargetAtTime(rpm * 0.25, t, 0.08);
  const idle = v < 0.4 && throttle < 0.05; SND.g.gain.setTargetAtTime(window.__onFoot ? 0 : idle ? 0.004 : 0.012 + throttle * 0.016 + Math.min(v, 15) * 0.0007, t, 0.25); if (SND.lg) SND.lg.gain.setTargetAtTime(window.__onFoot ? 0 : idle ? 0.0008 : 0.009, t, 0.25); SND.f.frequency.setTargetAtTime((v < 0.4 && throttle < 0.05) ? 160 : 380 + v * 22 + throttle * 220, t, 0.1);
}
function sndNoise(vol, dur, freq) {
  if (!SND.ctx) return; const c = SND.ctx, n = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.2);
  const s = c.createBufferSource(); s.buffer = b; const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; const g = c.createGain(); g.gain.value = vol; s.connect(f); f.connect(g); g.connect(SND.master); s.start();
}
function sndTone(notes, vol = 0.1, type = 'triangle') {
  if (!SND.ctx) return; const c = SND.ctx, t0 = c.currentTime;
  for (const [fr, at, dur] of notes) { const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.value = fr; g.gain.setValueAtTime(0, t0 + at); g.gain.linearRampToValueAtTime(vol, t0 + at + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur); o.connect(g); g.connect(SND.master); o.start(t0 + at); o.stop(t0 + at + dur + 0.05); }
}
const sndCash = () => sndTone([[1320, 0, 0.12], [1760, 0.08, 0.25], [2093, 0.16, 0.35]], 0.08, 'square');
const sndPass = () => sndTone([[523, 0, 0.2], [659, 0.15, 0.2], [784, 0.3, 0.2], [1047, 0.45, 0.5]], 0.1);
const sndFail = () => sndTone([[392, 0, 0.3], [330, 0.25, 0.3], [262, 0.5, 0.6]], 0.1, 'sawtooth');
const sndWhistle = () => { if (!SND.ctx) return; const c = SND.ctx, o = c.createOscillator(), g = c.createGain(), l = c.createOscillator(), lg = c.createGain(); o.frequency.value = 2800; l.frequency.value = 28; lg.gain.value = 260; l.connect(lg); lg.connect(o.frequency); g.gain.value = 0.05; o.connect(g); g.connect(SND.master); o.start(); l.start(); o.stop(c.currentTime + 0.7); l.stop(c.currentTime + 0.7); };

// ---- HUD ----
function buildHud() {
  const st = document.createElement('style');
  st.textContent = `
  #cash{position:absolute;top:66px;left:18px;font-size:22px;font-weight:800;color:#7dff9b}
  #odo{position:absolute;right:28px;bottom:70px;font-size:12px;opacity:.75;text-align:right}
  #obj{position:absolute;top:14px;left:50%;transform:translateX(-50%);min-width:320px;max-width:44vw;background:rgba(8,14,20,.62);border:1px solid rgba(255,255,255,.15);border-radius:14px;padding:9px 16px;text-align:center;backdrop-filter:blur(4px);display:none}
  #obj .t{font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#ffd23f;font-weight:800}
  #obj .o{font-size:17px;font-weight:700;margin-top:3px}
  #obj .r{display:flex;justify-content:center;gap:16px;align-items:center;margin-top:5px;font-size:14px;opacity:.95}
  #obj .arrow{display:inline-block;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:18px solid #4fc3ff;transition:transform .1s}
  #timer.low{color:#ff5a5a;font-weight:800}
  #bars{position:absolute;left:18px;bottom:64px;width:210px}
  .bar{margin-top:7px;font-size:11px;letter-spacing:1px;text-transform:uppercase;opacity:.92}
  .bar i{display:block;height:7px;border-radius:4px;background:rgba(255,255,255,.18);margin-top:3px;overflow:hidden}
  .bar i b{display:block;height:100%;width:100%;border-radius:4px;transition:width .2s}
  #dlg{position:absolute;left:50%;bottom:72px;transform:translateX(-50%);width:min(680px,80vw);background:rgba(6,10,16,.78);border-radius:14px;padding:14px 20px;font-size:18px;line-height:1.45;display:none;border-left:4px solid #ffd23f}
  #dlg .who{font-weight:800;margin-bottom:3px}
  #dlg .hint{font-size:11px;opacity:.6;margin-top:6px;text-align:right}
  #prompt{position:absolute;left:50%;top:62%;transform:translateX(-50%);background:rgba(0,0,0,.6);padding:8px 18px;border-radius:20px;font-size:16px;display:none}
  #prompt kbd,#dlg kbd,#journal kbd{background:#fff;color:#000;border-radius:4px;padding:0 6px;font-weight:800;font-family:inherit}
  #banner{position:absolute;left:50%;top:30%;transform:translate(-50%,-50%);text-align:center;display:none}
  #banner .big{font-size:52px;font-weight:900;letter-spacing:2px}
  #banner .small{font-size:18px;margin-top:6px;opacity:.95;white-space:pre-line}
  #toast{position:absolute;left:50%;top:21%;transform:translateX(-50%);background:rgba(0,0,0,.65);padding:8px 18px;border-radius:10px;font-size:16px;display:none;font-weight:600}
  #count{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);font-size:110px;font-weight:900;color:#ffd23f;display:none}
  #journal{position:fixed;inset:0;background:rgba(4,8,14,.82);display:none;align-items:center;justify-content:center;pointer-events:auto;z-index:5}
  #journal .card{width:min(640px,90vw);background:#0e1922;border-radius:18px;padding:22px 26px;box-shadow:0 10px 40px #000a}
  #journal h2{margin:0 0 4px;font-size:24px} #journal .stats{opacity:.8;margin-bottom:12px}
  #journal .m{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid rgba(255,255,255,.08)}
  #journal .m.lock{opacity:.4} #journal .m .s{font-size:12px;opacity:.7}
  #journal .foot{font-size:12px;opacity:.6;margin-top:12px}`;
  document.head.appendChild(st);
  const hud = $('hud');
  hud.insertAdjacentHTML('beforeend', `<div id="cash"></div><div id="odo"></div>
    <div id="obj"><div class="t" id="objT"></div><div class="o" id="objO"></div><div class="r"><span class="arrow" id="objA"></span><span id="objD"></span><span id="timer"></span></div></div>
    <div id="bars"><div class="bar" id="barC">Auto condition<i><b id="barCv"></b></i></div><div class="bar" id="barP" style="display:none"><span id="barPl">Passenger comfort</span><i><b id="barPv"></b></i></div></div>
    <div id="dlg"><div class="who" id="dlgW"></div><div id="dlgT"></div><div class="hint">E / Enter to continue</div></div>
    <div id="prompt"></div><div id="toast"></div><div id="count"></div>
    <div id="banner"><div class="big" id="banB"></div><div class="small" id="banS"></div></div>`);
  document.body.insertAdjacentHTML('beforeend', '<div id="journal"><div class="card" id="jCard"></div></div>');
  $('help').innerHTML = 'W A S D: drive · Space: brake · <b>E</b>: talk / pick up · <b>J</b>: jobs · H: horn · T: back on road · C: camera · N night · R rain · O sky · Q graphics · M mute · Backspace: quit job';
}
function toast(t, s = 3) { const el = $('toast'); el.textContent = t; el.style.display = 'block'; HS.toastT = s; }
function banner(big, small, color, s = 4.5) { $('banB').textContent = big; $('banB').style.color = color; $('banS').textContent = small || ''; $('banner').style.display = 'block'; HS.banner = s; }
function say(lines, done) { HS.dlg = { lines, i: 0, done, t: 0 }; window.__freeze = true; showLine(); }
function showLine() {
  const d = HS.dlg; if (!d) return; const [w, t] = d.lines[d.i]; const col = { Vicky: '#7fffd4', 'Shankar Mama': '#ffd166', Pinky: '#ff8fab', Tiger: '#ff6b35', Tourist: '#9be7ff', Tip: '#ffd23f' }[w] || '#fff';
  $('dlgW').textContent = w; $('dlgW').style.color = col; $('dlg').style.borderLeftColor = col; $('dlgT').textContent = t; $('dlg').style.display = 'block'; d.t = 0;
  sndTone([[w === 'Tip' ? 900 : 520 + (w.length * 37) % 200, 0, 0.06]], 0.05);
}
function advance() { const d = HS.dlg; if (!d) return; d.i++; if (d.i >= d.lines.length) { HS.dlg = null; $('dlg').style.display = 'none'; window.__freeze = false; if (d.done) d.done(); } else showLine(); }
function renderJournal() {
  const nm = nextMission();
  let h = `<h2>Port Blair Hustle · Jobs</h2><div class="stats">${rupees(HS.cash)} earned · ${HS.done.length}/${MISSIONS.length} story jobs · ${HS.fares} street fares · ${(HS.odo / 1000).toFixed(1)} km driven</div>`;
  for (const m of MISSIONS) { const done = HS.done.includes(m.id), nx = nm === m;
    h += `<div class="m ${!done && !nx ? 'lock' : ''}"><div><div>${done ? '✅' : nx ? '▶️' : '🔒'} <b>${m.title}</b></div><div class="s">${m.sub} · ${NAMES[m.giver]}${nx ? ' · waiting at ' + (placeName(npcBy(m.giver)) || 'Port Blair') : ''}</div></div><div>${rupees(m.pay)}${m.smooth ? ' + tip' : ''}</div></div>`; }
  if (!nm) h += '<div style="margin-top:12px;color:#7dff9b;font-weight:700">All story jobs done! Keep hustling with street fares (green markers).</div>';
  h += `<div class="foot"><kbd>J</kbd> close · street fares appear as green markers once you finish the first job · <kbd>X</kbd> twice: start a new game</div>`;
  $('jCard').innerHTML = h;
}
function placeName(g) { if (!g) return null; const p = new THREE.Vector3(); g.getWorldPosition(p); let best = null, bd = 1e9; for (const l of D.landmarks) { const d = Math.hypot(p.x - l[1], p.z + l[2]); if (d < bd) { bd = d; best = l[0]; } } return best; }

// ---- jobs ----
function startMission(m) {
  const g = npcBy(m.giver);
  say(m.intro, () => {
    HS.state = 'mission'; HS.m = m; HS.step = 0; HS.comfort = 100; HS.holdT = 0; HS.start = g ? [g.position.x, g.position.z] : [car.x, car.z];
    if (m.night || m.rain) { HS.prevAtmos = [night, raining]; if (m.night) setNight(true); if (m.rain) { raining = true; rain.visible = true; applyAtmos(); } }
    if (m.race) startRace(m); else { if (!m.noBoard) board(g); beginStep(true); }
  });
}
function beginStep(first) {
  const m = HS.m, st = m.steps[HS.step]; const p = placeOf(st.go); setTarget(p, 'job'); HS.holdT = 0;
  if (first && !m.race) {
    // time limit from the real road distance of all remaining stops
    let L = 0, from = [car.x, car.z]; for (const s of m.steps) { if (!s.go) continue; const q = placeOf(s.go); const r = routeBetween(from, q); L += r ? routeLength(r) : Math.hypot(q[0] - from[0], q[1] - from[1]) * 1.4; from = q; }
    HS.timer = Math.ceil(L / (m.pace || 7) + m.steps.reduce((a, s) => a + (s.hold || 0), 0) + 25 + (m.extraTime || 0));
  }
}
function finishMission() {
  const m = HS.m, g = HS.passenger;
  const tip = m.race ? 0 : Math.round(m.pay * 0.35 * HS.comfort / 100), bonus = m.race ? 0 : Math.round(Math.max(0, HS.timer) * 1.5), total = m.pay + tip + bonus;
  if (g) alight(g, roadside(Math.max(0, nearestNode(car.x, car.z, true))));
  HS.state = 'outro'; setTarget(null); HS.rival = null;
  say(m.outro, () => {
    HS.cash += total; HS.done.push(m.id); saveGame(); sndPass(); setTimeout(sndCash, 700);
    const lines = m.race ? `Prize ${rupees(m.pay)}` : `Fare ${rupees(m.pay)}   ·   Tip ${rupees(tip)}   ·   Time bonus ${rupees(bonus)}`;
    banner('JOB DONE!', `${m.title}\n${lines}\n+${rupees(total)}`, '#7dff9b', 5.5);
    if (HS.prevAtmos) { setNight(HS.prevAtmos[0]); raining = HS.prevAtmos[1]; rain.visible = raining; applyAtmos(); HS.prevAtmos = null; }
    HS.state = 'free'; HS.m = null; HS.hailT = 20;
    if (!nextMission()) setTimeout(() => banner('KING OF PORT BLAIR', 'Every story job done. The island is yours.\nStreet fares keep coming. Keep hustling!', '#ffd23f', 7), 6000);
  });
}
function failMission(reason) {
  const m = HS.m; const g = HS.passenger || (m && m.race ? npcBy('tiger') : null);
  if (HS.rival) { scene.remove(HS.rival.g); HS.rival = null; }
  if (g && HS.start) placeNpc(g, HS.start);
  HS.passenger = null; window.__freeze = false;
  if (HS.prevAtmos) { setNight(HS.prevAtmos[0]); raining = HS.prevAtmos[1]; rain.visible = raining; applyAtmos(); HS.prevAtmos = null; }
  HS.state = 'free'; HS.m = null; setTarget(null); sndFail(); banner('JOB FAILED', reason + '\nGo back and talk to them to try again.', '#ff5a5a', 5);
}

// ---- Tiger's race ----
function startRace(m) {
  const tg = npcBy('tiger'), dest = placeOf(m.steps[0].go);
  const ids = routeBetween([tg.position.x, tg.position.z], dest); if (!ids) { toast('No road to the Cellular Jail?!'); HS.state = 'free'; return; }
  const pts = ids.map((i) => [GR.nodes[i].x, GR.nodes[i].z]);
  const g = new THREE.Group(); scene.add(g);
  if (M.scooter) g.add(fit(M.scooter.clone(), 1.85, 'h', ROT.scooter, true));
  if (tg.userData.col) tg.userData.col[2] = 0; tg.userData.riding = false; g.add(tg); tg.position.set(0, 0.42, -0.15); tg.rotation.set(0, 0, 0); tg.scale.setScalar(0.9);
  HS.rival = { g, pts, i: 0, t: 0, v: 0, top: 11.2, done: false };
  g.position.set(pts[0][0], heightAt(pts[0][0], pts[0][1]) + 0.25, pts[0][1]);
  beginStep(false); HS.timer = 0; HS.countdown = 3.99; window.__freeze = true; $('count').style.display = 'block';
}
function stepRival(dt) {
  const R = HS.rival; if (!R || R.done || HS.countdown > 0) return;
  let [ax, az] = R.pts[R.i], [bx, bz] = R.pts[Math.min(R.i + 1, R.pts.length - 1)];
  // slow for corners ahead
  const k = Math.min(R.i + 4, R.pts.length - 1), [cx, cz] = R.pts[k], a1 = Math.atan2(bx - ax, bz - az), a2 = Math.atan2(cx - bx, cz - bz);
  let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
  const slope = (heightAt(bx, bz) - heightAt(ax, az)) / (Math.hypot(bx - ax, bz - az) || 1); const want = R.top * (1 - Math.min(0.55, turn * 0.45)) * Math.max(0.65, Math.min(1.1, 1 - slope * 2.5)); R.v += Math.max(-6 * dt, Math.min(3 * dt, want - R.v));
  let move = R.v * dt;
  while (move > 0 && R.i < R.pts.length - 1) {
    [ax, az] = R.pts[R.i]; [bx, bz] = R.pts[R.i + 1]; const L = Math.hypot(bx - ax, bz - az) || 0.01; const left = (1 - R.t) * L;
    if (move < left) { R.t += move / L; move = 0; } else { move -= left; R.i++; R.t = 0; }
  }
  if (R.i >= R.pts.length - 1) { R.done = true; return; }
  [ax, az] = R.pts[R.i]; [bx, bz] = R.pts[R.i + 1]; const L = Math.hypot(bx - ax, bz - az) || 1, fx = (bx - ax) / L, fz = (bz - az) / L;
  const x = ax + (bx - ax) * R.t + fz * 1.3, z = az + (bz - az) * R.t - fx * 1.3; // keep left
  R.g.position.set(x, heightAt(x, z) + 0.25, z); const want2 = Math.atan2(fx, fz); let da = want2 - R.g.rotation.y; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; R.g.rotation.y += da * Math.min(1, dt * 8);
}

// ---- street fares (side hustle) ----
function spawnHail() {
  const cands = []; for (let k = 0; k < 400 && cands.length < 1; k++) { const i = Math.floor(Math.random() * GR.nodes.length), n = GR.nodes[i]; if (n.c !== GR.main || n.w < 4) continue; const d = Math.hypot(n.x - car.x, n.z - car.z); if (d > 70 && d < 260) cands.push(i); }
  if (!cands.length) return; const p = roadside(cands[0]); const cl = [0xd23f6a, 0x2c5aa0, 0x6b8f3a, 0x8e44ad, 0xc0392b, 0x16a085][Math.floor(Math.random() * 6)];
  const g = makePerson(cl, '🙋 Sawari!', '#5dff8a'); placeNpc(g, p); g.userData.arm.rotation.z = -2.6;
  HS.hail = { g, t: 100 }; toast('🙋 Someone nearby is waving for an auto (green marker)', 3.5);
}
function startFare() {
  const g = HS.hail.g; HS.hail = null; board(g); g.userData.labelEl && (g.userData.labelEl.style.display = 'none');
  const opts = D.landmarks.map((l) => [l[0], placeOf(l[0])]).filter(([, p]) => p && Math.hypot(p[0] - car.x, p[1] - car.z) > 350);
  const [name, p] = opts[Math.floor(Math.random() * opts.length)] || [D.landmarks[0][0], placeOf(D.landmarks[0][0])];
  const r = routeBetween([car.x, car.z], p), km = (r ? routeLength(r) : 1000) / 1000;
  HS.fare = { g, name, p, pay: Math.round(30 + km * 22), km }; HS.state = 'fare'; HS.comfort = 100; setTarget(p, 'fare');
  const lines = ['Bhaiya, ' + name + ' chaloge?', name + ', please. Meter se chalna!', 'Take me to ' + name + '. Jaldi!', name + ' jaana hai. How much?'];
  toast('🧍 “' + lines[Math.floor(Math.random() * lines.length)] + '”  Meter: ' + rupees(HS.fare.pay), 4);
}
function finishFare(cancel) {
  const F = HS.fare; if (!F) return; const g = F.g; alight(g, roadside(Math.max(0, nearestNode(car.x, car.z, false))));
  if (!cancel) { const tip = Math.round(F.pay * 0.3 * HS.comfort / 100); HS.cash += F.pay + tip; HS.fares++; saveGame(); sndCash(); banner('+' + rupees(F.pay + tip), `Fare to ${F.name} (${F.km.toFixed(1)} km)${tip ? ' · tip ' + rupees(tip) : ''}`, '#7dff9b', 3); }
  else toast('Passenger got off. No fare.');
  g.userData.labelEl && (g.userData.labelEl.textContent = '🚶'); setTimeout(() => { scene.remove(g); if (g.userData.labelEl) g.userData.labelEl.remove(); const i = labels.findIndex((l) => l[0] === g); if (i >= 0) labels.splice(i, 1); }, 2500);
  HS.fare = null; HS.state = 'free'; setTarget(null); HS.hailT = rnd(15, 35);
}

// ---- crashes, traffic, fines ----
const TDIM = { scooter: [0.45, 1.0], car: [0.95, 2.05], bus: [1.35, 5.3] };
function impact(rel, what) {
  if (rel < 3) return; const dmg = (rel - 3) * 2.4; HS.cond = Math.max(0, HS.cond - dmg); HS.shake = Math.min(1.2, HS.shake + rel / 9);
  sndNoise(Math.min(0.9, 0.15 + rel / 12), 0.35 + rel * 0.03, 900 + rel * 120);
  if (HS.passenger) { const k = HS.m && HS.m.smooth ? 2 : HS.m && HS.m.cargo ? 1.6 : 1; HS.comfort = Math.max(0, HS.comfort - rel * 2.4 * k); }
  if (rel > 5) toast(what === 'building' ? '💥 Bang! Watch the walls!' : what === 'bus' ? '💥 You hit an STS bus!' : '💥 Crash! Careful!', 1.8);
}
function trafficInteract(dt) {
  const hf = Math.sin(car.heading), hz = Math.cos(car.heading);
  for (const c of traffic) {
    c.slow = 1; if (c.stun > 0) { c.stun -= dt; c.slow = 0; }
    if (c.ghost > 0) { c.ghost -= dt; continue; } // squeezing past the auto after waiting
    const m = c.mesh, dx = car.x - m.position.x, dz = car.z - m.position.z; if (dx * dx + dz * dz > 900) { c.wait = 0; continue; }
    const a = m.rotation.y, fx = Math.sin(a), fz = Math.cos(a), lf = dx * fx + dz * fz, ls = dx * fz - dz * fx; const [hw, hl] = TDIM[c.kind];
    if (lf > 0 && lf < hl + 16 && Math.abs(ls) < hw + 1.7) c.slow = Math.min(c.slow, Math.max(0, (lf - hl - 2.2) / 12)); // brake for the auto ahead
    if (c.slow < 0.2 && !(c.stun > 0)) { c.wait = (c.wait || 0) + dt; if (c.wait > 1.5 && !c.honked) { c.honked = true; horn(); } if (c.wait > 4) { c.ghost = 3; c.wait = 0; c.honked = false; continue; } } else { c.wait = 0; c.honked = false; }
    const ox = Math.abs(ls) - (hw + 0.75), oz = Math.abs(lf) - (hl + 1.25);
    if (ox < 0 && oz < 0) {
      let px, pz; if (ox > oz) { const s = Math.sign(ls) || 1; px = fz * s * -ox; pz = -fx * s * -ox; } else { const s = Math.sign(lf) || 1; px = fx * s * -oz; pz = fz * s * -oz; }
      if (!blocked(car.x + px, car.z + pz)) { car.x += px; car.z += pz; }
      const tv = c.v * (c.stun > 0 ? 0 : 1), rel = Math.hypot(hf * car.speed - fx * tv, hz * car.speed - fz * tv);
      if (HS.crashCD <= 0) { impact(rel, c.kind); HS.crashCD = 0.7; c.stun = 2.5; if (rel > 3) setTimeout(horn, 250); }
      car.speed *= 0.4;
    }
  }
}
function unstuck() {
  if (!GR.nodes.length) return false; let i = -1, bd = 1e18; GR.nodes.forEach((n, k) => { if (n.bad || !n.e.length || extraHit(n.x, n.z)) return; const d = (n.x - car.x) ** 2 + (n.z - car.z) ** 2; if (d < bd && !traffic.some((c) => Math.hypot(c.mesh.position.x - n.x, c.mesh.position.z - n.z) < 7)) { bd = d; i = k; } }); if (i < 0) return false;
  const n = GR.nodes[i]; car.x = n.x; car.z = n.z; car.speed = 0; const nb = HS.route && HS.route.length > 2 ? GR.nodes[HS.route[2]] : n.e[0] && GR.nodes[n.e[0][0]]; if (nb) car.heading = Math.atan2(nb.x - n.x, nb.z - n.z);
  toast('🛺 Pushed the auto back onto the road'); return true;
}

// ---- input ----
function onKey(e) {
  sndInit();
  if (e.code === 'KeyJ') { HS.journal = !HS.journal; if (HS.journal) renderJournal(); $('journal').style.display = HS.journal ? 'flex' : 'none'; return; }
  if (HS.journal && e.code === 'KeyX') { if (HS.resetArm > 0) { try { localStorage.removeItem(SAVE_KEY); } catch (er) {} location.reload(); } else { HS.resetArm = 3; toast('Press X again to erase your progress'); } return; }
  if (e.code === 'KeyM') { HS.muted = !HS.muted; if (SND.master) SND.master.gain.value = HS.muted ? 0 : gameVol(); toast(HS.muted ? '🔇 Sound off' : '🔊 Sound on', 1.5); saveGame(); }
  if ((e.code === 'KeyE' || e.code === 'Enter') && !(window.__titleBlock > performance.now())) {
    if (HS.dlg) { advance(); return; }
    if (HS.state === 'free' && !window.__onFoot) {
      const nm = nextMission(), g = nm && npcBy(nm.giver);
      if (g && Math.hypot(g.position.x - car.x, g.position.z - car.z) < 11 && Math.abs(car.speed) < 3) { startMission(nm); return; }
      if (HS.hail && Math.hypot(HS.hail.g.position.x - car.x, HS.hail.g.position.z - car.z) < 10 && Math.abs(car.speed) < 3) { startFare(); return; }
    }
  }
  if (e.code === 'Backspace' && !HS.dlg) { e.preventDefault(); if (HS.state === 'mission') failMission('You quit the job.'); else if (HS.state === 'fare') finishFare(true); }
}

// ---- minimap overlay: GPS line + markers ----
function miniExtras(S, zoom) {
  if (!GR.nodes.length) return;
  const th = VIEWP.heading + Math.PI, c = Math.cos(th), s = Math.sin(th);
  const to = (X, Z) => { const dx = (X - VIEWP.x) * MAP_SCALE, dy = (Z - VIEWP.z) * MAP_SCALE; return [S / 2 + zoom * (dx * c - dy * s), S / 2 + zoom * (dx * s + dy * c)]; };
  mg.save(); mg.beginPath(); mg.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2); mg.clip();
  if (HS.route && HS.route.length > 1) {
    mg.lineCap = mg.lineJoin = 'round'; mg.beginPath(); const [sx, sy] = to(VIEWP.x, VIEWP.z); mg.moveTo(sx, sy);
    for (const i of HS.route) { const [x, y] = to(GR.nodes[i].x, GR.nodes[i].z); mg.lineTo(x, y); }
    mg.strokeStyle = 'rgba(0,30,60,.7)'; mg.lineWidth = 10; mg.stroke(); mg.strokeStyle = HS.targetKind === 'fare' ? '#5dff8a' : '#4fc3ff'; mg.lineWidth = 6; mg.stroke();
  }
  if (HS.rival) { const [x, y] = to(HS.rival.g.position.x, HS.rival.g.position.z); mg.fillStyle = '#ff6b35'; mg.beginPath(); mg.arc(x, y, 8, 0, 7); mg.fill(); mg.strokeStyle = '#fff'; mg.lineWidth = 2; mg.stroke(); }
  mg.restore();
  const pin = (X, Z, col, ch) => { let [x, y] = to(X, Z); const dx = x - S / 2, dy = y - S / 2, d = Math.hypot(dx, dy), R = S / 2 - 16; if (d > R) { x = S / 2 + dx / d * R; y = S / 2 + dy / d * R; }
    mg.fillStyle = col; mg.beginPath(); mg.arc(x, y, 13, 0, 7); mg.fill(); mg.strokeStyle = '#000'; mg.lineWidth = 2; mg.stroke(); mg.fillStyle = '#000'; mg.font = 'bold 16px system-ui'; mg.textAlign = 'center'; mg.textBaseline = 'middle'; mg.fillText(ch, x, y + 1); };
  if (window.__onFoot) pin(car.x, car.z, '#f2c200', 'A'); pumpPins(pin);
  if (HS.hail) pin(HS.hail.g.position.x, HS.hail.g.position.z, '#5dff8a', '🙋');
  if (HS.target) pin(HS.target[0], HS.target[1], HS.targetKind === 'fare' ? '#5dff8a' : '#ffd23f', HS.targetKind === 'giver' ? '!' : '★');
}

// ---- per-frame ----
function hustle(dt, info) {
  if (!GR.nodes.length) return;
  window.__dt = dt;
  camera.position.sub(HS.shakeOff); HS.shakeOff.set(0, 0, 0);
  const spd = Math.abs(car.speed);
  HS.odo += spd * dt; HS.crashCD -= dt; HS.fineCD -= dt; HS.resetArm -= dt;
  const throttle = (keys.KeyW || keys.ArrowUp) && !window.__freeze && !window.__onFoot && !window.__noFuel ? 1 : 0; sndEngine(throttle); if (window.__onFoot && SND.g) SND.g.gain.setTargetAtTime(0, SND.ctx.currentTime, 0.2);
  // dialog auto-advance and frozen auto
  if (HS.dlg) { HS.dlg.t += dt; if (HS.dlg.t > 9) advance(); car.speed *= 1 - Math.min(1, 6 * dt); }
  // race countdown
  if (HS.countdown > 0) { const before = Math.ceil(HS.countdown); HS.countdown -= dt; const now = Math.ceil(HS.countdown); $('count').textContent = now > 0 ? now : 'GO!'; if (now !== before) sndTone([[now > 0 ? 600 : 1200, 0, 0.25]], 0.12, 'square');
    if (HS.countdown <= 0) { window.__freeze = false; setTimeout(() => { $('count').style.display = 'none'; }, 600); } }
  // crashes into walls
  if (window.__hit && HS.crashCD <= 0 && window.__hit > 3.5) { impact(window.__hit - 1.5, 'building'); HS.crashCD = 0.8; } window.__hit = 0;
  trafficInteract(dt); stepRival(dt);
  // passenger comfort: hard braking, bumps off-road, speeding in the rain, slow ice melting for the fish
  if (HS.passenger && !HS.dlg) {
    const k = HS.m && HS.m.smooth ? 2 : HS.m && HS.m.cargo ? 0.5 : 1, accel = (spd - HS.prevSpeed) / Math.max(dt, 1e-3); let warn = null;
    if (accel < -8.5 && spd > 9) { HS.comfort -= 5 * k * dt; warn = '😣 Easy on the brakes!'; }
    if (!info.onRoad && spd > 5) { HS.comfort -= 3 * k * dt; warn = '😖 Too bumpy off the road!'; }
    if (raining && spd > 12) { HS.comfort -= 3 * k * dt; warn = '😨 Slow down, it is slippery!'; }
    if (HS.m && HS.m.smooth && spd > 13) { HS.comfort -= 3 * dt; warn = '🤢 Too fast! Slow down!'; }
    if (HS.m && HS.m.spoil) HS.comfort -= HS.m.spoil * dt;
    HS.comfort = Math.max(0, HS.comfort);
    if (warn && HS.nextWarn <= 0) { toast(warn, 1.6); HS.nextWarn = 4; }
  }
  HS.nextWarn -= dt; HS.prevSpeed = spd;
  // traffic police: 40 km/h near the booths
  if (window.__booths && HS.fineCD <= 0 && spd > 11.2) for (const [bx, bz] of window.__booths) if (Math.hypot(bx - car.x, bz - car.z) < 32) { HS.cash = Math.max(0, HS.cash - 100); HS.fineCD = 15; sndWhistle(); toast(`🚓 Challan! ${Math.round(spd * 3.6)} km/h near traffic police (limit 40). −₹100`, 3.5); saveGame(); break; }
  // broken down
  if (HS.cond <= 0) { if (HS.state === 'mission') failMission('Your auto broke down!'); else if (HS.state === 'fare') finishFare(true); HS.cond = 100; HS.cash = Math.max(0, HS.cash - 200); unstuck(); toast('🔧 Towed and repaired at the mechanic: −₹200', 4); saveGame(); }
  else HS.cond = Math.min(100, HS.cond + (spd < 0.3 ? 0.4 : 0) * dt); // roadside fixes while parked
  // what is the player doing right now
  let objT = '', objO = '', prompt = '';
  const nm = nextMission();
  giverMark.visible = false; hailMark.visible = false;
  if (HS.state === 'free') {
    const g = nm && npcBy(nm.giver);
    if (g) { const p = g.position; setTargetIfChanged([p.x, p.z], 'giver'); giverMark.visible = Math.hypot(p.x - car.x, p.z - car.z) > 14; giverMark.position.set(p.x, p.y + 2.75 + Math.sin(performance.now() / 300) * 0.12, p.z); giverMark.rotation.y += dt * 2.5;
      objT = 'Next job · ' + nm.title; objO = `Find ${NAMES[nm.giver]} near ${placeName(g)}`;
      if (Math.hypot(p.x - car.x, p.z - car.z) < 11) prompt = Math.abs(car.speed) < 3 ? `<kbd>E</kbd> Talk to ${NAMES[nm.giver]}` : 'Stop next to them';
    } else { if (HS.targetKind === 'giver') setTarget(null); objT = 'Free roam'; objO = 'Look for green markers: people who want a ride'; }
    // street fares after the first job
    if (HS.done.length && !HS.dlg) {
      if (!HS.hail) { HS.hailT -= dt; if (HS.hailT <= 0) spawnHail(); }
      else { const h = HS.hail; h.t -= dt; const d = Math.hypot(h.g.position.x - car.x, h.g.position.z - car.z); hailMark.visible = d > 14; hailMark.position.set(h.g.position.x, h.g.position.y + 2.6, h.g.position.z); hailMark.rotation.y += dt * 2.5;
        h.g.userData.arm.rotation.z = -2.6 + Math.sin(performance.now() / 150) * 0.35;
        if (h.t <= 0 || d > 450) { scene.remove(h.g); h.g.userData.labelEl && h.g.userData.labelEl.remove(); const i = labels.findIndex((l) => l[0] === h.g); if (i >= 0) labels.splice(i, 1); HS.hail = null; HS.hailT = rnd(15, 30); }
        else if (d < 10 && !prompt) prompt = Math.abs(car.speed) < 3 ? '<kbd>E</kbd> Pick up the passenger' : 'Stop to pick them up';
        if (!g) { objT = 'Street fare'; objO = 'Someone is waving for an auto (green marker)'; } }
    }
  } else if (HS.state === 'mission' && HS.m) {
    const m = HS.m, st = m.steps[HS.step]; objT = m.title + (m.steps.length > 1 ? ` · stop ${HS.step + 1}/${m.steps.length}` : ''); objO = st.text;
    if (!m.race && !m.noTimer && HS.countdown <= 0 && !HS.dlg) { HS.timer -= dt; if (HS.timer <= 0) { failMission(m.cargo ? 'Too slow, the fish went bad!' : 'Too late! Your passenger gave up.'); } }
    if (m.race && HS.countdown <= 0) HS.timer += dt;
    if (HS.m && !st.kind) {
      const d = Math.hypot(HS.target[0] - car.x, HS.target[1] - car.z), R = m.race ? 14 : 10;
      if (m.race && HS.rival && HS.rival.done) failMission('Tiger got there first!');
      else if (d < R) {
        if (st.hold) { if (spd < 1.2) { HS.holdT += dt; prompt = `Waiting… ${Math.ceil(st.hold - HS.holdT)}s`; if (HS.holdT >= st.hold) { HS.step++; sndTone([[880, 0, 0.1], [1175, 0.1, 0.15]], 0.1); beginStep(false); } } else { HS.holdT = 0; prompt = 'Stop inside the marker and wait'; } }
        else if (m.race || spd < 2.5) { if (m.race) { HS.rival.done = true; placeNpc(npcBy('tiger'), roadside(Math.max(0, nearestNode(car.x, car.z, true)))); scene.remove(HS.rival.g); } finishMission(); }
        else prompt = 'Slow down and stop in the marker';
      }
    }
  } else if (HS.state === 'fare' && HS.fare) {
    objT = `Street fare · meter ${rupees(HS.fare.pay)}`; objO = 'Drop the passenger at ' + HS.fare.name;
    if (Math.hypot(HS.target[0] - car.x, HS.target[1] - car.z) < 10) { if (spd < 2.5) finishFare(false); else prompt = 'Slow down and stop in the marker'; }
  }
  // GPS route refresh
  if (HS.target) { HS.routeT -= dt; if (HS.routeT <= 0 || !HS.route) { HS.routeT = 1.2; const r = routeBetween([VIEWP.x, VIEWP.z], HS.target); HS.route = r; HS.routeLen = r ? routeLength(r) + Math.hypot(GR.nodes[r[0]].x - VIEWP.x, GR.nodes[r[0]].z - VIEWP.z) : Math.hypot(HS.target[0] - VIEWP.x, HS.target[1] - VIEWP.z); } }
  else HS.route = null;
  // beacon
  const showB = HS.target && HS.targetKind !== 'giver';
  beacon.visible = beaconRing.visible = !!showB;
  if (showB) { const y = heightAt(HS.target[0], HS.target[1]); beacon.position.set(HS.target[0], y, HS.target[1]); beaconRing.position.set(HS.target[0], y + 0.35, HS.target[1]); const col = HS.targetKind === 'fare' ? 0x5dff8a : 0xffd23f; beacon.material.color.setHex(col); beaconRing.material.color.setHex(col); beacon.material.opacity = 0.42 + Math.sin(performance.now() / 250) * 0.12; beaconRing.rotation.z += dt; }
  // timers for overlays
  if (HS.banner > 0) { HS.banner -= dt; if (HS.banner <= 0) $('banner').style.display = 'none'; }
  if (HS.toastT > 0) { HS.toastT -= dt; if (HS.toastT <= 0) $('toast').style.display = 'none'; }
  if (HS.shake > 0) { HS.shake = Math.max(0, HS.shake - dt * 2.5); }
  // HUD at 10 Hz
  HS.hudT -= dt; if (HS.hudT > 0) return; HS.hudT = 0.1;
  $('cash').textContent = rupees(HS.cash); $('odo').textContent = `ODO ${(HS.odo / 1000).toFixed(1)} km`;
  const showObj = !!objO && !HS.dlg; $('obj').style.display = showObj ? 'block' : 'none';
  if (showObj) {
    $('objT').textContent = objT; $('objO').textContent = objO;
    $('objD').textContent = HS.target ? (HS.routeLen > 950 ? (HS.routeLen / 1000).toFixed(1) + ' km' : Math.round(HS.routeLen / 10) * 10 + ' m') : '';
    let ang = null; if (HS.target) { let px = HS.target[0], pz = HS.target[1]; if (HS.route && HS.route.length > 1) { let acc = 0; for (const i of HS.route) { const n = GR.nodes[i]; const dd = Math.hypot(n.x - VIEWP.x, n.z - VIEWP.z); px = n.x; pz = n.z; if (dd > 22 || ++acc > 40) break; } } ang = Math.atan2(px - VIEWP.x, pz - VIEWP.z) - VIEWP.heading; }
    $('objA').style.display = ang === null ? 'none' : 'inline-block'; if (ang !== null) $('objA').style.transform = `rotate(${-ang}rad)`;
    const tm = HS.state === 'mission' && HS.m ? HS.timer : null; const te = $('timer');
    if (tm !== null && !HS.m.noTimer && !(HS.m.race && HS.countdown > 0)) { const s = Math.max(0, Math.floor(tm)); te.textContent = (HS.m.race ? '⏱ ' : '⏳ ') + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); te.className = !HS.m.race && tm < 30 ? 'low' : ''; } else te.textContent = '';
  }
  const pr = $('prompt'); pr.style.display = prompt && !HS.dlg ? 'block' : 'none'; if (prompt) pr.innerHTML = prompt;
  const cv = $('barCv'); cv.style.width = HS.cond + '%'; cv.style.background = HS.cond > 60 ? '#7dff9b' : HS.cond > 30 ? '#ffd23f' : '#ff5a5a';
  const showP = !!HS.passenger; $('barP').style.display = showP ? 'block' : 'none';
  if (showP) { $('barPl').textContent = HS.m && HS.m.cargo ? HS.m.cargo : HS.m && HS.m.smooth ? 'Tourist comfort (tip)' : 'Passenger comfort (tip)'; const pv = $('barPv'); pv.style.width = HS.comfort + '%'; pv.style.background = HS.comfort > 60 ? '#4fc3ff' : HS.comfort > 30 ? '#ffd23f' : '#ff5a5a'; }
}
function setTargetIfChanged(p, kind) { if (!HS.target || HS.targetKind !== kind || Math.hypot(HS.target[0] - p[0], HS.target[1] - p[1]) > 3) setTarget(p, kind); }
function postCam(dt) {
  if (HS.shake > 0) { const s = HS.shake * 0.35; HS.shakeOff.set((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s); camera.position.add(HS.shakeOff); }
}
function initHustle() {
  window.__pb = { HS, car, npcs, GR, traffic, auto, camera, scene, renderer, roads, heightAt, M, extraCols, D }; loadGame(); buildGraph(); makeMarkers(); buildHud(); placeCast(); addEventListener('keydown', onKey);
  if (!HS.done.length) setTimeout(() => toast('Welcome to Port Blair! Vicky is waiting next to your auto. Stop by her and press E.', 6), 800);
  else setTimeout(() => toast(`Welcome back! ${rupees(HS.cash)} in the cash box. Press J for your jobs.`, 5), 800);
}

// ---------- v0.5.1: road surface, junctions, roundabout, performance ----------
// roads follow the ground (no more auto sinking under the asphalt), nothing is drawn across junction mouths,
// a wide open Clock Tower roundabout, and resolution that adapts to keep the frame rate up
const RING_R = D.ring ? D.ring[2] + D.ring[3] / 2 : 17; // outer edge of the Clock Tower circle
let _ringC;
function ringC() {
  // the Clock Tower junction, worked out before anything is placed around it
  if (_ringC === undefined && D.ring) _ringC = [D.ring[0], -D.ring[1]];
  if (_ringC === undefined) {
    const l = D.landmarks.find((q) => q[0] === 'Clock Tower');
    const j = l ? findJunctions(['trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified'], [l[1], -l[2]], 160) : [];
    _ringC = j.length ? [j[0].x, j[0].z] : (l ? [l[1], -l[2]] : null);
  }
  return _ringC;
}
function nearRing(x, z, m) { const c = ringC(); return !!c && Math.hypot(x - c[0], z - c[1]) < RING_R + m; }
// how many different roads cover this point (margin metres beyond each road's edge)
function roadsAt(x, z, margin) {
  const hit = new Set();
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    const list = rGrid.get(key(Math.floor(x / CELL) + dx, Math.floor(z / CELL) + dz)); if (!list) continue;
    for (const [ri, s] of list) { const r = roads[ri]; if (hit.has(ri) || ['steps', 'path', 'footway'].includes(r.k)) continue; const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1]; if (segDist(x, z, ax, az, bx, bz) < r.w / 2 + margin) hit.add(ri); }
  }
  return hit.size;
}
const onAnyRoad = (x, z, margin) => roadsAt(x, z, margin) > 0 || nearRing(x, z, margin);
const inJunction = (x, z) => roadsAt(x, z, 0.4) > 1 || nearRing(x, z, 2);

// road markings: short pieces that tilt with the slope, none inside junctions
function stripPlane(list, w, mat, yOff) {
  const pieces = [];
  for (const [x, z, a, len] of list) {
    const n = Math.max(1, Math.ceil(len / 2.5)), fx = Math.sin(a), fz = Math.cos(a), pl = len / n;
    for (let k = 0; k < n; k++) { const c = -len / 2 + pl * (k + 0.5), px = x + fx * c, pz = z + fz * c; if (!inJunction(px, pz)) pieces.push([px, pz, a, pl]); }
  }
  const geo = new THREE.PlaneGeometry(w, 1); geo.rotateX(-Math.PI / 2);
  const im = new THREE.InstancedMesh(geo, mat, Math.max(1, pieces.length)); im.count = pieces.length; const d = new THREE.Object3D();
  pieces.forEach(([x, z, a, len], i) => {
    const fx = Math.sin(a), fz = Math.cos(a), h0 = heightAt(x - fx * len / 2, z - fz * len / 2), h1 = heightAt(x + fx * len / 2, z + fz * len / 2);
    d.position.set(x, (h0 + h1) / 2 + yOff, z); d.rotation.set(0, a, 0); d.rotateX(-Math.atan2(h1 - h0, len)); d.scale.set(1, 1, len); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
  });
  im.receiveShadow = true; scene.add(im); return im;
}

// the roundabout surface, draped over the ground instead of a flat disc
function drapedDisc(cx, cz, R) {
  const g = new THREE.RingGeometry(0.01, R, 72, 16); g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) + cx, z = p.getZ(i) + cz; p.setXYZ(i, x, heightAt(x, z) + 0.245, z); }
  g.computeVertexNormals(); return g;
}

// the Blender road mesh only has a vertex every few dozen metres, so it cut through hills and floated over dips.
// split every road triangle into pieces of at most 3 m and lay each corner on the ground.
function drapeRoads() {
  ringC(); if (window.__genWorld) return; // generated roads already follow the ground
  let grp = null; scene.traverse((o) => { if (o.name === 'Roads') grp = o; }); if (!grp) return;
  const MAXE = 3, v = new THREE.Vector3(); let tris = 0; const meshes = []; grp.traverse((m) => { if (m.isMesh) meshes.push(m); });
  for (const m of meshes) {
    m.updateMatrixWorld(true);
    const g0 = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry, pa = g0.attributes.position;
    const W = new Float32Array(pa.count * 3), offs = [];
    for (let i = 0; i < pa.count; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(m.matrixWorld); W[i * 3] = v.x; W[i * 3 + 1] = v.y; W[i * 3 + 2] = v.z; if (i % 5 === 0) offs.push(v.y - heightAt(v.x, v.z)); }
    offs.sort((a, b) => a - b); const off = offs.length ? offs[offs.length >> 1] : 0.24;
    const out = [];
    const emit = (a, b, c, depth) => {
      const lab = Math.hypot(a[0] - b[0], a[1] - b[1]), lbc = Math.hypot(b[0] - c[0], b[1] - c[1]), lca = Math.hypot(c[0] - a[0], c[1] - a[1]), mx = Math.max(lab, lbc, lca);
      if (mx <= MAXE || depth > 16) { for (const q of [a, b, c]) out.push(q[0], heightAt(q[0], q[1]) + off, q[1]); return; }
      const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      if (mx === lab) { const n = mid(a, b); emit(a, n, c, depth + 1); emit(n, b, c, depth + 1); }
      else if (mx === lbc) { const n = mid(b, c); emit(a, b, n, depth + 1); emit(a, n, c, depth + 1); }
      else { const n = mid(c, a); emit(a, b, n, depth + 1); emit(n, b, c, depth + 1); }
    };
    for (let i = 0; i + 2 < pa.count; i += 3) emit([W[i * 3], W[i * 3 + 2]], [W[i * 3 + 3], W[i * 3 + 5]], [W[i * 3 + 6], W[i * 3 + 8]], 0);
    const inv = m.matrixWorld.clone().invert(), arr = new Float32Array(out);
    for (let i = 0; i < arr.length; i += 3) { v.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(inv); arr[i] = v.x; arr[i + 1] = v.y; arr[i + 2] = v.z; }
    const ng = new THREE.BufferGeometry(); ng.setAttribute('position', new THREE.BufferAttribute(arr, 3)); ng.computeVertexNormals();
    m.geometry.dispose(); m.geometry = ng; m.receiveShadow = true; tris += arr.length / 9;
  }
  console.log('roads draped:', Math.round(tris), 'triangles');
}

// scooter riders: a seated person with legs, arms on the handlebar and a helmet, instead of a floating blob
function fixRiders() {
  const pants = new THREE.MeshStandardMaterial({ color: 0x2b2f3a, roughness: 0.9 }), legG = new THREE.CapsuleGeometry(0.075, 0.42, 3, 6), armG = new THREE.CapsuleGeometry(0.055, 0.38, 3, 6), torso = new THREE.CapsuleGeometry(0.17, 0.4, 4, 8);
  for (const c of traffic) {
    if (c.kind !== 'scooter') continue; const rider = c.mesh.children[1], helm = c.mesh.children[2]; if (!rider || !helm) continue;
    rider.geometry = torso; rider.position.set(0, 1.2, -0.28); rider.rotation.set(0.22, 0, 0);
    helm.scale.setScalar(0.9); helm.position.set(0, 1.66, -0.16);
    for (const sx of [-0.14, 0.14]) { const l = new THREE.Mesh(legG, pants); l.position.set(sx, 0.86, 0.02); l.rotation.x = 1.2; l.castShadow = true; c.mesh.add(l); }
    for (const sx of [-0.22, 0.22]) { const a = new THREE.Mesh(armG, rider.material); a.position.set(sx, 1.28, 0.06); a.rotation.x = 1.05; a.castShadow = true; c.mesh.add(a); }
  }
}

// keep ~60 fps: lower the render resolution when frames get slow, raise it again when there is headroom
const AR = { t: 0, n: 0, sum: 0, pr: Math.min(devicePixelRatio, __mob ? 1.1 : 1.5), max: Math.min(devicePixelRatio, __mob ? 1.3 : 2) };
function adaptRes(dt) {
  AR.t += dt; AR.n++; AR.sum += dt; if (AR.t < 2.5) return;
  const avg = AR.sum / AR.n; AR.t = AR.n = AR.sum = 0; let pr = AR.pr;
  if (avg > (__mob ? 0.046 : 0.026) && pr > (__mob ? 0.8 : 1)) pr = Math.max(__mob ? 0.8 : 1, pr - 0.1); else if (avg < (__mob ? 0.037 : 0.0135) && pr < AR.max) pr = Math.min(AR.max, pr + 0.25);
  if (pr !== AR.pr) { AR.pr = pr; renderer.setPixelRatio(pr); if (composer) composer.setPixelRatio(pr); }
}

// ---------- v0.6.0: greater Port Blair built from OpenStreetMap ----------
// terrain, roads and buildings are generated here from the map data (no Blender model), in 800 m tiles
// so the camera only draws what is near and in view
const WTILE = 800; const chunks = []; const genWallMats = [];
window.__genWorld = true;
function addChunk(parent, geo, mat, opts) {
  geo.computeBoundingSphere(); const m = new THREE.Mesh(geo, mat); m.castShadow = !!(opts && opts.cast); m.receiveShadow = true;
  parent.add(m); chunks.push(m); return m;
}
function buildWorld() {
  const t0 = performance.now();
  const root = new THREE.Group(); root.name = 'Scene'; const bGrp = new THREE.Group(); bGrp.name = 'Buildings'; const rGrp = new THREE.Group(); rGrp.name = 'Roads'; const tGrp = new THREE.Group(); tGrp.name = 'Terrain';
  root.add(bGrp, rGrp, tGrp); scene.add(root);
  const tileKey = (x, z) => Math.floor(x / WTILE) + ':' + Math.floor(z / WTILE);

  // --- terrain: one vertex per heightfield sample, same triangles as heightAt() ---
  const terrMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }); terrMat.name = 'TerrainMat';
  const R = G + 1, sx = (HM.x1 - HM.x0) / G, sy = (HM.y1 - HM.y0) / G, per = Math.ceil(WTILE / sx);
  const cSand = new THREE.Color(0xc9b98c), cGrass = new THREE.Color(0x5f7d3b), cGrass2 = new THREE.Color(0x748c46), cForest = new THREE.Color(0x3e5c2c), cSoil = new THREE.Color(0x7d6c4b), cSea = new THREE.Color(0x6d6650), tmp = new THREE.Color();
  const hv = (i, j) => HV[Math.min(G, j) * R + Math.min(G, i)];
  const noise = (x, y) => (Math.sin(x * 0.013 + Math.sin(y * 0.011) * 2) + Math.sin(y * 0.017 + Math.sin(x * 0.007) * 3)) * 0.25 + 0.5;
  for (let tj = 0; tj < G; tj += per) for (let ti = 0; ti < G; ti += per) {
    const nI = Math.min(per, G - ti), nJ = Math.min(per, G - tj);
    let any = false; for (let j = tj; j <= tj + nJ && !any; j++) for (let i = ti; i <= ti + nI; i++) if (hv(i, j) > -12) { any = true; break; }
    if (!any) continue; // open sea: the water covers it
    const pos = [], col = [], idx = [];
    for (let j = 0; j <= nJ; j++) for (let i = 0; i <= nI; i++) {
      const gi = ti + i, gj = tj + j, h = hv(gi, gj), x = HM.x0 + gi * sx, y = HM.y0 + gj * sy;
      pos.push(x, Math.max(h, -12), -y);
      const slope = Math.max(Math.abs(hv(gi + 1, gj) - hv(Math.max(0, gi - 1), gj)) / (2 * sx), Math.abs(hv(gi, gj + 1) - hv(gi, Math.max(0, gj - 1))) / (2 * sy));
      if (h < 0.35) tmp.copy(cSea); else if (h < 2.4) tmp.copy(cSand).lerp(cGrass, Math.max(0, (h - 1.2) / 1.2));
      else { tmp.copy(cGrass).lerp(cGrass2, noise(x, y)); if (h > 25) tmp.lerp(cForest, Math.min(1, (h - 25) / 40)); if (slope > 0.45) tmp.lerp(cSoil, Math.min(0.7, (slope - 0.45) * 2)); }
      col.push(tmp.r, tmp.g, tmp.b);
    }
    const W = nI + 1;
    for (let j = 0; j < nJ; j++) for (let i = 0; i < nI; i++) { const a = j * W + i, b = a + 1, c = a + W, d = c + 1; idx.push(a, d, b, a, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
    if (g.attributes.normal.getY(0) < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
    addChunk(tGrp, g, terrMat);
  }

  buildGrade(); // level road surfaces (v1.9.0)
  // --- roads: ribbons on the ground, split every 3 m, with round joints on bends ---
  roadMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3c, roughness: 0.92 }); roadMat.name = 'Asphalt';
  const paveMat = new THREE.MeshStandardMaterial({ color: 0x9a9182, roughness: 0.95 }); paveMat.name = 'Paving';
  const rb = new Map(); const bucket = (k, mat) => { const kk = k + '|' + mat.name; if (!rb.has(kk)) rb.set(kk, { mat, pos: [], nrm: [] }); return rb.get(kk); };
  const nrmAt = (x, z) => { const e = 1.5, hx = heightAt(x + e, z) - heightAt(x - e, z), hz = heightAt(x, z + e) - heightAt(x, z - e); const l = Math.hypot(hx, 2 * e, hz); return [-hx / l, 2 * e / l, -hz / l]; };
  const vtx = (B, x, z, lift) => { B.pos.push(x, heightAt(x, z) + lift, z); B.nrm.push(...nrmAt(x, z)); };
  const FOOT = ['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'track'];
  for (const r of roads) {
    const mat = FOOT.includes(r.k) ? paveMat : roadMat, lift = FOOT.includes(r.k) ? 0.2 : 0.24, hw = r.w / 2;
    for (let s = 0; s < r.p.length - 1; s++) {
      const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
      const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz * hw, nz = fx * hw, n = Math.max(1, Math.ceil(L / 3));
      const B = bucket(tileKey((ax + bx) / 2, (az + bz) / 2), mat);
      for (let k = 0; k < n; k++) {
        const t0_ = k / n, t1 = (k + 1) / n, px = ax + (bx - ax) * t0_, pz = az + (bz - az) * t0_, qx = ax + (bx - ax) * t1, qz = az + (bz - az) * t1;
        vtx(B, px - nx, pz - nz, lift); vtx(B, qx + nx, qz + nz, lift); vtx(B, qx - nx, qz - nz, lift);
        vtx(B, px - nx, pz - nz, lift); vtx(B, px + nx, pz + nz, lift); vtx(B, qx + nx, qz + nz, lift);
      }
      // joint disc where the road bends (fills the wedge gap)
      if (s > 0) {
        const [cx, cz] = r.p[s - 1], a1 = Math.atan2(ax - cx, az - cz), a2 = Math.atan2(fx, fz); let da = Math.abs(a2 - a1); if (da > Math.PI) da = 2 * Math.PI - da;
        if (da > 0.12) { const K = 12; for (let k = 0; k < K; k++) { const u0 = k / K * Math.PI * 2, u1 = (k + 1) / K * Math.PI * 2; vtx(B, ax, az, lift); vtx(B, ax + Math.cos(u1) * hw, az + Math.sin(u1) * hw, lift); vtx(B, ax + Math.cos(u0) * hw, az + Math.sin(u0) * hw, lift); } }
      }
    }
  }
  for (const B of rb.values()) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nrm, 3)); addChunk(rGrp, g, B.mat); }
  buildSkirts(rGrp);

  // --- buildings: walls with shopfronts facing the street, flat roofs ---
  const WALLC = [0xf1e7d0, 0xcfe3c5, 0xf3c9c3, 0xf5e29b, 0xbfd9ec, 0xf7f5ef, 0xf6cfa5, 0xd9c8e8, 0xe4ebe6, 0xc9e6dc, 0xefd9b4, 0xb9d6c3];
  for (const c of WALLC) { const m = new THREE.MeshStandardMaterial({ color: c, map: facadeTex, emissiveMap: facadeLit, emissive: 0x000000, roughness: 0.92, side: THREE.DoubleSide }); m.name = 'Wall'; wallMats.push(m); } // for the filler rows
  // OSM buildings: 4 facade styles, each building tinted by vertex colour -> few draw calls per tile
  for (let v = 0; v < 4; v++) { const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: facadeTex, emissiveMap: facadeLit, emissive: 0x000000, roughness: 0.92, side: THREE.DoubleSide }); m.name = 'Wall'; genWallMats.push(m); }
  const wcol = WALLC.map((c) => new THREE.Color(c));
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 0.95, side: THREE.DoubleSide }); roofMat.name = 'Roof';
  const SHOP = ['primary', 'secondary', 'tertiary', 'unclassified', 'trunk'];
  const centre = (() => { const l = D.landmarks.find((q) => q[0] === 'Aberdeen Bazaar'); return l ? [l[1], -l[2]] : [0, 0]; })();
  const wb = new Map(), rfb = new Map();
  D.buildings.forEach(([flat, base, top], bi) => {
    const p = []; for (let k = 0; k < flat.length; k += 2) p.push([flat[k], -flat[k + 1]]);
    const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cz = p.reduce((s, q) => s + q[1], 0) / p.length, tk = tileKey(cx, cz);
    const mi = bi % 4, kk = tk + '|' + mi, wc = wcol[(bi * 7919) % wcol.length]; if (!wb.has(kk)) wb.set(kk, { mi, pos: [], uv: [], col: [] }); const B = wb.get(kk);
    const levels = Math.max(1, Math.round((top - base - 1.0) / 3.2)), floors = [[base, base + 4.2, 0.0, 0.5]];
    for (let f = 1; f < levels; f++) floors.push([base + 4.2 + (f - 1) * 3.2, base + 4.2 + f * 3.2, 0.5, 1.0]);
    const roofY = floors[floors.length - 1][1];
    // which walls face a street: those become shopfronts
    const shop = p.map((q, k) => { const r2 = p[(k + 1) % p.length], mx = (q[0] + r2[0]) / 2, mz = (q[1] + r2[1]) / 2; const nr = nearestRoad(mx, mz); if (!nr.road || nr.d > nr.road.w / 2 + 7) return false; return SHOP.includes(nr.road.k) || (nr.road.k === 'residential' && Math.hypot(mx - centre[0], mz - centre[1]) < 900); });
    for (const [y0, y1, v0, v1] of floors) { let acc = 0;
      for (let k = 0; k < p.length; k++) { const q = p[k], r2 = p[(k + 1) % p.length], Lk = Math.hypot(r2[0] - q[0], r2[1] - q[1]); if (Lk < 0.05) continue;
        const vv0 = y0 === base && !shop[k] ? 0.5 : v0, vv1 = y0 === base && !shop[k] ? 1.0 : v1;
        B.pos.push(q[0], y0, q[1], r2[0], y0, r2[1], r2[0], y1, r2[1], q[0], y0, q[1], r2[0], y1, r2[1], q[0], y1, q[1]);
        const u0 = acc / 4.2, u1 = (acc + Lk) / 4.2; B.uv.push(u0, 1 - vv0, u1, 1 - vv0, u1, 1 - vv1, u0, 1 - vv0, u1, 1 - vv1, u0, 1 - vv1); for (let q2 = 0; q2 < 6; q2++) B.col.push(wc.r, wc.g, wc.b); acc += Lk; } }
    let tri; try { tri = THREE.ShapeUtils.triangulateShape(p.map(([x, z]) => new THREE.Vector2(x, z)), []); } catch (e) { tri = []; }
    if (!rfb.has(tk)) rfb.set(tk, []); const RP = rfb.get(tk); for (const [a, b, c] of tri) RP.push(p[a][0], roofY, p[a][1], p[b][0], roofY, p[b][1], p[c][0], roofY, p[c][1]);
    // keep the collision footprint's top in step with what is drawn
    D.buildings[bi][2] = roofY;
  });
  for (const B of wb.values()) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3)); g.computeVertexNormals(); addChunk(bGrp, g, genWallMats[B.mi], { cast: true }); }
  for (const RP of rfb.values()) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(RP, 3)); g.computeVertexNormals(); addChunk(bGrp, g, roofMat, { cast: true }); }
  console.log('world built in', Math.round(performance.now() - t0), 'ms:', chunks.length, 'chunks,', D.buildings.length, 'buildings,', roads.length, 'roads');
}
// draw only what the fog has not hidden yet
let chunkT = 0;
function updateChunks(dt) {
  chunkT -= dt; if (chunkT > 0) return; chunkT = 0.4;
  const far = scene.fog ? scene.fog.far + 300 : 2600, cp = camera.position;
  for (const m of chunks) { const s = m.geometry.boundingSphere; m.visible = Math.hypot(s.center.x - cp.x, s.center.z - cp.z) - s.radius < far; }
  for (const c of traffic) c.mesh.visible = Math.hypot(c.mesh.position.x - cp.x, c.mesh.position.z - cp.z) < 900;
  if (window.__chunks) for (const m of window.__chunks) { const s = m.boundingSphere || m.geometry.boundingSphere; if (s) m.visible = Math.hypot(s.center.x - cp.x, s.center.z - cp.z) - s.radius < Math.min(far, 1300); }
}

// ---------- v0.7.0: vehicle dynamics, people, building depth, sidewalks ----------

// ===== auto-rickshaw pose: sits on its three wheels, with suspension =====
// wheels in the auto's own frame: x = to its left, z = forward
const WHEELS = { front: [0, 1.25], rl: [0.72, -1.0], rr: [-0.72, -1.0] };
const CP = { bp: 0, bpv: 0, br: 0, brv: 0, prevV: 0, prevH: null, y: null, lift: 0.27 };
function groundLift(nr) {
  const inRing = window.__ring && Math.hypot(car.x - window.__ring[0], car.z - window.__ring[1]) < window.__ring[2];
  const edge = inRing ? -1 : nr.road ? nr.d - nr.road.w / 2 : 9;
  if (nr.road && nr.road.sw && edge > 0.05 && edge < 1.85) return 0.39; // up on the footpath
  return edge <= 0 ? 0.27 : edge >= 0.9 ? 0.05 : 0.27 - edge / 0.9 * 0.22;
}
function poseCar(dt, steer, nr, onRoad) {
  const fx = Math.sin(car.heading), fz = Math.cos(car.heading), lx = fz, lz = -fx;
  const at = ([ox, oz]) => heightAt(car.x + fx * oz + lx * ox, car.z + fz * oz + lz * ox);
  const hF = at(WHEELS.front), hL = at(WHEELS.rl), hR = at(WHEELS.rr), rear = (hL + hR) / 2;
  // the body follows the plane through the three tyres
  const tp = Math.atan2(hF - rear, 2.25), tr0 = Math.atan2(hL - hR, 1.44), tr = onRoad ? Math.max(-0.05, Math.min(0.05, tr0)) : tr0, k = Math.min(1, 22 * dt);
  car.pitch += (tp - car.pitch) * k; car.roll += (tr - car.roll) * k;
  // suspension: squat when accelerating, dive when braking, lean OUT of turns, bump over kerbs
  const ddt = Math.max(dt, 1e-3), acc = Math.max(-15, Math.min(15, (car.speed - CP.prevV) / ddt));
  let yaw = CP.prevH === null ? 0 : car.heading - CP.prevH; while (yaw > Math.PI) yaw -= 2 * Math.PI; while (yaw < -Math.PI) yaw += 2 * Math.PI;
  const lat = Math.max(-12, Math.min(12, car.speed * yaw / ddt));
  CP.prevV = car.speed; CP.prevH = car.heading;
  const bpT = Math.max(-0.07, Math.min(0.05, acc * 0.009)), brT = Math.max(-0.12, Math.min(0.12, lat * 0.012));
  CP.bpv += (70 * (bpT - CP.bp) - 9 * CP.bpv) * dt; CP.bp += CP.bpv * dt;
  CP.brv += (50 * (brT - CP.br) - 6 * CP.brv) * dt; CP.br += CP.brv * dt;
  const lift = groundLift(nr); if (Math.abs(lift - CP.lift) > 0.08 && Math.abs(car.speed) > 1) { CP.bpv += (lift - CP.lift) * 6; } CP.lift = lift;
  const yT = rear + (hF - rear) * (1.0 / 2.25) + lift;
  CP.y = CP.y === null || Math.abs(CP.y - yT) > 3 ? yT : CP.y + (yT - CP.y) * Math.min(1, 25 * dt);
  // rough ground shakes the cab
  let jy = 0, jp = 0; const spd = Math.abs(car.speed);
  if (!onRoad && spd > 1.5) { jy = (Math.random() - 0.5) * 0.04 * Math.min(1, spd / 6); jp = (Math.random() - 0.5) * 0.02; }
  else if (spd < 0.3) { jy = Math.sin(performance.now() / 22) * 0.004; } // idling engine
  car.y = CP.y;
  auto.position.set(car.x, CP.y + jy, car.z);
  auto.rotation.set(0, 0, 0); auto.rotateY(car.heading); auto.rotateX(-(car.pitch + CP.bp + jp)); auto.rotateZ(car.roll + CP.br);
}

// ===== people: jointed figures that walk, women in saris =====
const SKIN = [0x8d5524, 0x6b4630, 0xa0693b, 0x7a4a2a, 0x5a3a22, 0x9c6b45], SHIRT = [0xf4f1ea, 0x2c5aa0, 0xd23f6a, 0x6b8f3a, 0xe8a33c, 0x8e44ad, 0xffffff, 0x34495e, 0x16a085, 0xc0392b, 0x87a9d6, 0xe9d8a6];
const PANTS = [0x2b2f3a, 0x3a3f4a, 0x1f2937, 0x6b5b45, 0x4a5568, 0xd8d2c4, 0x2f3e5c], SARI = [0xc2185b, 0xe65100, 0x2e7d32, 0xf9a825, 0x6a1b9a, 0xd81b60, 0x00838f, 0xb71c1c, 0xff7043];
let PG = null;
function personGeo() {
  if (PG) return PG;
  const g = {};
  g.hips = new THREE.BoxGeometry(0.33, 0.22, 0.2); g.hips.translate(0, 0.93, 0);
  g.torso = new THREE.CylinderGeometry(0.205, 0.16, 0.54, 10); g.torso.scale(1, 1, 0.58); g.torso.translate(0, 1.28, 0);
  g.neck = new THREE.CylinderGeometry(0.045, 0.05, 0.1, 6); g.neck.translate(0, 1.58, 0);
  g.head = new THREE.SphereGeometry(0.105, 12, 10); g.head.scale(0.9, 1.08, 1); g.head.translate(0, 1.72, 0);
  g.hair = new THREE.SphereGeometry(0.112, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55); g.hair.translate(0, 1.745, -0.01);
  g.legU = new THREE.CylinderGeometry(0.088, 0.068, 0.46, 8); g.legU.translate(0, -0.23, 0);
  const shin = new THREE.CylinderGeometry(0.066, 0.05, 0.44, 8); shin.translate(0, -0.22, 0); const foot = new THREE.BoxGeometry(0.1, 0.07, 0.24); foot.translate(0, -0.44, 0.05);
  g.legL = mergeGeometries([shin, foot]);
  g.arm = new THREE.CylinderGeometry(0.058, 0.044, 0.6, 7); g.arm.translate(0, -0.3, 0);
  const hand = new THREE.SphereGeometry(0.05, 6, 5); hand.translate(0, -0.62, 0); g.arm = mergeGeometries([g.arm.toNonIndexed(), hand.toNonIndexed()]);
  g.skirt = new THREE.CylinderGeometry(0.17, 0.31, 0.9, 12, 1, true); g.skirt.translate(0, -0.45, 0);
  g.bun = new THREE.SphereGeometry(0.06, 8, 6); g.bun.translate(0, 1.74, -0.11);
  PG = g; return g;
}
const PARTS = ['hips', 'torso', 'neck', 'head', 'hair', 'thighL', 'thighR', 'shinL', 'shinR', 'armL', 'armR', 'skirt', 'bun'];
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4(), _l = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _e = new THREE.Euler();
function initPeople2() {
  const P = window.__ppl; if (!P) return; P.bodyM.visible = false; P.headM.visible = false;
  // more people around the other busy places, not just the bazaar
  const spots = ['Clock Tower', 'Marina Park', 'Aberdeen Jetty', 'Phoenix Bay', 'Junglighat', 'Cellular Jail', 'Netaji Stadium'].map(lm).filter(Boolean);
  const extra = roads.filter((r) => r.w >= 5 && spots.some((s) => r.p.some(([x, z]) => Math.hypot(x - s[0], z - s[1]) < 260)));
  for (let i = 0; i < 80 && extra.length; i++) { const r = extra[Math.floor(Math.random() * extra.length)]; people.push({ r, s: Math.floor(Math.random() * (r.p.length - 1)), t: Math.random(), dir: Math.random() < 0.5 ? 1 : -1, side: Math.random() < 0.5 ? -1 : 1, v: rnd(0.9, 1.5), ph: rnd(0, 6) }); }
  const g = personGeo(), N = people.length, mk = (geo) => { const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 }), N); im.castShadow = true; im.frustumCulled = false; scene.add(im); return im; };
  const M = { hips: mk(g.hips), torso: mk(g.torso), neck: mk(g.neck), head: mk(g.head), hair: mk(g.hair), thighL: mk(g.legU), thighR: mk(g.legU), shinL: mk(g.legL), shinR: mk(g.legL), armL: mk(g.arm), armR: mk(g.arm), skirt: mk(g.skirt), bun: mk(g.bun) };
  M.skirt.material.side = THREE.DoubleSide; M.hair.material.roughness = 0.5;
  const c = new THREE.Color();
  people.forEach((p, i) => {
    p.woman = Math.random() < 0.42; p.h = rnd(0.9, 1.06) * (p.woman ? 0.95 : 1);
    const skin = SKIN[Math.floor(Math.random() * SKIN.length)], top = p.woman ? SARI[Math.floor(Math.random() * SARI.length)] : SHIRT[Math.floor(Math.random() * SHIRT.length)], low = p.woman ? top : PANTS[Math.floor(Math.random() * PANTS.length)];
    const set = (k, col) => M[k].setColorAt(i, c.setHex(col));
    set('hips', low); set('torso', top); set('neck', skin); set('head', skin); set('hair', 0x15110e); set('bun', 0x15110e); set('thighL', low); set('thighR', low); set('shinL', low); set('shinR', low);
    set('armL', p.woman || Math.random() < 0.6 ? skin : top); set('armR', p.woman ? skin : (Math.random() < 0.6 ? skin : top)); set('skirt', top);
  });
  window.__ppl2 = M;
}
function stepPeople2() {
  const M = window.__ppl2, dt = window.__dt || 1 / 60, cp = camera.position;
  people.forEach((c, i) => {
    const p = c.r.p; let [ax, az] = p[c.s], [bx, bz] = p[c.s + 1]; const L = Math.hypot(bx - ax, bz - az) || 1;
    if (!c.stand) c.t += c.v * (c.cross ? 2.4 : 1) * dt / L * c.dir;
    if (c.t > 1 || c.t < 0) { c.s += c.dir; c.t = c.dir > 0 ? 0 : 1; if (c.s < 0 || c.s >= p.length - 1) { c.s = Math.max(0, Math.min(p.length - 2, c.s)); if (!walkOn(c)) { c.dir *= -1; c.t = c.dir > 0 ? 0 : 1; } } return; }
    const nx = -(bz - az) / L, nz = (bx - ax) / L, off = c.r.w / 2 + 0.95, x = ax + (bx - ax) * c.t + nx * off * c.side, z = az + (bz - az) * c.t + nz * off * c.side;
    { const nr = nearestRoad(x, z); c.cross = !!(nr.road && nr.road !== c.r && nr.d < nr.road.w / 2 && !['footway', 'path', 'steps', 'pedestrian'].includes(nr.road.k)); }
    if (D.ring && Math.hypot(x - D.ring[0], z + D.ring[1]) < D.ring[2] - D.ring[3] / 2 + 0.6) c.side *= -1; // never across the island
    if (Math.hypot(x - cp.x, z - cp.z) > 300) return; // too far to see: skip the work
    c.ph += dt * c.v * 5.4 * (c.stand ? 0 : 1);
    const sw = Math.sin(c.ph), bob = Math.abs(Math.cos(c.ph)) * 0.035, yaw = Math.atan2((bx - ax) * c.dir, (bz - az) * c.dir) + (c.face || 0);
    c.wx = x; c.wz = z; c.wy = heightAt(x, z) + (c.r.sw ? 0.36 : 0.05); c.wyaw = yaw;
    if (personExtras(c, i, x, z, yaw, M)) return;
    if (c.lod) { for (const k of PARTS) M[k].setMatrixAt(i, CROWD.ZERO); return; }
    _q.setFromAxisAngle(_up, yaw); _r.compose(_v.set(x, heightAt(x, z) + (c.r.sw ? 0.36 : 0.05) + bob, z), _q, _s.set(c.h, c.h, c.h));
    for (const k of ['hips', 'torso', 'neck', 'head', 'hair']) M[k].setMatrixAt(i, _r);
    M.bun.setMatrixAt(i, c.woman ? _r : _m.makeScale(0, 0, 0));
    const limb = (k, px, py, rx, rz, show) => { _l.makeTranslation(px, py, 0).multiply(_m.makeRotationFromEuler(_e.set(rx, 0, rz))); if (!show) _l.scale(_s.set(0, 0, 0)); M[k].setMatrixAt(i, _m.multiplyMatrices(_r, _l)); };
    // thigh swings from the hip, the shin bends back at the knee during the swing
    const leg = (side, ph) => { const s2 = Math.sin(ph), knee = 0.75 * Math.max(0, Math.cos(ph)) + 0.08;
      _l.makeTranslation(0.095 * side, 0.9, 0).multiply(_m.makeRotationFromEuler(_e.set(-s2 * 0.42, 0, 0))); if (c.woman) _l.scale(_s.set(0, 0, 0));
      const thigh = _m.multiplyMatrices(_r, _l).clone(); M[side > 0 ? 'thighL' : 'thighR'].setMatrixAt(i, thigh);
      _l.makeTranslation(0, -0.46, 0).multiply(_m.makeRotationFromEuler(_e.set(knee, 0, 0))); M[side > 0 ? 'shinL' : 'shinR'].setMatrixAt(i, thigh.multiply(_l)); };
    leg(1, c.ph); leg(-1, c.ph + Math.PI);
    limb('armL', 0.235, 1.5, sw * 0.38, 0.07, true); limb('armR', -0.235, 1.5, -sw * 0.38, -0.07, true);
    limb('skirt', 0, 0.95, sw * 0.04, 0, c.woman);
  });
  for (const k of PARTS) M[k].instanceMatrix.needsUpdate = true;
}
// single (non-instanced) person for fares, tourists and the like; userData.arm can wave
function makePerson2(cloth, label, color) {
  const g0 = personGeo(), g = new THREE.Group(), woman = Math.random() < 0.4;
  const skin = new THREE.MeshStandardMaterial({ color: SKIN[Math.floor(Math.random() * SKIN.length)], roughness: 0.7 }), top = new THREE.MeshStandardMaterial({ color: cloth, roughness: 0.8 }), low = woman ? top : new THREE.MeshStandardMaterial({ color: PANTS[Math.floor(Math.random() * PANTS.length)], roughness: 0.85 }), hair = new THREE.MeshStandardMaterial({ color: 0x15110e, roughness: 0.5 });
  const add = (geo, mat, parent = g) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; parent.add(m); return m; };
  add(g0.hips, low); add(g0.torso, top); add(g0.neck, skin); add(g0.head, skin); add(g0.hair, hair); if (woman) add(g0.bun, hair);
  if (woman) { const s = add(g0.skirt, top); s.position.y = 0.95; s.material = top.clone(); s.material.side = THREE.DoubleSide; }
  else for (const sx of [0.095, -0.095]) { const t = add(g0.legU, low); t.position.set(sx, 0.9, 0); const sh = add(g0.legL, low, t); sh.position.y = -0.46; }
  const armR = add(g0.arm, skin); armR.position.set(0.235, 1.5, 0); armR.rotation.z = 0.09;
  const armL = add(g0.arm, skin); armL.position.set(-0.235, 1.5, 0); armL.rotation.z = -0.35; // this one waves
  g.userData.arm = armL; scene.add(g); if (label) addLabel(g, label, color || '#fff');
  return g;
}

// ===== buildings: floor ledges, roof parapets, shop awnings, roof stair rooms, grimy plinths =====
const WALLC2 = [0xf1e7d0, 0xcfe3c5, 0xf3c9c3, 0xf5e29b, 0xbfd9ec, 0xf7f5ef, 0xf6cfa5, 0xd9c8e8, 0xe4ebe6, 0xc9e6dc, 0xefd9b4, 0xb9d6c3];
const AWN = [0x2f6fb5, 0x2e8b57, 0xb0302a, 0xd9822b, 0x9aa0a6, 0xd8b13a, 0x1f6f8b, 0x8d99a6];
function buildingDetails() {
  const t0 = performance.now();
  const dmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, side: THREE.DoubleSide }); dmat.name = 'Detail';
  const amat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide }); amat.name = 'Awning';
  const bk = new Map(), get = (k) => { if (!bk.has(k)) bk.set(k, { p: [], c: [] }); return bk.get(k); };
  const quad = (B, a, b, cc, d, col) => { B.p.push(...a, ...b, ...cc, ...a, ...cc, ...d); for (let i = 0; i < 6; i++) B.c.push(col.r, col.g, col.b); };
  const SHOP = ['primary', 'secondary', 'tertiary', 'unclassified', 'trunk'];
  const centre = lm('Aberdeen Bazaar') || [0, 0];
  const white = new THREE.Color(0xffffff), dark = new THREE.Color(0x3b352d);
  let made = 0;
  D.buildings.forEach(([flat, base, top], bi) => {
    const p = []; for (let k = 0; k < flat.length; k += 2) p.push([flat[k], -flat[k + 1]]);
    const n = p.length; if (n < 3) return;
    let a2 = 0; for (let k = 0; k < n; k++) { const q = p[k], r = p[(k + 1) % n]; a2 += q[0] * r[1] - r[0] * q[1]; }
    const sgn = a2 > 0 ? 1 : -1, area = Math.abs(a2) / 2;
    const cx = p.reduce((s, q) => s + q[0], 0) / n, cz = p.reduce((s, q) => s + q[1], 0) / n, tk = Math.floor(cx / WTILE) + ':' + Math.floor(cz / WTILE);
    const B = get(tk + '|d'), A = get(tk + '|a');
    const wc = new THREE.Color(WALLC2[(bi * 7919) % WALLC2.length]), ledge = wc.clone().lerp(white, 0.55), plinth = wc.clone().lerp(dark, 0.55), par = wc.clone().multiplyScalar(0.94);
    const levels = Math.max(1, Math.round((top - base - 1.0) / 3.2)), tall = top - base > 8.8;
    let rnd2 = (bi * 2654435761) % 1000 / 1000;
    for (let k = 0; k < n; k++) {
      const q = p[k], r = p[(k + 1) % n], L = Math.hypot(r[0] - q[0], r[1] - q[1]); if (L < 0.6) continue;
      const ux = (r[0] - q[0]) / L, uz = (r[1] - q[1]) / L, ox = uz * sgn, oz = -ux * sgn; // outward
      const P = (d, along, y) => [q[0] + ux * along + ox * d, y, q[1] + uz * along + oz * d];
      // dark plinth at the foot of the wall
      quad(B, P(0.04, 0, base), P(0.04, L, base), P(0.04, L, base + 0.55), P(0.04, 0, base + 0.55), plinth);
      // slab ledge at every floor line (concrete chajja band)
      for (let f = 1; f < Math.min(levels, 7); f++) {
        const y = base + 4.2 + (f - 1) * 3.2, e = 0.35, t = 0.07;
        quad(B, P(0, -e, y + t), P(0, L + e, y + t), P(e, L + e, y + t), P(e, -e, y + t), ledge);
        quad(B, P(e, -e, y - t), P(e, L + e, y - t), P(e, L + e, y + t), P(e, -e, y + t), ledge);
        quad(B, P(0, -e, y - t), P(e, -e, y - t), P(e, L + e, y - t), P(0, L + e, y - t), ledge);
      }
      // parapet wall around the roof of taller concrete buildings
      if (tall && !hasTin(bi, top - base)) {
        const y = top, h = 0.9, th = 0.18;
        quad(B, P(0, 0, y), P(0, L, y), P(0, L, y + h), P(0, 0, y + h), par);
        quad(B, P(-th, 0, y), P(-th, L, y), P(-th, L, y + h), P(-th, 0, y + h), par);
        quad(B, P(0, 0, y + h), P(0, L, y + h), P(-th, L, y + h), P(-th, 0, y + h), ledge);
      }
      // shop awning over street-facing ground floors
      if (L > 2.5) {
        const mx = (q[0] + r[0]) / 2 + ox * 0.5, mz = (q[1] + r[1]) / 2 + oz * 0.5, nr = nearestRoad(mx, mz);
        const shop = nr.road && nr.d < nr.road.w / 2 + 7 && (SHOP.includes(nr.road.k) || (nr.road.k === 'residential' && Math.hypot(mx - centre[0], mz - centre[1]) < 900));
        if (shop) {
          rnd2 = (rnd2 * 9301 + 49297) % 233280 / 233280; const ac = new THREE.Color(AWN[Math.floor(rnd2 * AWN.length)]);
          const yi = base + 3.55, yo = base + 3.05, d = 1.25, s0 = 0.15, s1 = L - 0.15;
          quad(A, P(0, s0, yi), P(0, s1, yi), P(d, s1, yo), P(d, s0, yo), ac);
          quad(A, P(d, s0, yo), P(d, s1, yo), P(d, s1, yo - 0.22), P(d, s0, yo - 0.22), ac.clone().multiplyScalar(0.8)); // valance
        }
      }
    }
    // stair room on the roof
    if (tall && !hasTin(bi, top - base) && area > 60 && rnd2 < 0.45) {
      let ins = false; for (let i = 0, j = n - 1; i < n; j = i++) { const [xi, zi] = p[i], [xj, zj] = p[j]; if ((zi > cz) !== (zj > cz) && cx < (xj - xi) * (cz - zi) / (zj - zi) + xi) ins = !ins; }
      if (ins) {
        let best = 0, ang = 0; for (let k = 0; k < n; k++) { const q = p[k], r = p[(k + 1) % n], l = Math.hypot(r[0] - q[0], r[1] - q[1]); if (l > best) { best = l; ang = Math.atan2(r[1] - q[1], r[0] - q[0]); } }
        const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux, s = 1.3, y0 = top, y1 = top + 2.6;
        const C = (a, b, y) => [cx + ux * a + vx * b, y, cz + uz * a + vz * b];
        const cs = [[-s, -s], [s, -s], [s, s], [-s, s]];
        for (let k = 0; k < 4; k++) { const [a0, b0] = cs[k], [a1, b1] = cs[(k + 1) % 4]; quad(B, C(a0, b0, y0), C(a1, b1, y0), C(a1, b1, y1), C(a0, b0, y1), wc); }
        quad(B, C(-s - 0.2, -s - 0.2, y1), C(s + 0.2, -s - 0.2, y1), C(s + 0.2, s + 0.2, y1), C(-s - 0.2, s + 0.2, y1), ledge);
      }
    }
    made++;
  });
  let tris = 0;
  for (const [k, B] of bk) { if (!B.p.length) continue; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(B.c, 3)); g.computeVertexNormals(); addChunk(scene, g, k.endsWith('|a') ? amat : dmat, { cast: true }); tris += B.p.length / 9; }
  // weathering: walls darken towards the ground
  for (const m of chunks) { if (!genWallMats.includes(m.material)) continue; const pa = m.geometry.attributes.position, ca = m.geometry.attributes.color; if (!ca) continue;
    for (let i = 0; i < pa.count; i++) { const dy = pa.getY(i) - heightAt(pa.getX(i), pa.getZ(i)), f = 0.74 + 0.26 * Math.max(0, Math.min(1, dy / 4.2)); ca.setXYZ(i, ca.getX(i) * f, ca.getY(i) * f, ca.getZ(i) * f); }
    ca.needsUpdate = true; }
  console.log('building details:', made, 'buildings,', Math.round(tris), 'triangles,', Math.round(performance.now() - t0), 'ms');
}

// ===== raised footpaths with kerbs along town streets =====
function paveTex() {
  const S = 128, c = cnv(S), g = c.getContext('2d'); g.fillStyle = '#b9b2a6'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const v = 170 + Math.random() * 30; g.fillStyle = `rgb(${v},${v - 6},${v - 14})`; g.fillRect(x * 32 + 1, y * 32 + 1, 30, 30); }
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.08})`; g.fillRect(Math.random() * S, Math.random() * S, 2, 2); }
  for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(60,50,40,${0.05 + Math.random() * 0.08})`; g.beginPath(); g.arc(Math.random() * S, Math.random() * S, 6 + Math.random() * 14, 0, 7); g.fill(); }
  return tx(c);
}
function buildSidewalks() {
  const t0 = performance.now(), mat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: paveTex(), roughness: 0.95, side: THREE.DoubleSide }); mat.name = 'Sidewalk'; worldMap(mat, 0.55);
  const kerb = new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.9, side: THREE.DoubleSide }); kerb.name = 'Kerb';
  const MAJ = ['trunk', 'primary', 'secondary', 'tertiary'], centre = lm('Aberdeen Bazaar') || [0, 0];
  const bk = new Map(), get = (k) => { if (!bk.has(k)) bk.set(k, { top: [], side: [] }); return bk.get(k); };
  const W = 1.8, TOP = 0.36, ROAD = 0.22; let pieces = 0;
  for (const r of roads) {
    const town = r.p.some(([x, z]) => Math.hypot(x - centre[0], z - centre[1]) < 1100);
    if (!(MAJ.includes(r.k) || ((r.k === 'residential' || r.k === 'unclassified') && town))) continue;
    r.sw = true; const hw = r.w / 2;
    for (let s = 0; s < r.p.length - 1; s++) {
      const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.5) continue;
      const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx, n = Math.max(1, Math.ceil(L / 3));
      for (const side of [-1, 1]) for (let k = 0; k < n; k++) {
        const t0_ = k / n * L, t1 = (k + 1) / n * L, tm = (t0_ + t1) / 2;
        const pt = (t, d) => [ax + fx * t + nx * side * d, az + fz * t + nz * side * d];
        const [mx, mz] = pt(tm, hw + W / 2), [ix, iz] = pt(tm, hw + 0.2), [ox2, oz2] = pt(tm, hw + W - 0.1);
        if (inJunction(ix, iz) || roadsAt(ox2, oz2, 0.3) > 1 || roadsAt(mx, mz, 0.1) > 1 || hitsBuilding(mx, mz, 0) || heightAt(mx, mz) < 0.5 || nearRing(mx, mz, 6.5)) continue;
        const B = get(Math.floor(mx / WTILE) + ':' + Math.floor(mz / WTILE));
        const V = (t, d, lift) => { const [x, z] = pt(t, d); return [x, heightAt(x, z) + lift, z]; };
        const a = V(t0_, hw, TOP), b = V(t1, hw, TOP), c2 = V(t1, hw + W, TOP), d = V(t0_, hw + W, TOP);
        B.top.push(...a, ...b, ...c2, ...a, ...c2, ...d);
        const a0 = V(t0_, hw, ROAD), b0 = V(t1, hw, ROAD), c0 = V(t1, hw + W, 0), d0 = V(t0_, hw + W, 0);
        B.side.push(...a0, ...b0, ...b, ...a0, ...b, ...a, ...d0, ...c0, ...c2, ...d0, ...c2, ...d);
        pieces++;
      }
    }
  }
  for (const B of bk.values()) {
    if (B.top.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.top, 3)); g.computeVertexNormals(); addChunk(scene, g, mat); }
    if (B.side.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.side, 3)); g.computeVertexNormals(); addChunk(scene, g, kerb); }
  }
  console.log('footpaths:', pieces, 'pieces,', Math.round(performance.now() - t0), 'ms');
}

// ---------- v0.8.0: real cars ----------
// shaped bodies with wheel arches, tinted glass, lights, bumpers, mirrors, spinning wheels and Andaman (AN) number plates.
// four generic body types seen on Port Blair streets: hatchback, sedan, SUV and a small van.
const CAR_TYPES = {
  hatch: { L: 3.8, W: 1.68, r: 0.3, axF: 1.22, axR: -1.22, clear: 0.16, top: [[1.9, 0.5], [1.84, 0.76], [0.95, 0.93], [-1.7, 0.98], [-1.9, 0.9], [-1.92, 0.42]],
    glass: [[0.98, 0.9], [0.18, 1.45], [-1.45, 1.45], [-1.82, 0.95]], pillar: -0.4, light: 0.72, tail: 0.86 },
  sedan: { L: 4.25, W: 1.7, r: 0.31, axF: 1.4, axR: -1.25, clear: 0.15, top: [[2.12, 0.5], [2.06, 0.74], [1.15, 0.92], [-1.3, 0.98], [-2.08, 0.96], [-2.13, 0.45]],
    glass: [[1.18, 0.9], [0.35, 1.42], [-0.75, 1.42], [-1.35, 0.97]], pillar: -0.2, light: 0.7, tail: 0.88 },
  suv: { L: 4.35, W: 1.82, r: 0.37, axF: 1.38, axR: -1.38, clear: 0.24, top: [[2.17, 0.62], [2.12, 0.98], [1.25, 1.1], [-2.05, 1.14], [-2.17, 1.08], [-2.18, 0.5]],
    glass: [[1.28, 1.08], [0.72, 1.82], [-1.95, 1.84], [-2.08, 1.12]], pillar: -0.25, light: 0.92, tail: 1.02 },
  van: { L: 3.6, W: 1.52, r: 0.27, axF: 1.08, axR: -1.08, clear: 0.15, top: [[1.8, 0.48], [1.79, 0.9], [1.55, 0.96], [-1.72, 0.98], [-1.8, 0.95], [-1.8, 0.42]],
    glass: [[1.56, 0.94], [1.3, 1.78], [-1.66, 1.8], [-1.74, 0.97]], pillar: 0.45, light: 0.74, tail: 0.84 },
};
const CAR_COLS = [0xf2f2f0, 0xf2f2f0, 0xf4f4f2, 0xb8bcc0, 0xb8bcc0, 0x6d7378, 0xa61b1b, 0x1f4e8c, 0x1a1a1a, 0xc9b48a, 0x5c1a1b, 0x2e5e4e];
const CARG = {}, CARM = {};
function carMats() {
  if (CARM.glass) return CARM;
  CARM.glass = new THREE.MeshStandardMaterial({ color: 0x1b2630, metalness: 0.7, roughness: 0.12 });
  CARM.dark = new THREE.MeshStandardMaterial({ color: 0x1c1d1f, roughness: 0.75 });
  CARM.tyre = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.92 });
  CARM.rim = new THREE.MeshStandardMaterial({ color: 0x8e949b, metalness: 0.75, roughness: 0.35 });
  CARM.head = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, emissive: 0xfff4d6, emissiveIntensity: 0.15, metalness: 0.4, roughness: 0.2 });
  CARM.tail = new THREE.MeshStandardMaterial({ color: 0x8a0f0f, emissive: 0xff2010, emissiveIntensity: 0.25, roughness: 0.35 });
  CARM.paint = {}; return CARM;
}
const paintMat = (hex) => (carMats().paint[hex] = carMats().paint[hex] || new THREE.MeshStandardMaterial({ color: hex, metalness: 0.45, roughness: 0.32 }));
function shapeOf(pts) { const s = new THREE.Shape(); pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y))); s.closePath(); return s; }
function extrudeSide(shape, width, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 14 });
  g.rotateY(-Math.PI / 2); g.translate((width - 2 * bevel) / 2, 0, 0); return g.index ? g.toNonIndexed() : g;
}
const boxAt = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g.toNonIndexed(); };
function carGeo(type) {
  if (CARG[type]) return CARG[type];
  const v = CAR_TYPES[type], h = v.L / 2, ar = v.r + 0.06, W = v.W;
  // side profile with wheel arches, extruded across the width with rounded edges
  const s = new THREE.Shape(); s.moveTo(-h + 0.02, v.clear + 0.06);
  s.lineTo(v.axR - ar, v.clear); s.lineTo(v.axR - ar, v.r); s.absarc(v.axR, v.r, ar, Math.PI, 0, true); s.lineTo(v.axR + ar, v.clear);
  s.lineTo(v.axF - ar, v.clear); s.lineTo(v.axF - ar, v.r); s.absarc(v.axF, v.r, ar, Math.PI, 0, true); s.lineTo(v.axF + ar, v.clear);
  s.lineTo(h - 0.02, v.clear + 0.04); for (const [z, y] of v.top) s.lineTo(z, y); s.closePath();
  const body = extrudeSide(s, W, 0.06);
  const glass = extrudeSide(shapeOf(v.glass.map(([z, y]) => [z, y - 0.03])), W - 0.1, 0.07);
  const [, roofY] = v.glass[1], rz0 = v.glass[1][0] - 0.06, rz1 = v.glass[2][0] + 0.06;
  const roof = extrudeSide(shapeOf([[rz0, roofY - 0.05], [rz0 - 0.05, roofY + 0.05], [rz1 + 0.05, roofY + 0.05], [rz1, roofY - 0.05]]), W - 0.18, 0.04);
  const beltY = (v.glass[0][1] + v.glass[3][1]) / 2;
  const pillar = boxAt(W - 0.06, roofY - beltY, 0.11, 0, (roofY + beltY) / 2, v.pillar);
  const mirrors = [1, -1].map((sd) => boxAt(0.16, 0.11, 0.08, sd * (W / 2 + 0.06), v.glass[0][1] + 0.1, v.glass[0][0] - 0.22));
  const fz = v.top[0][0], rzEnd = v.top[v.top.length - 1][0];
  const dark = [boxAt(W + 0.02, 0.2, 0.16, 0, v.clear + 0.2, fz - 0.02), boxAt(W + 0.02, 0.2, 0.16, 0, v.clear + 0.22, rzEnd + 0.02),
    boxAt(W * 0.42, 0.12, 0.05, 0, v.light - 0.04, fz + 0.02), // grille
    ...[1, -1].map((sd) => boxAt(0.04, 0.06, v.L * 0.55, sd * (W / 2 + 0.01), v.clear + 0.16, (v.axF + v.axR) / 2))]; // side skirts
  const head = [1, -1].map((sd) => boxAt(0.34, 0.12, 0.08, sd * (W / 2 - 0.27), v.light, fz + 0.03));
  const tail = [1, -1].map((sd) => boxAt(0.26, 0.16, 0.08, sd * (W / 2 - 0.2), v.tail, rzEnd - 0.04));
  const plateF = new THREE.PlaneGeometry(0.5, 0.12); plateF.translate(0, v.clear + 0.2, fz + 0.065);
  const plateR = new THREE.PlaneGeometry(0.5, 0.12); plateR.rotateY(Math.PI); plateR.translate(0, v.clear + 0.24, rzEnd - 0.065);
  const tyre = new THREE.CylinderGeometry(v.r, v.r, 0.21, 20); tyre.rotateZ(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(v.r * 0.6, v.r * 0.6, 0.215, 10); rim.rotateZ(Math.PI / 2);
  CARG[type] = { v, paint: mergeGeometries([body, roof, pillar, ...mirrors]), glass, dark: mergeGeometries(dark), head: mergeGeometries(head), tail: mergeGeometries(tail), plateF, plateR, tyre, rim };
  return CARG[type];
}
function plateTex() {
  const c = cnv(256, 64), g = c.getContext('2d'); g.fillStyle = '#f4f4f0'; g.fillRect(0, 0, 256, 64); g.strokeStyle = '#111'; g.lineWidth = 4; g.strokeRect(3, 3, 250, 58);
  const L = 'ABCDEFGHJKLMNPRSTUVWXYZ'[Math.floor(Math.random() * 23)];
  g.fillStyle = '#111'; g.font = 'bold 40px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(`AN 01 ${L} ${1000 + Math.floor(Math.random() * 9000)}`, 128, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function makeCar(type, hex) {
  const G0 = carGeo(type), M0 = carMats(), g = new THREE.Group();
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); return m; };
  add(G0.paint, paintMat(hex)); add(G0.glass, M0.glass); add(G0.dark, M0.dark); add(G0.head, M0.head); add(G0.tail, M0.tail);
  const pm = new THREE.MeshStandardMaterial({ map: plateTex(), roughness: 0.6 }); add(G0.plateF, pm); add(G0.plateR, pm);
  const v = G0.v, wheels = [];
  for (const z of [v.axF, v.axR]) for (const sd of [1, -1]) { const w = new THREE.Group(); w.position.set(sd * (v.W / 2 - 0.13), v.r, z); const t = new THREE.Mesh(G0.tyre, M0.tyre), r = new THREE.Mesh(G0.rim, M0.rim); t.castShadow = true; w.add(t, r); g.add(w); wheels.push(w); }
  g.userData = { wheels, r: v.r, type };
  return g;
}
function upgradeCars() {
  const types = ['hatch', 'hatch', 'hatch', 'hatch', 'sedan', 'sedan', 'sedan', 'suv', 'suv', 'suv', 'van'];
  let n = 0;
  for (const c of traffic) {
    if (c.kind !== 'car') continue;
    c.mesh.children.forEach((m) => { m.visible = false; });
    const car3 = makeCar(types[Math.floor(Math.random() * types.length)], CAR_COLS[Math.floor(Math.random() * CAR_COLS.length)]);
    c.mesh.add(car3); c.car3 = car3; n++;
  }
  console.log('cars upgraded:', n);
}
// spinning wheels; headlights and tail-lights glow at night
let carNight = null;
function carTick(dt) {
  for (const c of traffic) { if (!c.car3 || !c.mesh.visible) continue; const sp = c.v * (c.slow ?? 1) * (c.stun > 0 ? 0 : 1); for (const w of c.car3.userData.wheels) w.rotation.x += sp * dt / c.car3.userData.r; }
  if (carNight !== night && CARM.head) { carNight = night; CARM.head.emissiveIntensity = night ? 3 : 0.15; CARM.tail.emissiveIntensity = night ? 1.6 : 0.25; }
}

// ---------- v0.9.0: on foot, Chapter 2 missions, fuel, day-night clock ----------

// ===== animated characters made with Higgsfield (rigged GLB + one clip each) =====
const CHARS = {}; const MIXERS = [];
async function loadChars() {
  const el = document.getElementById('chars'); if (!el) return;
  const src = JSON.parse(el.textContent), loader = new GLTFLoader();
  $('loadmsg').textContent = 'Loading the driver and townsfolk…';
  for (const k of Object.keys(src)) { $('loadmsg').textContent = 'Loading the driver and townsfolk ' + k + ' (' + (Object.keys(src).indexOf(k) + 1) + ' / ' + Object.keys(src).length + ')'; await new Promise((r) => setTimeout(r, 30));
    try {
      const buf = window.__b64u8(src[k]).buffer;
      const gl = await new Promise((res, rej) => loader.parse(buf, '', res, rej));
      gl.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
      CHARS[k] = gl;
    } catch (e) { console.warn('character failed', k, e); }
  }
}
// a copy of a character, scaled to `height` metres, feet on the ground, facing +Z, playing its clip
function spawnChar(key, height, fallbackCloth) {
  const C = CHARS[key];
  if (!C) { const g = makePerson2(fallbackCloth || 0x7a6a4a); g.userData.fallback = true; return { g, mixer: null, action: null }; }
  const body = SkeletonUtils.clone(C.scene), g = new THREE.Group(); g.add(body); faceForward(body);
  body.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(body), sz = new THREE.Vector3(); bb.getSize(sz);
  body.scale.multiplyScalar(height / (sz.y || 1)); body.updateMatrixWorld(true); const bb2 = new THREE.Box3().setFromObject(body), c = new THREE.Vector3(); bb2.getCenter(c);
  body.position.x -= c.x; body.position.z -= c.z; body.position.y -= bb2.min.y;
  const mixer = new THREE.AnimationMixer(body); let action = null;
  if (C.animations && C.animations.length) { action = mixer.clipAction(C.animations[0]); action.play(); }
  MIXERS.push(mixer); scene.add(g);
  return { g, mixer, action };
}
function tickMixers(dt) { for (const m of MIXERS) m.update(dt); }

// ===== the player on foot =====
const PL = { onFoot: false, x: 0, z: 0, y: 0, heading: 0, speed: 0, stamina: 100, chai: 0, health: 100, ch: null, carry: null, stepPh: 0, hurtT: 0 };
const VIEWP = { get x() { return PL.onFoot ? PL.x : car.x; }, get z() { return PL.onFoot ? PL.z : car.z; }, get heading() { return PL.onFoot ? PL.heading : car.heading; } };
window.__me = () => [VIEWP.x, VIEWP.z];
function initPlayer() {
  PL.ch = spawnChar('driver', 1.7, 0xb9a173); PL.ch.g.visible = false;
  if (PL.ch.g.userData.fallback) { PL.ch.g.traverse((o) => { if (o.isMesh && o.material && o.material.color && o.material.color.getHex() === 0xb9a173) o.material.color.setHex(0xb9a173); }); }
}
function walkBlocked(x, z) {
  if (!inBounds(x, z) || (heightAt(x, z) < 0.35 && !deckAt(x, z)) || hitsBuilding(x, z, 0.3)) return true;
  if (Math.hypot(x - car.x, z - car.z) < 1.25) return true; // the parked auto
  for (const c of extraCols) if (c[2] > 0.9 && Math.hypot(x - c[0], z - c[1]) < c[2]) return true;
  return false;
}
function surfaceLift(x, z) {
  const dk = DECKS.length ? deckAt(x, z) : null; if (dk && dk.y !== null) return dk.y - heightAt(x, z);
  const nr = nearestRoad(x, z); if (!nr.road) return 0.02;
  if (nr.d < nr.road.w / 2) return 0.24; if (nr.road.sw && nr.d < nr.road.w / 2 + 1.85) return 0.36; return 0.02;
}
function getOut() {
  if (PL.onFoot || Math.abs(car.speed) > 1.5 || HS.dlg) { if (Math.abs(car.speed) > 1.5) toast('Stop the auto first', 1.5); return; }
  const lx = Math.cos(car.heading), lz = -Math.sin(car.heading); let px = car.x + lx * 1.4, pz = car.z + lz * 1.4;
  if (walkBlocked(px, pz)) { px = car.x - lx * 1.4; pz = car.z - lz * 1.4; }
  if (walkBlocked(px, pz)) { px = car.x - Math.sin(car.heading) * 2.2; pz = car.z - Math.cos(car.heading) * 2.2; }
  PL.onFoot = true; window.__onFoot = true; PL.x = px; PL.z = pz; PL.heading = car.heading; PL.speed = 0; car.speed = 0;
  PL.ch.g.visible = true; sndTone([[300, 0, 0.05], [220, 0.06, 0.06]], 0.06, 'square');
}
function getIn() {
  if (!PL.onFoot) return;
  if (Math.hypot(PL.x - car.x, PL.z - car.z) > 3) { toast('Walk back to your auto to get in', 1.5); return; }
  if (PL.carry) { toast('Put down what you are carrying first', 1.5); return; }
  PL.onFoot = false; window.__onFoot = false; PL.ch.g.visible = false; sndTone([[220, 0, 0.05], [300, 0.06, 0.06]], 0.06, 'square');
}
function stepFoot(dt) {
  if (!PL.onFoot) return;
  // never get stuck with a broken position
  if (!isFinite(PL.x) || !isFinite(PL.z)) { PL.x = car.x + Math.cos(car.heading) * 1.4; PL.z = car.z - Math.sin(car.heading) * 1.4; }
  if (!isFinite(PL.heading)) PL.heading = car.heading; if (!isFinite(PL.speed)) PL.speed = 0; if (!isFinite(PL.y)) PL.y = heightAt(PL.x, PL.z);
  const run = (keys.ShiftLeft || keys.ShiftRight) && (!PL.carry || PL.carry.userData.light) && PL.stamina > 1 && PL.hurtT <= 0;
  const fwd = keys.KeyW || keys.ArrowUp, back = keys.KeyS || keys.ArrowDown, left = keys.KeyA || keys.ArrowLeft, right = keys.KeyD || keys.ArrowRight;
  const top = PL.hurtT > 0 ? 0 : run && fwd ? 5.0 : PL.carry ? 1.3 : 1.6, want = fwd ? top : back ? -0.9 : 0;
  PL.speed += Math.max(-9 * dt, Math.min(7 * dt, want - PL.speed));
  PL.heading += ((left ? 1 : 0) - (right ? 1 : 0)) * 2.7 * dt;
  if (run && fwd) PL.stamina = Math.max(0, PL.stamina - (PL.chai > 0 ? 6 : 13) * dt); else PL.stamina = Math.min(100, PL.stamina + 14 * dt);
  PL.chai = Math.max(0, PL.chai - dt); PL.hurtT -= dt; PL.health = Math.min(100, PL.health + 2 * dt);
  const nx = PL.x + Math.sin(PL.heading) * PL.speed * dt, nz = PL.z + Math.cos(PL.heading) * PL.speed * dt;
  if (!walkBlocked(nx, nz) || walkBlocked(PL.x, PL.z)) { PL.x = nx; PL.z = nz; } else if (!walkBlocked(nx, PL.z)) PL.x = nx; else if (!walkBlocked(PL.x, nz)) PL.z = nz; else PL.speed = 0;
  const yT = heightAt(PL.x, PL.z) + surfaceLift(PL.x, PL.z); PL.y += (yT - PL.y) * Math.min(1, 15 * dt); if (Math.abs(PL.y - yT) > 2) PL.y = yT;
  const g = PL.ch.g; g.position.set(PL.x, PL.y, PL.z); g.rotation.set(0, PL.heading, 0);
  const sp = Math.abs(PL.speed);
  if (PL.ch.action) { PL.ch.action.timeScale = sp < 0.15 ? 0 : (PL.speed < 0 ? -1 : 1) * Math.min(2.6, sp / 1.4); if (sp < 0.15) PL.ch.action.time = 0.0; }
  // footsteps
  PL.stepPh += sp * dt / 0.75; if (PL.stepPh > 1) { PL.stepPh -= 1; sndNoise(0.012 + sp * 0.003, 0.04, 900); }
  // traffic brakes for you, or knocks you down
  for (const c of traffic) {
    const m = c.mesh, dx = PL.x - m.position.x, dz = PL.z - m.position.z; if (dx * dx + dz * dz > 900) continue;
    const a = m.rotation.y, fx = Math.sin(a), fz = Math.cos(a), lf = dx * fx + dz * fz, ls = dx * fz - dz * fx, [hw, hl] = TDIM[c.kind];
    if (lf > 0 && lf < hl + 13 && Math.abs(ls) < hw + 1.0) { c.slow = Math.min(c.slow ?? 1, Math.max(0, (lf - hl - 2) / 10)); if (lf < hl + 6 && Math.random() < dt * 0.8) horn(); }
    if (Math.abs(ls) < hw + 0.35 && Math.abs(lf) < hl + 0.35 && PL.hurtT <= 0) {
      const v = c.v * (c.slow ?? 1); if (v > 1.5) { PL.health -= 30; PL.hurtT = 1.6; PL.speed = 0; const k = 1.5; if (!walkBlocked(PL.x + fz * Math.sign(ls || 1) * k, PL.z - fx * Math.sign(ls || 1) * k)) { PL.x += fz * Math.sign(ls || 1) * k; PL.z -= fx * Math.sign(ls || 1) * k; } sndNoise(0.5, 0.3, 700); HS.shake = 0.8; toast('😵 Hit by a ' + (c.kind === 'bus' ? 'bus' : c.kind) + '! Watch the traffic!', 2); c.stun = 2; }
    }
  }
  if (PL.health <= 0) { // wake up at G B Pant Hospital
    const h = HOSP; PL.health = 100; PL.hurtT = 0; HS.cash = Math.max(0, HS.cash - 300); saveGame();
    if (HS.state === 'mission') failMission('You were knocked down and taken to hospital.');
    if (h) { const i = nearestNode(h[0], h[1], true); const p = roadside(i); PL.x = p[0]; PL.z = p[1]; }
    banner('HOSPITAL', 'G B Pant Hospital patched you up. Bill: ₹300\nYour auto is where you left it.', '#ff8f6b', 4.5);
  }
}
function footCamera(dt) {
  const fx = Math.sin(PL.heading), fz = Math.cos(PL.heading);
  let d = 4.3; for (; d > 1.2; d -= 0.4) if (!hitsBuilding(PL.x - fx * d, PL.z - fz * d, 0.3)) break;
  const tx = PL.x - fx * d, tz = PL.z - fz * d, ty = Math.max(PL.y + 2.1, heightAt(tx, tz) + 1.2);
  camera.position.lerp(new THREE.Vector3(tx, ty, tz), 1 - Math.pow(0.003, dt));
  camLook.lerp(new THREE.Vector3(PL.x + fx * 1.5, PL.y + 1.45, PL.z + fz * 1.5), 1 - Math.pow(0.001, dt)); camera.lookAt(camLook);
  sun.position.set(PL.x + sunDir.x * 300, PL.y + sunDir.y * 300, PL.z + sunDir.z * 300); sun.target.position.set(PL.x, PL.y, PL.z);
  if (raining) { rain.position.set(camera.position.x, camera.position.y - 20, camera.position.z); const a = rainGeo.attributes.position.array; for (let i = 0; i < rainN; i++) { let y = a[i * 6 + 1] - 40 * dt; if (y < 0) y += 60; a[i * 6 + 1] = y; a[i * 6 + 4] = y - 0.9; } rainGeo.attributes.position.needsUpdate = true; }
}

// ===== real places: petrol pumps, hospital, chai shops (OpenStreetMap) =====
const B2T = (x, y) => [x, -y];
const PUMPS = [[-236.4, -107.0, 'Petrol Pump'], [-915.1, -772.4, 'Petrol Pump'], [-1082.8, -2625.9, 'Indian Oil']].map(([x, y, n]) => [...B2T(x, y), n]);
const HOSP = B2T(695.5, 637.0);
const CHAI = [[62.2, 36.9, 'Sagar Cool Bar'], [678.9, 184.4, 'Marina Cafe'], [146.1, -262.8, 'Annapurna'], [-578.3, -195.8, 'Mambos']].map(([x, y, n]) => [...B2T(x, y), n]);
const FU = { fuel: 100, pumpSpots: [] };
function buildPlaces() {
  try { const f = JSON.parse(localStorage.getItem('pbh_fuel') || 'null'); if (typeof f === 'number') FU.fuel = f; } catch (e) {}
  const canopyM = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.5 }), redM = new THREE.MeshStandardMaterial({ color: 0xd8262b, roughness: 0.5 }), blueM = new THREE.MeshStandardMaterial({ color: 0x1f3f8f, roughness: 0.5 }), greyM = new THREE.MeshStandardMaterial({ color: 0x6f747a, roughness: 0.6 });
  const signTex = (txt) => canvasTex(512, 128, (g) => { g.fillStyle = '#1f3f8f'; g.fillRect(0, 0, 512, 128); g.fillStyle = '#ff8c1a'; g.fillRect(0, 96, 512, 32); g.fillStyle = '#fff'; g.font = 'bold 60px sans-serif'; g.textAlign = 'center'; g.fillText(txt.toUpperCase(), 256, 72); });
  for (const [x0, z0, name] of PUMPS) {
    const i = nearestNode(x0, z0, true); if (i < 0) continue; const n = GR.nodes[i], nb = n.e[0] ? GR.nodes[n.e[0][0]] : n;
    const ux = nb.x - n.x, uz = nb.z - n.z, L = Math.hypot(ux, uz) || 1, side = roadside(i), px = side[0] + (side[0] - n.x) / (Math.hypot(side[0] - n.x, side[1] - n.z) || 1) * 4, pz = side[1] + (side[1] - n.z) / (Math.hypot(side[0] - n.x, side[1] - n.z) || 1) * 4;
    const g = new THREE.Group(), y = heightAt(px, pz); g.position.set(px, y, pz); g.rotation.y = Math.atan2(ux / L, uz / L); scene.add(g);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(9, 0.25, 7), new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 0.9 })); slab.position.y = 0.12; slab.receiveShadow = true; g.add(slab);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.5, 6.5), canopyM); roof.position.y = 5; roof.castShadow = true; g.add(roof);
    const band = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.32, 6.6), redM); band.position.y = 4.7; g.add(band);
    for (const [cx, cz] of [[-3.5, 0], [3.5, 0]]) { const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.7, 10), canopyM); col.position.set(cx, 2.35, cz); col.castShadow = true; g.add(col); }
    for (const cx of [-1.5, 1.5]) { const d = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.7, 0.45), blueM); d.position.set(cx, 1.1, 0); d.castShadow = true; g.add(d); const disp = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.35), new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0x33ff66, emissiveIntensity: 0.4 })); disp.position.set(cx, 1.5, 0.23); g.add(disp); }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 7, 8), greyM); pole.position.set(5.5, 3.5, -3); g.add(pole);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), new THREE.MeshStandardMaterial({ map: signTex(name), side: THREE.DoubleSide })); sign.position.set(5.5, 6.6, -3); g.add(sign);
    extraCols.push([px, pz, 0.6]); FU.pumpSpots.push([px, pz, name]);
  }
  for (const c of CHAI) { const i = nearestNode(c[0], c[1], true); if (i >= 0) { const p = roadside(i); c[0] = p[0]; c[1] = p[1]; } const g = makeStall(c[2]); g.position.set(c[0], heightAt(c[0], c[1]) + surfaceLift(c[0], c[1]), c[1]); }
}
function makeStall(name) {
  const g = new THREE.Group(); scene.add(g);
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4a32, roughness: 0.9 }), tin = new THREE.MeshStandardMaterial({ color: 0x8f3a2a, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
  const counter = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 0.8), wood); counter.position.y = 0.5; counter.castShadow = true; g.add(counter);
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.6), tin); roof.rotation.x = -Math.PI / 2 + 0.25; roof.position.y = 2.3; g.add(roof);
  for (const x of [-1.0, 1.0]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6), wood); p.position.set(x, 1.15, -0.4); g.add(p); }
  const kettle = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.3, 10), new THREE.MeshStandardMaterial({ color: 0xbfc4c8, metalness: 0.8, roughness: 0.3 })); kettle.position.set(-0.4, 1.15, 0); g.add(kettle);
  addLabel(g, '☕ ' + name, '#ffd8a8'); return g;
}

// ===== day and night: the clock moves the sun =====
const CLK = { t: 9.0, last: null, upd: 0 };
try { const t = parseFloat(localStorage.getItem('pbh_clock')); if (t >= 0 && t < 24) CLK.t = t; } catch (e) {}
const isNightAt = (t) => t < 5.9 || t >= 18.6;
function tickClock(dt) {
  if (HS.state === 'mission' && HS.m && HS.m.night) { if (!CLK.nightJob) { CLK.nightJob = true; if (!isNightAt(CLK.t)) CLK.t = 21; } } else CLK.nightJob = false; // night jobs happen at night
  CLK.t = (CLK.t + dt / 75) % 24; CLK.upd -= dt; if (CLK.upd > 0) return; CLK.upd = 1.5;
  try { localStorage.setItem('pbh_clock', CLK.t.toFixed(3)); localStorage.setItem('pbh_fuel', FU.fuel.toFixed(1)); } catch (e) {}
  const n = isNightAt(CLK.t); if ((CLK.last === null || n !== CLK.last) && n !== night && !(HS.m && HS.m.night)) setNight(n); CLK.last = n; // sync on load, then switch at dusk and dawn
  const day = Math.max(0, Math.min(1, (CLK.t - 6) / 12)), elev = Math.sin(day * Math.PI) * 72 + 3;
  sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - elev), THREE.MathUtils.degToRad(90 + 180 * day));
  su.sunPosition.value.copy(sunDir); if (water) water.material.uniforms.sunDirection.value.copy(sunDir);
  if (!night && window.__sunBase) { const k = Math.max(0.3, Math.min(1, elev / 25)); sun.intensity = window.__sunBase * k; sun.color.set(0xfff0d8).lerp(new THREE.Color(0xff9a4a), 1 - k); }
  const hh = Math.floor(CLK.t), mm = Math.floor((CLK.t - hh) * 60); $('clock').textContent = (n ? '🌙 ' : '☀️ ') + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
}

// ===== fuel =====
function tickFuel(dt) {
  if (!PL.onFoot) FU.fuel = Math.max(0, FU.fuel - Math.abs(car.speed) * dt / 300);
  window.__noFuel = FU.fuel <= 0;
  if (FU.fuel <= 0 && !FU.warned) { FU.warned = true; toast('⛽ Out of fuel! Push to a pump, or press P to call a fuel boy (₹250)', 5); }
  if (FU.fuel > 0) FU.warned = false;
  if (FU.fuel < 15 && FU.fuel > 0 && !FU.low) { FU.low = true; toast('⛽ Fuel low! Find a petrol pump (⛽ on the map)', 4); } if (FU.fuel > 20) FU.low = false;
}
function nearPump() { for (const p of FU.pumpSpots) if (Math.hypot(p[0] - car.x, p[1] - car.z) < 10) return p; return null; }
function refuel() { const need = 100 - FU.fuel, cost = Math.ceil(need * 3); if (need < 1) { toast('Tank is already full', 1.5); return; } if (HS.cash < cost) { toast(`Not enough cash: a full tank costs ${rupees(cost)}`, 2.5); return; } HS.cash -= cost; FU.fuel = 100; saveGame(); sndCash(); toast(`⛽ Filled up for ${rupees(cost)}`, 2.5); }

// ===== walking graph (footpaths and steps too) for runners =====
const GW = { nodes: [] };
function buildWalkGraph() {
  const map = new Map(), id = (x, z) => { const k = Math.round(x) + ':' + Math.round(z); let i = map.get(k); if (i === undefined) { i = GW.nodes.length; map.set(k, i); GW.nodes.push({ x, z, e: [] }); } return i; };
  for (const r of roads) { if (r.p.length < 2) continue; let prev = id(r.p[0][0], r.p[0][1]);
    for (let s = 1; s < r.p.length; s++) { const [ax, az] = r.p[s - 1], [bx, bz] = r.p[s], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 10));
      for (let k = 1; k <= n; k++) { const cur = id(ax + (bx - ax) * k / n, az + (bz - az) * k / n); if (cur !== prev) { const A = GW.nodes[prev], Bn = GW.nodes[cur], l = Math.hypot(A.x - Bn.x, A.z - Bn.z); A.e.push([cur, l]); Bn.e.push([prev, l]); } prev = cur; } } }
}
function nearestW(x, z) { let bi = -1, bd = 1e18; GW.nodes.forEach((n, i) => { const d = (n.x - x) ** 2 + (n.z - z) ** 2; if (d < bd) { bd = d; bi = i; } }); return bi; }
function astarW(s, t) {
  const N = GW.nodes; if (s < 0 || t < 0) return null; const g = new Float64Array(N.length).fill(Infinity), from = new Int32Array(N.length).fill(-1), closed = new Uint8Array(N.length), T = N[t];
  const open = [[0, s]]; g[s] = 0;
  while (open.length) { let bi = 0; for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i; const [, u] = open.splice(bi, 1)[0]; if (closed[u]) continue; if (u === t) break; closed[u] = 1;
    for (const [v, L] of N[u].e) { const ng = g[u] + L; if (ng < g[v]) { g[v] = ng; from[v] = u; open.push([ng + Math.hypot(N[v].x - T.x, N[v].z - T.z), v]); } } if (open.length > 4000) break; }
  if (from[t] < 0) return null; const p = []; for (let u = t; u !== -1; u = from[u]) p.push(u); return p.reverse();
}

// ===== Chapter 2 missions: driving + on foot =====
const C2 = [
  { id: 'n1', after: 'm1', title: 'Chor! Chor!', sub: 'Catch the bazaar pickpocket', giver: 'pinky', pay: 500, noBoard: true, noTimer: true,
    intro: [['Pinky', 'Bhaiya!! A boy just snatched my purse — he ran into the bazaar!'], ['Tip', 'Press F to jump out of the auto. Hold Shift to sprint (watch your stamina). Catch him!']],
    steps: [{ kind: 'exit', text: 'Jump out of the auto (F)' }, { kind: 'chase', text: 'Catch the pickpocket!' }, { kind: 'return', npc: 'pinky', text: 'Give the purse back to Pinky (E)' }],
    outro: [['Pinky', 'My purse! You are a hero. Take this — and please do not tell my mother I was shopping again.']] },
  { id: 'n2', after: 'm2', title: 'Phat! Puncture', sub: 'A flat tyre on the way to the stadium', giver: 'vicky', pay: 450, pace: 6, extraTime: 75, puncture: 380, endAt: 'Netaji Stadium',
    intro: [['Vicky', 'I am coaching the kids\' cricket match at Netaji Stadium. Can you take me there?'], ['Vicky', 'And please — no potholes this time!']],
    steps: [{ go: 'Netaji Stadium', text: 'Drop Vicky at Netaji Stadium', drop: true }],
    outro: [['Vicky', 'Ha! A puncture AND we made it in time. You are a proper auto-wala now.']] },
  { id: 'n3', after: 'm3', title: 'Machli Ki Tokri', sub: 'Unload the fishing boat', giver: 'shankar_mama', pay: 600, noTimer: true, endAt: 'Aberdeen Bazaar',
    intro: [['Shankar Mama', 'The night boat is back at Phoenix Bay with three crates of fish. My back is gone, beta.'], ['Shankar Mama', 'Carry the crates from the jetty to your auto, then we take them to the bazaar.']],
    steps: [{ kind: 'exit', text: 'Get out of the auto (F)' }, { kind: 'carry', n: 3, item: 'crate', text: 'Carry the fish crates to your auto' }, { kind: 'enter', text: 'Get back in the auto (F)' }, { go: 'Aberdeen Bazaar', text: 'Deliver the fish to the bazaar market', drop: true }],
    outro: [['Shankar Mama', 'Three crates, not one fish dropped! Here is your share, and some fish for your dinner.']] },
  { id: 'n4', after: 'm4', title: 'Peecha Karo', sub: 'Tail the net thieves', giver: 'tiger', pay: 1000, noTimer: true, endAt: 'Haddo',
    intro: [['Tiger', 'Some fellows in a white SUV are stealing fishing nets from the boats. The police need their godown.'], ['Tiger', 'I will ride with you. Follow them — not too close, or they will see us. Then get a photo of their number plate.']],
    steps: [{ kind: 'tail', to: 'Haddo', text: 'Follow the white SUV without being spotted' }, { kind: 'exit', text: 'Park and get out quietly (F)' }, { kind: 'plate', text: 'Sneak up and photograph the number plate (E)' }, { kind: 'enter', text: 'Get back in the auto (F)' }],
    outro: [['Tiger', 'Got it! AN 01 ... the police will love this. You are braver than you look, auto-wala.']] },
  { id: 'n5', after: 'n4', title: 'Selfie Point', sub: 'Photographer for the tourists', giver: 'tourist', pay: 900, pace: 6, extraTime: 150, endAt: "Corbyn's Cove",
    intro: [['Tourist', 'Our phone camera is broken. Can you take some photos of us at Marina Park?'], ['Tourist', 'Then the beach at Corbyn\'s Cove for the sunset, please!']],
    steps: [{ go: 'Marina Park', text: 'Drive the tourists to Marina Park', hold: 2 }, { kind: 'exit', text: 'Get out of the auto (F)' }, { kind: 'photo', n: 3, text: 'Take photos at the 3 best spots (E)' }, { kind: 'enter', text: 'Get back in the auto (F)' }, { go: "Corbyn's Cove", text: "Drive them to Corbyn's Cove beach", drop: true }],
    outro: [['Tourist', 'These photos are beautiful! You should open a studio. Here, a big tip.']] },
  { id: 'n6', after: 'm6', title: 'Amma Ki Dawai', sub: 'Up the steps where autos cannot go', giver: 'vicky', pay: 700, noBoard: true, noTimer: true, night: true, endAt: 'Goal Ghar',
    intro: [['Vicky', 'Ma\'s old friend Amma lives up the hill steps in Haddo. She needs her medicine tonight.'], ['Vicky', 'Autos cannot go up there — park at the bottom and walk up. Take a torch… well, take your phone light!']],
    steps: [{ go: 'Haddo', text: 'Drive to Haddo', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' }, { kind: 'return', npc: 'amma', text: 'Walk up the steps and give Amma her medicine (E)' }],
    outro: [['Amma', 'Jeete raho, beta! Come, have some payasam before you go.']] },
  { id: 'n7', after: 'm7', title: 'Flight Pakdo', sub: 'Get the businessman to the airport', giver: 'businessman', pay: 1100, pace: 8.5, extraTime: 50, endAt: 'Veer Savarkar Airport',
    intro: [['Mr. Menon', 'My ferry was late and my Chennai flight leaves in a few minutes! Airport — fast!'], ['Mr. Menon', 'Oh no — the porter left my suitcase on the jetty! Please grab it!']],
    steps: [{ kind: 'exit', text: 'Get out of the auto (F)' }, { kind: 'carry', n: 1, item: 'suitcase', text: 'Fetch the suitcase from the jetty' }, { kind: 'enter', text: 'Get back in the auto (F)' }, { go: 'Veer Savarkar Airport', text: 'Race to Veer Savarkar Airport', drop: true }],
    outro: [['Mr. Menon', 'Made it with two minutes to spare! Keep the change — all of it!']] },
  { id: 'n8', after: 'n7', title: 'Mela Ki Raat', sub: 'Lost children at the island festival', giver: 'shankar_mama', pay: 2000, night: true, noTimer: true, endAt: 'Clock Tower',
    intro: [['Shankar Mama', 'Beta, the Island Tourism Festival is on at Netaji Stadium tonight…'], ['Shankar Mama', '…and my three grandchildren have run off into the crowd! Help me find them!']],
    steps: [{ go: 'Netaji Stadium', text: 'Drive to the festival at Netaji Stadium', hold: 2 }, { kind: 'exit', text: 'Get out of the auto (F)' }, { kind: 'kids', n: 3, text: 'Find the 3 lost children in the crowd (E)' }, { kind: 'enter', text: 'Get back in the auto with the kids (F)' }, { go: 'Clock Tower', text: 'Take everyone home to the Clock Tower', drop: true }],
    outro: [['Shankar Mama', 'All three! Bless you, beta. From today you are family.']] },
];
const MS = { npcs: {} };
function addChapter2() {
  for (const m of C2) { const i = MISSIONS.findIndex((q) => q.id === m.after); if (!MISSIONS.find((q) => q.id === m.id)) MISSIONS.splice(i + 1, 0, m); }
  HOME.businessman = 'Aberdeen Jetty'; NAMES.businessman = 'Mr. Menon'; NAMES.amma = 'Amma';
  // new people in town
  const menon = spawnChar('businessman', 1.74, 0xf4f4f4); menon.g.userData.key = 'businessman'; menon.g.userData.col = [0, 0, 0]; extraCols.push(menon.g.userData.col); npcs.push(menon.g); addLabel(menon.g, 'Mr. Menon', '#c8d8ff');
  const amma = spawnChar('amma', 1.55, 0x6f8f5a); amma.g.userData.key = 'amma'; amma.g.userData.col = [0, 0, 0]; extraCols.push(amma.g.userData.col); addLabel(amma.g, 'Amma', '#ffe0a8');
  MS.npcs.amma = amma.g;
}
// the far end of a footpath / steps near a place: somewhere only walkers reach
function footSpot(name) {
  const c = lm(name) || [0, 0], dn = GR.nodes.filter((n) => n.e.length && Math.hypot(n.x - c[0], n.z - c[1]) < 1000);
  const driveDist = (x, z) => { let d = 1e9; for (const n of dn) d = Math.min(d, Math.hypot(n.x - x, n.z - z)); return d; };
  let best = null, bs = -1e9;
  for (const r of roads) { if (!['steps', 'footway', 'path'].includes(r.k)) continue;
    for (const [x, z] of r.p) { const d = Math.hypot(x - c[0], z - c[1]); if (d > 800 || walkBlocked(x, z)) continue; const off = Math.min(80, driveDist(x, z)); const score = (off >= 25 ? 1000 : 0) + off * 3 - d * 0.5; if (score > bs) { bs = score; best = [x, z]; } } }
  if (best) return best;
  const i = nearestNode(c[0], c[1], true), n = GR.nodes[i]; for (let a = 0; a < 6.28; a += 0.4) { const x = n.x + Math.cos(a) * 30, z = n.z + Math.sin(a) * 30; if (!walkBlocked(x, z)) return [x, z]; } return [n.x, n.z];
}
// a walkable spot up a hillside, well away from any drivable road
function hillSpot(name) {
  const c = lm(name) || [0, 0], dn = GR.nodes.filter((n) => n.e.length && Math.hypot(n.x - c[0], n.z - c[1]) < 1000);
  let best = null, bs = -1e9;
  for (let k = 0; k < 2500; k++) {
    const a = Math.random() * 6.283, r = 40 + Math.random() * 600, x = c[0] + Math.cos(a) * r, z = c[1] + Math.sin(a) * r; if (walkBlocked(x, z)) continue;
    let d = 1e9, nh = 0; for (const n of dn) { const dd = Math.hypot(n.x - x, n.z - z); if (dd < d) { d = dd; nh = heightAt(n.x, n.z); } }
    if (d < 35 || d > 120) continue; const h = heightAt(x, z), rise = h - nh; if (rise < 6) continue;
    // not too steep right where she stands
    if (Math.abs(heightAt(x + 2, z) - heightAt(x - 2, z)) > 2 || Math.abs(heightAt(x, z + 2) - heightAt(x, z - 2)) > 2) continue;
    const score = rise - r / 60; if (score > bs) { bs = score; best = [x, z]; }
  }
  return best || footSpot(name);
}
function makeCottage(x, z, face) {
  const g = new THREE.Group(), y = heightAt(x, z); g.position.set(x, y, z); g.rotation.y = face; scene.add(g);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 3.4), new THREE.MeshStandardMaterial({ color: 0xcfe0e8, roughness: 0.95 })); wall.position.y = 1.2; wall.castShadow = wall.receiveShadow = true; g.add(wall);
  const roofG = new THREE.CylinderGeometry(0.01, 3.2, 1.4, 4, 1); roofG.rotateY(Math.PI / 4); roofG.scale(1.05, 1, 0.85); const roof = new THREE.Mesh(roofG, new THREE.MeshStandardMaterial({ color: 0x8f3a2a, roughness: 0.6, metalness: 0.3 })); roof.position.y = 3.3; roof.castShadow = true; g.add(roof);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.9), new THREE.MeshStandardMaterial({ color: 0x5a3a22 })); door.position.set(0, 0.95, 1.71); g.add(door);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.7), new THREE.MeshStandardMaterial({ color: 0x223344, emissive: 0xffc070, emissiveIntensity: 0.5 })); win.position.set(1.3, 1.5, 1.71); g.add(win);
  extraCols.push([x, z, 2.3]);
}
const npcOf = (k) => (k === 'amma' ? MS.npcs.amma : npcBy(k));
function walkSpotNear(x, z, rmin, rmax, avoid) {
  for (let k = 0; k < 200; k++) { const a = Math.random() * 6.28, r = rmin + Math.random() * (rmax - rmin), px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (walkBlocked(px, pz) || heightAt(px, pz) < 0.6) continue; if (avoid && avoid.some((q) => Math.hypot(q[0] - px, q[1] - pz) < 12)) continue; return [px, pz]; }
  return [x + rmin, z];
}
function crateMesh(item) {
  if (item === 'suitcase') { const g = new THREE.Group(); const b = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, 0.2), new THREE.MeshStandardMaterial({ color: 0x3a2f2a, roughness: 0.6 })); b.castShadow = true; g.add(b); const h = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.015, 6, 12, Math.PI), new THREE.MeshStandardMaterial({ color: 0x111111 })); h.position.y = 0.18; g.add(h); return g; }
  const g = new THREE.Group(); const b = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.32, 0.42), new THREE.MeshStandardMaterial({ color: 0x8a6a42, roughness: 0.95 })); b.castShadow = true; g.add(b);
  const fish = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.34), new THREE.MeshStandardMaterial({ color: 0x9fb4c4, metalness: 0.6, roughness: 0.3 })); fish.position.y = 0.16; g.add(fish); return g;
}
function flash() { const d = document.createElement('div'); d.style.cssText = 'position:fixed;inset:0;background:#fff;opacity:.9;z-index:8;pointer-events:none;transition:opacity .5s'; document.body.appendChild(d); requestAnimationFrame(() => { d.style.opacity = '0'; }); setTimeout(() => d.remove(), 600); sndNoise(0.25, 0.08, 4000); setTimeout(() => sndNoise(0.15, 0.05, 3000), 90); }
function stepDone() {
  sndTone([[880, 0, 0.1], [1175, 0.1, 0.15]], 0.1); MS.cur = null;
  HS.step++; if (HS.step >= HS.m.steps.length) finishMission(); else beginStep(false);
}
// called by beginStep for steps that have a `kind`
function kindBegin(st) {
  const m = HS.m; MS.cur = { st, t: 0 };
  const S = MS.cur;
  if (st.kind === 'chase') {
    const T = spawnChar('thief', 1.68, 0xb03030); S.thief = T; addLabel(T.g, '🏃 Chor!', '#ff6b6b');
    const fx = Math.sin(PL.heading), fz = Math.cos(PL.heading); S.x = PL.x + fx * 7; S.z = PL.z + fz * 7; if (walkBlocked(S.x, S.z)) { S.x = PL.x - fz * 5; S.z = PL.z + fx * 5; }
    if (!isFinite(S.x) || !isFinite(S.z)) { S.x = car.x + 6; S.z = car.z; }
    S.path = null; S.pi = 0; S.lostT = 0; S.v = 4.1; S.headStart = 1.2;
  }
  if (st.kind === 'carry') {
    const item = st.item || 'crate'; S.n = st.n; S.done = 0; S.item = item;
    const base = item === 'suitcase' ? (lm('Aberdeen Jetty') || [car.x, car.z]) : [car.x, car.z];
    const p = item === 'suitcase' ? walkSpotNear(base[0], base[1], 25, 60) : walkSpotNear(car.x, car.z, 16, 26);
    S.pile = p; S.crates = [];
    for (let k = 0; k < st.n; k++) { const c = crateMesh(item); c.position.set(p[0] + (k % 2) * 0.65, heightAt(p[0], p[1]) + surfaceLift(p[0], p[1]) + 0.18 + Math.floor(k / 2) * 0.34, p[1]); scene.add(c); S.crates.push(c); }
  }
  if (st.kind === 'photo') { const c = lm('Marina Park') || [car.x, car.z]; S.spots = []; for (let k = 0; k < st.n; k++) S.spots.push(walkSpotNear(c[0], c[1], 15, 55, S.spots)); S.done = 0; S.marks = S.spots.map((p) => { const g = new THREE.Group(); g.position.set(p[0], heightAt(p[0], p[1]) + 0.3, p[1]); scene.add(g); addLabel(g, '📷 Photo spot', '#9be7ff'); return g; }); }
  if (st.kind === 'kids') { const c = lm('Netaji Stadium') || [car.x, car.z]; S.kids = []; S.done = 0; for (let k = 0; k < st.n; k++) { const p = walkSpotNear(c[0], c[1], 20, 75, S.kids.map((q) => [q.g.position.x, q.g.position.z])); const g = makePerson2([0xff7043, 0x42a5f5, 0xffca28][k], '👧 Lost child', '#ffd166'); g.userData.labelEl.textContent = ['👦 Raju', '👧 Meena', '👦 Chotu'][k]; placeNpc(g, p); g.scale.setScalar(0.62); S.kids.push({ g, found: false }); } }
  if (st.kind === 'tail') {
    const dest = placeOf(st.to), ids = routeBetween([car.x, car.z], dest); if (!ids) { stepDone(); return; }
    const pts = ids.map((i) => [GR.nodes[i].x, GR.nodes[i].z]); let acc = 0, start = 0; for (let i = 1; i < pts.length; i++) { acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (acc > 45) { start = i; break; } }
    S.pts = pts.slice(start); S.i = 0; S.u = 0; S.v = 0; S.spotT = 0; S.lostT = 0; S.arrived = false;
    S.suv = makeCar('suv', 0xf4f4f2); scene.add(S.suv); addLabel(S.suv, '🚙 Suspects', '#ff9a6b');
  }
  if (st.kind === 'plate') { const T = MS.tailSuv; S.spot = T ? [T.position.x - Math.sin(T.rotation.y) * 3.2, T.position.z - Math.cos(T.rotation.y) * 3.2] : [car.x, car.z]; }
  if (st.kind === 'return') { const g = npcOf(st.npc); if (g) { if (g.userData.riding) alight(g, roadside(Math.max(0, nearestNode(car.x, car.z, true)))); } }
}
function cleanupKind() {
  const S = MS.cur; if (!S) return;
  if (S.thief) { scene.remove(S.thief.g); S.thief.g.userData.labelEl && S.thief.g.userData.labelEl.remove(); }
  if (S.crates) for (const c of S.crates) { c.parent && c.parent.remove(c); }
  if (S.marks) for (const g of S.marks) { scene.remove(g); g.userData.labelEl && g.userData.labelEl.remove(); }
  if (S.kids) for (const k of S.kids) { scene.remove(k.g); k.g.userData.labelEl && k.g.userData.labelEl.remove(); }
  MS.cur = null; PL.carry = null;
}
function removeLabelOf(g) { const i = labels.findIndex((l) => l[0] === g); if (i >= 0) { labels[i][1].remove(); labels.splice(i, 1); } }
// per-frame logic for the active on-foot / special step
function stepKinds(dt) {
  const m = HS.m; if (HS.state !== 'mission' || !m) { if (MS.cur) cleanupKind(); if (MS.tailSuv && HS.state !== 'mission') { scene.remove(MS.tailSuv); removeLabelOf(MS.tailSuv); MS.tailSuv = null; } window.__puncture = false; return null; }
  // the scripted puncture on the way to the stadium
  if (MS.lastM !== m) { MS.lastM = m; MS.od = HS.odo; }
  if (m.puncture && !m._punctCopy && HS.step === 0) { if (HS.odo - MS.od > m.puncture) { window.__puncture = true; sndNoise(0.9, 0.4, 2500); HS.shake = 0.6; toast('💥 PHAT! Rear tyre puncture!', 3);
    HS.m = Object.assign({}, m, { _punctCopy: true, steps: [{ kind: 'exit', text: 'Pull over and get out (F)' }, { kind: 'fix', text: 'Hold E at the rear wheel to change the tyre' }, { kind: 'enter', text: 'Get back in (F)' }, ...m.steps] }); HS.step = 0; beginStep(false); return null; } }
  const st = m.steps[HS.step]; if (!st || !st.kind) return null;
  if (st.kind === 'walkto' || st.kind === 'deliver' || st.kind === 'jog') return kind3(st, dt);
  if (!MS.cur || MS.cur.st !== st) kindBegin(st);
  const S = MS.cur; if (!S) return null; S.t += dt;
  const me = [VIEWP.x, VIEWP.z], dist = (p) => Math.hypot(p[0] - me[0], p[1] - me[1]);
  let prompt = null;
  if (st.kind === 'exit') { setTargetIfChanged([car.x, car.z], 'job'); prompt = PL.onFoot ? null : '<kbd>F</kbd> Get out of the auto'; if (PL.onFoot) stepDone(); }
  else if (st.kind === 'enter') { setTargetIfChanged([car.x, car.z], 'job'); prompt = !PL.onFoot ? null : dist([car.x, car.z]) < 3 ? '<kbd>F</kbd> Get in' : 'Walk back to your auto'; if (!PL.onFoot) { if (S.kidsIn) {} stepDone(); } }
  else if (st.kind === 'fix') {
    const rx = car.x - Math.sin(car.heading) * 1.2, rz = car.z - Math.cos(car.heading) * 1.2; setTargetIfChanged([rx, rz], 'job');
    if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out to fix the tyre';
    else if (dist([rx, rz]) < 2.2) { if (keys.KeyE) { S.fix = (S.fix || 0) + dt; if (Math.random() < dt * 6) sndNoise(0.08, 0.06, 2600); prompt = `🔧 Changing the tyre… ${Math.min(100, Math.round(S.fix / 5 * 100))}%`; if (S.fix >= 5) { window.__puncture = false; toast('Tyre changed!', 2); stepDone(); } } else prompt = '<kbd>E</kbd> Hold to change the tyre'; }
    else prompt = 'Go to the rear wheel';
  }
  else if (st.kind === 'chase') {
    const T = S.thief; if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out and chase him!';
    S.headStart -= dt;
    if (!S.path || S.pi >= S.path.length - 1) { const s0 = nearestW(S.x, S.z); let t = -1; for (let k = 0; k < 60; k++) { const c = Math.floor(Math.random() * GW.nodes.length), n = GW.nodes[c], d = Math.hypot(n.x - S.x, n.z - S.z); if (d > 140 && d < 320) { t = c; break; } } const p = astarW(s0, t); S.path = p && p.length > 1 ? p.map((i) => [GW.nodes[i].x, GW.nodes[i].z]) : [[S.x, S.z], [S.x + 50, S.z]]; S.pi = 0; }
    const pd = Math.hypot(PL.x - S.x, PL.z - S.z), v = S.headStart > 0 ? 0 : pd < 7 ? 4.7 : S.v;
    let mv = v * dt; while (mv > 0 && S.pi < S.path.length - 1) { const [tx, tz] = S.path[S.pi + 1], dx = tx - S.x, dz = tz - S.z, L = Math.hypot(dx, dz); if (L <= mv) { S.x = tx; S.z = tz; S.pi++; mv -= L; } else { S.x += dx / L * mv; S.z += dz / L * mv; mv = 0; S.face = Math.atan2(dx, dz); } }
    T.g.position.set(S.x, heightAt(S.x, S.z) + surfaceLift(S.x, S.z), S.z); T.g.rotation.y = S.face || 0; if (T.action) T.action.timeScale = v / 4.2;
    if (PL.onFoot) prompt = pd < 12 ? '👊 Grab him!' : PL.stamina < 15 ? '😮‍💨 Out of breath — keep going!' : 'Chase him! Hold <kbd>Shift</kbd> to sprint';
    setTargetIfChanged([S.x, S.z], 'job');
    if (PL.onFoot && pd < 1.5) { cleanupKind(); flash(); toast('👊 Got him! Purse recovered.', 2.5); HS.cash += 0; stepDone(); return null; }
    if (pd > 80) { S.lostT += dt; prompt = `He is getting away! ${Math.ceil(6 - S.lostT)}s`; if (S.lostT > 6) { cleanupKind(); failMission('The pickpocket got away.'); return null; } } else S.lostT = 0;
  }
  else if (st.kind === 'return') {
    const g = npcOf(st.npc); if (!g) { stepDone(); return null; } const p = [g.position.x, g.position.z]; setTargetIfChanged(p, 'job');
    if (!PL.onFoot && dist(p) > 6) prompt = null; else if (dist(p) < 2.6 && PL.onFoot) { prompt = `<kbd>E</kbd> Give it to ${NAMES[st.npc] || st.npc}`; if (keys.KeyE) { keys.KeyE = false; stepDone(); return null; } } else if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out and walk over';
  }
  else if (st.kind === 'carry') {
    const rear = [car.x - Math.sin(car.heading) * 1.5, car.z - Math.cos(car.heading) * 1.5];
    if (!PL.carry) { setTargetIfChanged(S.pile, 'job'); if (PL.onFoot && dist(S.pile) < 2.2) { prompt = `<kbd>E</kbd> Pick up the ${S.item}`; if (keys.KeyE) { keys.KeyE = false; const c = S.crates[S.crates.length - 1 - S.done]; if (c) { PL.carry = c; PL.ch.g.add(c); c.position.set(0, 1.05, 0.42); c.rotation.set(0, 0, 0); sndTone([[330, 0, 0.06]], 0.06); } } } }
    else { setTargetIfChanged(rear, 'job'); if (dist(rear) < 2.3) { prompt = `<kbd>E</kbd> Load it into the auto`; if (keys.KeyE) { keys.KeyE = false; const c = PL.carry; auto.add(c); c.position.set((S.done % 2) * 0.5 - 0.25, 0.75 + Math.floor(S.done / 2) * 0.34, -0.75); PL.carry = null; S.done++; sndTone([[262, 0, 0.08]], 0.08); if (S.done >= S.n) { const cr = S.crates; S.crates = []; MS.loaded = (MS.loaded || []).concat(cr); stepDone(); return null; } } } else prompt = `Carrying the ${S.item} (${S.done}/${S.n}) — no running!`; }
    st.text = (S.item === 'suitcase' ? 'Fetch the suitcase from the jetty' : 'Carry the fish crates to your auto') + ` (${S.done}/${S.n})`;
  }
  else if (st.kind === 'photo') {
    const next = S.spots.findIndex((p, i) => !S.marks[i].userData.done); if (next < 0) { cleanupKind(); stepDone(); return null; }
    let nearI = -1; S.spots.forEach((p, i) => { if (!S.marks[i].userData.done && dist(p) < 3.5) nearI = i; });
    setTargetIfChanged(S.spots[next], 'job');
    if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out to take photos';
    else if (nearI >= 0) { prompt = '<kbd>E</kbd> Take the photo'; if (keys.KeyE) { keys.KeyE = false; flash(); S.marks[nearI].userData.done = true; removeLabelOf(S.marks[nearI]); S.done++; toast(['Nice! Big smiles!', 'Perfect, with the sea behind!', 'Beautiful — one more!'][S.done % 3], 1.8); } }
    st.text = `Take photos at the best spots (${S.done}/${st.n})`;
  }
  else if (st.kind === 'kids') {
    const left = S.kids.filter((k) => !k.found); if (!left.length) { MS.kidsWith = S.kids; S.kids = []; stepDone(); return null; }
    left.sort((a, b) => dist([a.g.position.x, a.g.position.z]) - dist([b.g.position.x, b.g.position.z])); setTargetIfChanged([left[0].g.position.x, left[0].g.position.z], 'job');
    const near = left.find((k) => dist([k.g.position.x, k.g.position.z]) < 2.6);
    if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out and search the crowd';
    else if (near) { prompt = '<kbd>E</kbd> "Chalo beta, Nana is waiting!"'; if (keys.KeyE) { keys.KeyE = false; near.found = true; sndTone([[660, 0, 0.1], [990, 0.1, 0.12]], 0.1); } }
    S.kids.forEach((k, i) => { if (!k.found) return; const fx = Math.sin(PL.heading), fz = Math.cos(PL.heading), tx = PL.x - fx * (1.2 + i * 0.7) + fz * (i - 1) * 0.6, tz = PL.z - fz * (1.2 + i * 0.7) - fx * (i - 1) * 0.6; k.g.position.x += (tx - k.g.position.x) * Math.min(1, 3 * dt); k.g.position.z += (tz - k.g.position.z) * Math.min(1, 3 * dt); k.g.position.y = heightAt(k.g.position.x, k.g.position.z) + surfaceLift(k.g.position.x, k.g.position.z); k.g.rotation.y = PL.heading; });
    st.text = `Find the lost children in the crowd (${S.kids.filter((k) => k.found).length}/${st.n})`;
  }
  else if (st.kind === 'tail') {
    const T = S.suv; MS.tailSuv = T;
    if (!S.arrived) {
      let [ax, az] = S.pts[S.i], [bx, bz] = S.pts[Math.min(S.i + 1, S.pts.length - 1)];
      const k2 = Math.min(S.i + 4, S.pts.length - 1), a1 = Math.atan2(bx - ax, bz - az), a2 = Math.atan2(S.pts[k2][0] - bx, S.pts[k2][1] - bz); let turn = Math.abs(a2 - a1); if (turn > Math.PI) turn = 2 * Math.PI - turn;
      const want = 9.5 * (1 - Math.min(0.6, turn * 0.5)); S.v += Math.max(-6 * dt, Math.min(2.5 * dt, want - S.v)); let mv = S.v * dt;
      while (mv > 0 && S.i < S.pts.length - 1) { [ax, az] = S.pts[S.i]; [bx, bz] = S.pts[S.i + 1]; const L = Math.hypot(bx - ax, bz - az) || 0.01, lft = (1 - S.u) * L; if (mv < lft) { S.u += mv / L; mv = 0; } else { mv -= lft; S.i++; S.u = 0; } }
      if (S.i >= S.pts.length - 1) { S.arrived = true; toast('🚙 They stopped! Park somewhere and get out quietly.', 3); }
      [ax, az] = S.pts[S.i]; [bx, bz] = S.pts[Math.min(S.i + 1, S.pts.length - 1)]; const L = Math.hypot(bx - ax, bz - az) || 1, fx = (bx - ax) / L, fz = (bz - az) / L, x = ax + (bx - ax) * S.u + fz * 1.4, z = az + (bz - az) * S.u - fx * 1.4;
      const ya = Math.atan2(fx, fz), hf = heightAt(x + fx * 2, z + fz * 2), hb = heightAt(x - fx * 2, z - fz * 2);
      T.position.set(x, (hf + hb) / 2 + 0.25, z); T.rotation.order = 'YXZ'; let da = ya - T.rotation.y; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; T.rotation.y += da * Math.min(1, 6 * dt); T.rotation.x = -Math.atan2(hf - hb, 4);
      for (const w of T.userData.wheels) w.rotation.x += S.v * dt / T.userData.r;
    }
    setTargetIfChanged([T.position.x, T.position.z], 'job');
    const d = Math.hypot(car.x - T.position.x, car.z - T.position.z);
    if (!S.arrived) {
      if (d < 16) { S.spotT += dt; prompt = `⚠️ Too close! Drop back… ${Math.ceil(3 - S.spotT)}`; if (S.spotT > 3) { failMission('They spotted you following them!'); return null; } } else S.spotT = Math.max(0, S.spotT - dt);
      if (d > 120) { S.lostT += dt; prompt = `⚠️ You are losing them! ${Math.ceil(8 - S.lostT)}`; if (S.lostT > 8) { failMission('You lost the white SUV.'); return null; } } else S.lostT = 0;
      if (!prompt) prompt = d < 40 ? '👀 Good distance — stay back' : 'Keep them in sight';
    } else { stepDone(); return null; }
  }
  else if (st.kind === 'plate') {
    setTargetIfChanged(S.spot, 'job');
    if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out quietly';
    else if (dist(S.spot) < 2.5) { prompt = '<kbd>E</kbd> Photograph the number plate'; if (keys.KeyE) { keys.KeyE = false; flash(); stepDone(); return null; } }
    else prompt = PL.speed > 2 ? '🤫 Walk, don\'t run — they will hear you' : 'Sneak to the back of the SUV';
    if (PL.onFoot && PL.speed > 2.5 && dist(S.spot) < 15) { failMission('They heard you running and drove off!'); return null; }
  }
  return prompt;
}

// ===== input + per-frame glue =====
function onKey2(e) {
  if (e.code === 'KeyF' && !HS.dlg && !HS.journal) { if (PL.onFoot) getIn(); else getOut(); }
  if (e.code === 'KeyE' && !HS.dlg) {
    if (!PL.onFoot && nearPump() && Math.abs(car.speed) < 1) refuel();
    if (PL.onFoot) for (const c of CHAI) if (Math.hypot(c[0] - PL.x, c[1] - PL.z) < 3) { if (HS.cash >= 10) { HS.cash -= 10; PL.chai = 120; PL.stamina = 100; saveGame(); sndCash(); toast(`☕ Cutting chai at ${c[2]}! Stamina boosted for 2 minutes (−₹10)`, 3); } else toast('Not even ₹10 for chai?', 2); }
  }
  if (e.code === 'KeyP' && FU.fuel < 25 && !PL.onFoot) { if (HS.cash >= 250) { HS.cash -= 250; FU.fuel = Math.max(FU.fuel, 25); saveGame(); toast('📞 The fuel boy arrived on his scooter with 2 litres (−₹250)', 3.5); } else toast('Not enough cash to call the fuel boy', 2); }
}
let promptOverride = null;
function tick090(dt) {
  tickMixers(dt); stepFoot(dt); tickClock(dt); tickFuel(dt);
  const kp = stepKinds(dt);
  // kids ride home in the auto
  if (MS.kidsWith && !PL.onFoot) { for (const k of MS.kidsWith) { scene.remove(k.g); removeLabelOf(k.g); } MS.kidsWith = null; }
  if (HS.state !== 'mission') { if (MS.loaded) { for (const c of MS.loaded) c.parent && c.parent.remove(c); MS.loaded = null; } if (MS.kidsWith) { for (const k of MS.kidsWith) { scene.remove(k.g); removeLabelOf(k.g); } MS.kidsWith = null; } }
  // prompts that the core HUD does not know about
  let p = kp;
  if (!p && PL.onFoot) { if (Math.hypot(PL.x - car.x, PL.z - car.z) < 3) p = '<kbd>F</kbd> Get in your auto'; for (const c of CHAI) if (Math.hypot(c[0] - PL.x, c[1] - PL.z) < 3) p = `<kbd>E</kbd> Cutting chai at ${c[2]} (₹10)`; }
  if (!p && !PL.onFoot) { const pu = nearPump(); if (pu) p = Math.abs(car.speed) < 1 ? `<kbd>E</kbd> Fill the tank at ${pu[2]} (${rupees(Math.ceil((100 - FU.fuel) * 3))})` : 'Stop at the pump to refuel'; else if (FU.fuel <= 0) p = '⛽ Out of fuel — <kbd>P</kbd> call the fuel boy (₹250)'; }
  if (p && !HS.dlg) { const pr = $('prompt'); pr.style.display = 'block'; pr.innerHTML = p; } else if (PL.onFoot && !HS.dlg && !kp) { /* let core hide/show */ }
  // HUD: fuel, stamina, health, clock
  const fv = $('barFv'); if (fv) { fv.style.width = FU.fuel + '%'; fv.style.background = FU.fuel > 30 ? '#ffb74d' : '#ff5a5a'; }
  $('barS').style.display = PL.onFoot ? 'block' : 'none'; $('barSv').style.width = PL.stamina + '%'; $('barSv').style.background = PL.chai > 0 ? '#ffd166' : '#80deea';
  $('barH').style.display = PL.onFoot && PL.health < 99 ? 'block' : 'none'; $('barHv').style.width = Math.max(0, PL.health) + '%';
  if (PL.onFoot) $('speed').innerHTML = `${(Math.abs(PL.speed) * 3.6).toFixed(0)}<small> km/h 🚶</small>`;
}
function initHud090() {
  $('bars').insertAdjacentHTML('beforeend', '<div class="bar" id="barF">Fuel<i><b id="barFv"></b></i></div><div class="bar" id="barS" style="display:none">Stamina (Shift to run)<i><b id="barSv"></b></i></div><div class="bar" id="barH" style="display:none">Health<i><b id="barHv" style="background:#ff6b6b"></b></i></div>');
  $('hud').insertAdjacentHTML('beforeend', '<div id="clock" style="position:absolute;top:96px;left:18px;font-size:15px;font-weight:700"></div>');
  $('help').innerHTML = 'W A S D: drive / walk · <b>F</b>: get out / in · Shift: run · Space: brake · <b>E</b>: talk / act / refuel · <b>J</b>: jobs · H: horn · T: back on road · C: camera · N night · R rain · M mute · Backspace: quit job';
  buildWalkGraph(); buildPlaces(); initPlayer(); { const hs = hillSpot('Haddo'); let ang = 0; for (let k = 0; k < 16; k++) { const a2 = k / 16 * 6.283, cx = hs[0] - Math.sin(a2) * 3.6, cz = hs[1] - Math.cos(a2) * 3.6; if (!hitsBuilding(cx, cz, 2.6) && Math.abs(heightAt(cx, cz) - heightAt(hs[0], hs[1])) < 1.5) { ang = a2; break; } } makeCottage(hs[0] - Math.sin(ang) * 3.6, hs[1] - Math.cos(ang) * 3.6, ang); placeNpc(MS.npcs.amma, hs, ang); }
  addEventListener('keydown', onKey2); Object.assign(window.__pb, { PL, MS, FU, CLK });
}
function pumpPins(pin) { for (const p of FU.pumpSpots) pin(p[0], p[1], '#ffb74d', '⛽'); }

// ---------- v1.0.0: the Port Blair look ----------
// the real islands all around (Mount Harriet, North Bay, Ross, Chatham, Viper), the two real lighthouses flashing their
// real patterns, painted tin roofs, weathered facades with grilles and sunshades, and multilingual shop boards

// tin roofs: most low buildings and over half the tall ones (same decision everywhere)
function hasTin(bi, h) { const r = ((bi * 2654435761) >>> 0) % 1000 / 1000; return h <= 8.8 ? r < 0.85 : r < 0.6; }

// ===== the islands around the town, from elevation data =====
let backdropMat = null; const LIGHTS = [];
function buildBackdrop() {
  const el = document.getElementById('backdrop'); if (!el) return; const B = JSON.parse(el.textContent);
  const nx = B.nx + 1, ny = B.ny + 1, H = (i, j) => B.h2[j * nx + i] / 2;
  const inGame = (x, y, m) => x > HM.x0 + m && x < HM.x1 - m && y > HM.y0 + m && y < HM.y1 - m;
  const cx = (HM.x0 + HM.x1) / 2, cy = (HM.y0 + HM.y1) / 2, haze = new THREE.Color(0xa9bfcc);
  const cBeach = new THREE.Color(0xd2c296), cGrass = new THREE.Color(0x6a8a45), cForest = new THREE.Color(0x3f6533), cForest2 = new THREE.Color(0x4d7438), cSea = new THREE.Color(0x5d5a48), t = new THREE.Color();
  const pos = [], col = [], idx = [], hz = [], vid = new Int32Array(nx * ny).fill(-1);
  const keep = (i, j) => { const x = B.x0 + i * B.step, y = B.y0 + j * B.step; return !inGame(x, y, 60); };
  const vert = (i, j) => {
    const k = j * nx + i; if (vid[k] >= 0) return vid[k];
    const x = B.x0 + i * B.step, y = B.y0 + j * B.step; let h = H(i, j); if (inGame(x, y, -20)) h -= 4; // tuck under the town's own terrain
    pos.push(x, Math.max(h, -20), -y);
    const n = (Math.sin(x * 0.011) + Math.sin(y * 0.013 + Math.sin(x * 0.004) * 2)) * 0.25 + 0.5;
    if (h < 0.3) t.copy(cSea); else if (h < 3) t.copy(cBeach); else if (h < 12) t.copy(cGrass).lerp(cForest2, n); else t.copy(cForest2).lerp(cForest, n);
    const d = Math.hypot(x - cx, y - cy); hz.push(Math.max(0, Math.min(0.8, 0.2 + (d - 2500) / 7000)));
    col.push(t.r, t.g, t.b); vid[k] = pos.length / 3 - 1; return vid[k];
  };
  const BS = __mob ? 2 : 1; /* phones: distant islands at half detail */ for (let j = 0; j + BS < ny; j += BS) for (let i = 0; i + BS < nx; i += BS) {
    if (!keep(i, j) && !keep(i + BS, j) && !keep(i, j + BS) && !keep(i + BS, j + BS)) continue;
    if (H(i, j) < -15 && H(i + BS, j) < -15 && H(i, j + BS) < -15 && H(i + BS, j + BS) < -15) continue; // open sea
    const a = vert(i, j), b = vert(i + BS, j), c = vert(i, j + BS), d = vert(i + BS, j + BS); idx.push(a, d, b, a, c, d);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  if (g.attributes.normal.getY(0) < 0) { for (let k = 0; k < idx.length; k += 3) { const q = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = q; } g.setIndex(idx); g.computeVertexNormals(); }
  { const nrm = g.attributes.normal, ca = g.attributes.color, sd = new THREE.Vector3(0.45, 0.75, 0.35).normalize(), q = new THREE.Color();
    for (let k = 0; k < ca.count; k++) { const sh = 0.62 + 0.5 * Math.max(0, nrm.getX(k) * sd.x + nrm.getY(k) * sd.y + nrm.getZ(k) * sd.z); q.setRGB(ca.getX(k) * sh, ca.getY(k) * sh, ca.getZ(k) * sh).lerp(haze, hz[k]); ca.setXYZ(k, q.r, q.g, q.b); } }
  backdropMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false }); backdropMat.name = 'Backdrop';
  const m = new THREE.Mesh(g, backdropMat); m.receiveShadow = false; scene.add(m);
  // lighthouses: white towers with a red lantern cap; at night they flash their real sequences
  const heightAtB = (x, y) => { const i = Math.max(0, Math.min(nx - 2, Math.floor((x - B.x0) / B.step))), j = Math.max(0, Math.min(ny - 2, Math.floor((y - B.y0) / B.step))); return Math.max(H(i, j), H(i + 1, j), H(i, j + 1), H(i + 1, j + 1)); };
  for (const [name, x, y, flashes, period] of B.lights) {
    const gh = heightAtB(x, y), grp = new THREE.Group(); grp.position.set(x, gh, -y); scene.add(grp);
    const white = new THREE.MeshLambertMaterial({ color: 0xf4f4f0, fog: false }), red = new THREE.MeshLambertMaterial({ color: 0xc0281e, fog: false }), dark = new THREE.MeshLambertMaterial({ color: 0x222222, fog: false });
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.6, 20, 14), white); tower.position.y = 10; grp.add(tower);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.3, 2.2, 14), red); band.position.y = 13; grp.add(band);
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.3, 14), dark); gallery.position.y = 20.2; grp.add(gallery);
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.8, 12), new THREE.MeshBasicMaterial({ color: 0xfff3c0, fog: false })); lantern.position.y = 21.3; grp.add(lantern);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(1.1, 1.3, 12), red); cap.position.y = 22.8; grp.add(cap);
    const glowTex = canvasTex(64, 64, (c) => { const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(0.25, 'rgba(255,240,190,0.7)'); gr.addColorStop(1, 'rgba(255,240,190,0)'); c.fillStyle = gr; c.fillRect(0, 0, 64, 64); });
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffffff, transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, sizeAttenuation: false })); glow.scale.set(0.05, 0.05, 1); glow.position.y = 21.3; glow.visible = false; grp.add(glow);
    LIGHTS.push({ name, glow, lantern, flashes, period });
  }
}
// North Point: Fl(2) W 12s = 0.3 on, 2.7 off, 0.3 on, 8.7 off. Ross Island: one flash every 5 s.
function tickLights() {
  const t = performance.now() / 1000;
  for (const L of LIGHTS) {
    const p = t % L.period; const on = L.flashes === 2 ? (p < 0.3 || (p > 3.0 && p < 3.3)) : p < 0.4;
    L.glow.visible = night && on; L.lantern.material.color.setHex(night ? (on ? 0xffffff : 0x55503a) : 0xfff3c0);
  }
  if (backdropMat) { const k = night ? 0.14 : raining ? 0.62 : 1; backdropMat.color.setScalar(k); }
}

// ===== weathered Port Blair facades: plaster, grilles, sunshades, shutters (procedural, 512 x 1024) =====
function facadeV3(variant, lit) {
  const W = 512, Hh = 1024, c = cnv(W, Hh), g = c.getContext('2d'), R = (a, b) => a + Math.random() * (b - a);
  if (lit) { g.fillStyle = '#000'; g.fillRect(0, 0, W, Hh); }
  else {
    g.fillStyle = '#f3f0e8'; g.fillRect(0, 0, W, Hh);
    for (let i = 0; i < 3000; i++) { const v = R(200, 250); g.fillStyle = `rgba(${v},${v - 4},${v - 12},${R(0.05, 0.15)})`; g.fillRect(R(0, W), R(0, Hh), R(1, 4), R(1, 4)); }
    for (let i = 0; i < 40; i++) { const x = R(0, W), y = R(0, 470), w = R(4, 22), h = R(60, 300), gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, 'rgba(60,58,48,0.28)'); gr.addColorStop(1, 'rgba(60,58,48,0)'); g.fillStyle = gr; g.fillRect(x, y, w, h); }
    for (let i = 0; i < 6; i++) { const gr = g.createRadialGradient(R(0, W), R(380, 512), 5, R(0, W), R(400, 512), R(40, 110)); gr.addColorStop(0, 'rgba(70,80,50,0.22)'); gr.addColorStop(1, 'rgba(70,80,50,0)'); g.fillStyle = gr; g.fillRect(0, 300, W, 220); }
  }
  // ---- upper floor (top half, 4.2 m x 3.2 m) ----
  const win = (x, y, w, h) => {
    if (lit) { g.fillStyle = Math.random() < 0.55 ? `rgb(255,${R(190, 220) | 0},${R(120, 160) | 0})` : '#000'; g.fillRect(x, y, w, h); return; }
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(x - 6, y - 6, w + 12, h + 12);
    const gr = g.createLinearGradient(x, y, x + w, y + h); gr.addColorStop(0, '#26323a'); gr.addColorStop(0.55, '#4b5d68'); gr.addColorStop(1, '#1d262c'); g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = '#7d6a52'; g.fillRect(x, y, w, 6); g.fillRect(x, y + h - 6, w, 6); g.fillRect(x, y, 6, h); g.fillRect(x + w - 6, y, 6, h); g.fillRect(x + w / 2 - 3, y, 6, h);
    g.fillStyle = '#2f4a3a'; for (let k = x + 12; k < x + w - 6; k += 16) g.fillRect(k, y, 3, h); for (let k = y + 30; k < y + h; k += 45) g.fillRect(x, k, w, 3);
    g.fillStyle = '#b9b4a6'; g.fillRect(x - 18, y - 34, w + 36, 16); const sh = g.createLinearGradient(0, y - 18, 0, y + 40); sh.addColorStop(0, 'rgba(0,0,0,0.35)'); sh.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = sh; g.fillRect(x - 18, y - 18, w + 36, 58);
    g.fillStyle = '#c9c3b4'; g.fillRect(x - 8, y + h, w + 16, 10);
  };
  if (variant === 1) { // balcony with railing and a door
    if (!lit) { g.fillStyle = '#5b6b3a'; g.fillRect(170, 150, 170, 330); g.fillStyle = '#4a5830'; g.fillRect(180, 160, 70, 310); g.fillRect(262, 160, 70, 310); } else { g.fillStyle = Math.random() < 0.6 ? '#ffd090' : '#000'; g.fillRect(170, 150, 170, 330); }
    if (!lit) { g.fillStyle = '#bdb6a6'; g.fillRect(60, 470, 392, 22); g.fillStyle = '#2b2b2b'; g.fillRect(60, 380, 392, 6); for (let x = 64; x < 452; x += 14) g.fillRect(x, 380, 3, 90); const cl = ['#c0392b', '#2c5aa0', '#f1c40f', '#ecf0f1', '#8e44ad']; for (let k = 0; k < 5; k++) { g.fillStyle = cl[k]; g.fillRect(80 + k * 70, 388, 40, R(40, 70)); } }
    win(30, 200, 110, 150); win(372, 200, 110, 150);
  } else if (variant === 2) { // tall windows with blue louvred shutters, colonial
    for (const x of [70, 300]) { if (lit) { win(x + 30, 110, 82, 300); continue; } win(x + 30, 110, 82, 300); g.fillStyle = '#2f6f9f'; g.fillRect(x - 10, 105, 38, 310); g.fillRect(x + 114, 105, 38, 310); g.fillStyle = '#1f4f73'; for (let y = 112; y < 410; y += 12) { g.fillRect(x - 8, y, 34, 4); g.fillRect(x + 116, y, 34, 4); } }
    if (!lit) { g.fillStyle = '#d8d1bf'; g.fillRect(0, 20, W, 18); g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(0, 38, W, 8); }
  } else if (variant === 3) { // modern: sliding windows, AC unit, pipes
    win(50, 170, 170, 170); win(292, 170, 170, 170);
    if (!lit) { g.fillStyle = '#e6e7e8'; g.fillRect(360, 380, 110, 70); g.fillStyle = '#9aa0a6'; for (let y = 388; y < 445; y += 8) g.fillRect(372, y, 70, 3); g.beginPath(); g.arc(420, 415, 24, 0, 7); g.strokeStyle = '#8a9096'; g.lineWidth = 3; g.stroke(); g.fillStyle = '#6f6a5f'; g.fillRect(250, 0, 10, 512); }
  } else { win(50, 170, 160, 190); win(302, 170, 160, 190); }
  // ---- shop floor (bottom half, 4.2 m x 4.2 m) ----
  const Y = 512;
  if (!lit) {
    g.fillStyle = '#e7e2d6'; g.fillRect(0, Y, 34, 512); g.fillRect(W - 34, Y, 34, 512); g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(34, Y, 6, 512); g.fillRect(W - 40, Y, 6, 512);
    g.fillStyle = '#6d6a62'; g.fillRect(40, Y + 120, W - 80, 30); g.fillStyle = '#585550'; for (let y = Y + 122; y < Y + 150; y += 5) g.fillRect(40, y, W - 80, 2); // rolled shutter box
    g.fillStyle = '#8a8478'; g.fillRect(0, Y + 470, W, 42); g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, Y + 470, W, 6); // step
  }
  const ox = 40, oy = Y + 150, ow = W - 80, oh = 320;
  if (variant === 1) { // closed blue shutter
    if (!lit) { g.fillStyle = '#2f5f9f'; g.fillRect(ox, oy, ow, oh); for (let y = oy; y < oy + oh; y += 10) { g.fillStyle = '#244d82'; g.fillRect(ox, y, ow, 3); g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(ox, y + 4, ow, 2); } g.fillStyle = '#c9a227'; g.fillRect(W / 2 - 10, oy + oh - 40, 20, 24); }
    else { g.fillStyle = '#000'; g.fillRect(ox, oy, ow, oh); }
  } else if (lit) { g.fillStyle = '#ffd48a'; g.fillRect(ox, oy, ow, oh); }
  else {
    g.fillStyle = '#2a221b'; g.fillRect(ox, oy, ow, oh);
    if (variant === 2) { g.fillStyle = '#d8e6ea'; g.fillRect(ox, oy, ow, oh); g.fillStyle = 'rgba(80,110,120,0.35)'; g.fillRect(ox, oy, ow, oh); for (let k = 0; k < 3; k++) { g.fillStyle = '#9fb4bd'; g.fillRect(ox + 20 + k * 145, oy + 170, 120, 130); g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(ox + 24 + k * 145, oy + 174, 112, 40); } g.fillStyle = '#b5bcc2'; g.fillRect(ox, oy, 6, oh); g.fillRect(ox + ow - 6, oy, 6, oh); g.fillRect(W / 2 - 3, oy, 6, oh); }
    else { for (let y = oy + 30; y < oy + oh - 20; y += 48) { g.fillStyle = '#4a3a2c'; g.fillRect(ox + 10, y + 36, ow - 20, 6); for (let k = 0; k < 22; k++) { g.fillStyle = `hsl(${R(0, 360) | 0},${R(40, 80) | 0}%,${R(35, 65) | 0}%)`; g.fillRect(ox + 14 + k * 19, y + R(4, 14), 15, R(18, 32)); } }
      if (variant === 3) { for (let k = 0; k < 6; k++) { g.fillStyle = ['#c0392b', '#2980b9', '#27ae60', '#e67e22', '#7f8c8d', '#f1c40f'][k]; g.beginPath(); g.ellipse(ox + 40 + k * 72, oy + oh - 40, 28, 34, 0, 0, 7); g.fill(); } }
      g.fillStyle = '#5a4634'; g.fillRect(ox + 30, oy + oh - 80, ow - 60, 80); }
  }
  const tex = tx(c); tex.flipY = false; return tex;
}
function upgradeFacades() {
  const V = [0, 1, 2, 3].map((v) => ({ map: facadeV3(v, false), lit: facadeV3(v, true) }));
  wallMats.forEach((m, i) => { const v = V[i % 4]; m.map = v.map; m.emissiveMap = v.lit; m.bumpMap = v.map; m.bumpScale = 1.6; m.needsUpdate = true; });
}

// ===== shop boards in English with Hindi, Bengali or Tamil, like Aberdeen Bazaar =====
const SIGN_A = ['Sri Murugan', 'Lakshmi', 'Andaman', 'Island', 'Netaji', 'Sagar', 'Bengal', 'Kerala', 'Ganesh', 'Bharat', 'New', 'Royal', 'Coral', 'Blue Sea', 'Ocean', 'Paradise', 'Sri Venkateswara', 'Hind', 'Annapurna', 'Durga', 'Shanti', 'Jai Hind', 'Haddo', 'Phoenix', 'Marina', 'Delanipur', 'Sea View', 'Green Island'];
const SIGN_B = [['Stores', 'स्टोर्स'], ['General Store', 'जनरल स्टोर'], ['Mobiles', 'मोबाइल्स'], ['Medicals', 'मेडिकल्स'], ['Hotel', 'होटल'], ['Sweets', 'मिठाई'], ['Tailors', 'टेलर्स'], ['Hardware', 'हार्डवेयर'], ['Electricals', 'इलेक्ट्रिकल्स'], ['Fancy Store', 'फैंसी स्टोर'], ['Bakery', 'बेकरी'], ['Fish Mart', 'मछली बाज़ार'], ['Book Depot', 'बुक डिपो'], ['Opticals', 'ऑप्टिकल्स'], ['Jewellers', 'ज्वैलर्स'], ['Travels', 'ट्रेवल्स'], ['Lodge', 'लॉज'], ['Xerox & Net', 'ज़ेरॉक्स'], ['Footwear', 'फुटवियर'], ['Textiles', 'टेक्सटाइल्स'], ['Tea Stall', 'चाय'], ['Kirana', 'किराना']];
const SIGN_OTHER = [['স্টোর্স', 'Bengali'], ['মিষ্টি', 'Bengali'], ['ஸ்டோர்ஸ்', 'Tamil'], ['உணவகம்', 'Tamil'], ['ಸ್ಟೋರ್ಸ್', 'Kannada'], ['സ്റ്റോഴ്സ്', 'Malayalam']];
let signMat = null;
function signAtlas() {
  const S = 2048, c = cnv(S, S), g = c.getContext('2d'), cw = 256, ch = 64, R = (a, b) => a + Math.random() * (b - a);
  const bgs = [['#b3121f', '#fff'], ['#14365f', '#ffd166'], ['#1d7f43', '#fff'], ['#f2c230', '#1a1a1a'], ['#f7f5ef', '#b3121f'], ['#e86b1c', '#fff'], ['#5b2a86', '#fff'], ['#111', '#ffd166'], ['#0e7c86', '#fff'], ['#f7f5ef', '#14365f']];
  for (let r = 0; r < 32; r++) for (let k = 0; k < 8; k++) {
    const x = k * cw, y = r * ch, [bg, fg] = bgs[Math.floor(Math.random() * bgs.length)], a = SIGN_A[Math.floor(Math.random() * SIGN_A.length)], [b, hi] = SIGN_B[Math.floor(Math.random() * SIGN_B.length)];
    g.fillStyle = bg; g.fillRect(x + 1, y + 1, cw - 2, ch - 2); g.strokeStyle = fg; g.globalAlpha = 0.5; g.lineWidth = 2; g.strokeRect(x + 5, y + 5, cw - 10, ch - 10); g.globalAlpha = 1;
    const en = (a + ' ' + b).toUpperCase(); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold 26px "Arial Narrow", Arial, sans-serif'; const w1 = g.measureText(en).width; g.save(); g.translate(x + cw / 2, y + 24); g.scale(Math.min(1, (cw - 20) / w1), 1); g.fillText(en, 0, 0); g.restore();
    const second = Math.random() < 0.72 ? hi : SIGN_OTHER[Math.floor(Math.random() * SIGN_OTHER.length)][0];
    g.font = '17px "Kohinoor Devanagari", "Devanagari Sangam MN", "Bangla Sangam MN", "Tamil Sangam MN", sans-serif'; g.fillText(second + (Math.random() < 0.4 ? '  ☎ 03192-' + (20000 + (Math.random() * 79999 | 0)) : ''), x + cw / 2, y + 49);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function shopSigns() {
  const atlas = signAtlas(); signMat = new THREE.MeshStandardMaterial({ map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6, side: THREE.DoubleSide }); signMat.name = 'Signs';
  const SHOP = ['primary', 'secondary', 'tertiary', 'unclassified', 'trunk'], centre = lm('Aberdeen Bazaar') || [0, 0], bk = new Map(); let n = 0;
  D.buildings.forEach(([flat, base], bi) => {
    const p = []; for (let k = 0; k < flat.length; k += 2) p.push([flat[k], -flat[k + 1]]); const m = p.length; if (m < 3) return;
    let a2 = 0; for (let k = 0; k < m; k++) { const q = p[k], r = p[(k + 1) % m]; a2 += q[0] * r[1] - r[0] * q[1]; } const sg = a2 > 0 ? 1 : -1;
    for (let k = 0; k < m; k++) {
      const q = p[k], r = p[(k + 1) % m], L = Math.hypot(r[0] - q[0], r[1] - q[1]); if (L < 2.6) continue;
      const ux = (r[0] - q[0]) / L, uz = (r[1] - q[1]) / L, ox = uz * sg, oz = -ux * sg, mx = (q[0] + r[0]) / 2 + ox * 0.5, mz = (q[1] + r[1]) / 2 + oz * 0.5, nr = nearestRoad(mx, mz);
      if (!(nr.road && nr.d < nr.road.w / 2 + 7 && (SHOP.includes(nr.road.k) || (nr.road.k === 'residential' && Math.hypot(mx - centre[0], mz - centre[1]) < 900)))) continue;
      const cnt = Math.max(1, Math.floor(L / 4.4)), seg = L / cnt;
      for (let s = 0; s < cnt; s++) {
        const w = Math.min(seg - 0.5, 3.6), c0 = s * seg + (seg - w) / 2, y0 = base + 3.62, y1 = base + 4.18, d = 0.12;
        const P = (al, y) => [q[0] + ux * al + ox * d, y, q[1] + uz * al + oz * d];
        const cell = Math.floor(Math.random() * 256), u0 = (cell % 8) / 8, v0 = Math.floor(cell / 8) / 32, u1 = u0 + 1 / 8 - 0.002, v1 = v0 + 1 / 32 - 0.002;
        const tk = Math.floor(mx / WTILE) + ':' + Math.floor(mz / WTILE); if (!bk.has(tk)) bk.set(tk, { p: [], uv: [] }); const Bk = bk.get(tk);
        // the board faces out of the wall: flip u when the edge runs the other way so text reads left to right
        const A = P(c0, y0), Bp = P(c0 + w, y0), C = P(c0 + w, y1), Dp = P(c0, y1);
        const ua = sg > 0 ? u1 : u0, ub = sg > 0 ? u0 : u1; // viewer's left is the r end when the outline runs counter-clockwise
        Bk.p.push(...A, ...Bp, ...C, ...A, ...C, ...Dp); Bk.uv.push(ua, 1 - v1, ub, 1 - v1, ub, 1 - v0, ua, 1 - v1, ub, 1 - v0, ua, 1 - v0); n++;
      }
    }
  });
  for (const B of bk.values()) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(B.uv, 2)); g.computeVertexNormals(); addChunk(scene, g, signMat); }
  console.log('shop boards:', n);
}
let lookNight = null;
function tickLook() { tickLights(); if (signMat && lookNight !== night) { lookNight = night; signMat.emissiveIntensity = night ? 0.55 : 0; } }
function portBlairLook() { upgradeFacades(); photoFacadesHi(); shopSigns(); buildBackdrop(); }

// ---------- v1.1.0: photo-real Port Blair facades (generated with Higgsfield) ----------
// 4 upper-floor photos (grilled windows, balcony with washing, blue colonial shutters, modern with AC unit) paired with
// 4 shopfronts (general store, closed blue shutter, pharmacy, hardware). Night lights are worked out from the photos.
async function photoFacades() {
  const el = document.getElementById('facades'); if (!el) return; const src = JSON.parse(el.textContent);
  const load = (b64) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = 'data:image/jpeg;base64,' + b64; });
  const V = [];
  for (let v = 0; v < 4; v++) {
    let up, sh; try { up = await load(src['up' + v]); sh = await load(src['shop' + v]); } catch (e) { console.warn('facade photo failed', v, e); return; }
    const c = cnv(512, 1024), g = c.getContext('2d'); g.drawImage(up, 0, 0, 512, 512); g.drawImage(sh, 0, 512, 512, 512);
    const L = cnv(512, 1024), lg = L.getContext('2d'), d = g.getImageData(0, 0, 512, 1024).data, out = lg.createImageData(512, 1024), o = out.data;
    const litUp = v !== 3 || Math.random() < 0.5, shut = v === 1;
    for (let i = 0; i < d.length; i += 4) {
      const p = i >> 2, y = (p / 512) | 0, x = p % 512, lum = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255;
      if (y < 512) { const k = litUp ? Math.max(0, Math.min(1, (0.34 - lum) * 4)) : 0; o[i] = 255 * k; o[i + 1] = 205 * k; o[i + 2] = 135 * k; } // dark glass glows warm
      else { const inside = !shut && y > 512 + 75 && y < 1024 - 40 && x > 36 && x < 476, k = inside ? 0.8 : 0; o[i] = Math.min(255, d[i] * k + 40 * k); o[i + 1] = Math.min(255, d[i + 1] * k + 30 * k); o[i + 2] = d[i + 2] * k; } // shop lights
      o[i + 3] = 255;
    }
    lg.putImageData(out, 0, 0);
    const map = tx(c), lit = tx(L); map.flipY = false; lit.flipY = false; V.push({ map, lit });
  }
  wallMats.forEach((m, i) => { const v = V[i % 4]; m.map = v.map; m.emissiveMap = v.lit; m.bumpMap = v.map; m.bumpScale = 1.2; m.needsUpdate = true; });
  console.log('photo facades applied to', wallMats.length, 'wall materials');
}

// ---------- v1.2.0: realism pass ----------
// photographed tropical sky with image-based lighting, photo-scanned grass / asphalt / paving / tin (Poly Haven, CC0),
// coconut palms + rain trees + padauk as photo tree cards with real cut-out shadows, real car models (Higgsfield + Blender),
// ambient sound (sea, birds, crickets, distant horns, rain) and a title screen
const RZ = { sky: {}, trees: {}, carModels: {}, title: true, titleT: 0 };
const b64blob = (b64, type) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return URL.createObjectURL(new Blob([u], { type })); };
const loadTex = (url, srgb = true) => new Promise((res) => new THREE.TextureLoader().load(url, (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; res(t); }, undefined, () => res(null)));

// ===== sky: photo background + HDR lighting (day and sunset) =====
async function realSky() {
  const el = document.getElementById('realism'); if (!el) return; const A = JSON.parse(el.textContent); RZ.A = A;
  const pm = new THREE.PMREMGenerator(renderer);
  for (const k of ['day', 'sunset']) {
    try {
      const hdr = await new RGBELoader().loadAsync(b64blob(A['sky_' + k + '_hdr'], 'application/octet-stream')); hdr.mapping = THREE.EquirectangularReflectionMapping;
      const env = pm.fromEquirectangular(hdr).texture; hdr.dispose();
      const bg = await loadTex(b64blob(A['sky_' + k + '_jpg'], 'image/jpeg')); bg.mapping = THREE.EquirectangularReflectionMapping; bg.wrapT = THREE.ClampToEdgeWrapping;
      // horizon colour of the photo, for matching fog
      const im = bg.image, c = cnv(64, 32), g = c.getContext('2d'); g.drawImage(im, 0, 0, 64, 32); const d = g.getImageData(0, 15, 64, 2).data; let r = 0, gg = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } const n = d.length / 4;
      RZ.sky[k] = { env, bg, horizon: new THREE.Color(r / n / 255, gg / n / 255, b / n / 255) };
    } catch (e) { console.warn('sky', k, e); }
  }
  pm.dispose();
}
function tickSky() {
  if (!RZ.sky.day) return;
  const t = CLK.t, eve = (t > 16.6 && t < 18.6) || (t > 5.9 && t < 7.2), S = eve && RZ.sky.sunset ? RZ.sky.sunset : RZ.sky.day;
  if (night) { if (scene.environment === S.env) scene.environment = RZ.oldEnv || null; return; }
  sky.visible = false; if (scene.background !== S.bg) { scene.background = S.bg; }
  if (!RZ.oldEnv && scene.environment && scene.environment !== RZ.sky.day.env && scene.environment !== (RZ.sky.sunset && RZ.sky.sunset.env)) RZ.oldEnv = scene.environment;
  scene.environment = S.env; scene.backgroundIntensity = raining ? 0.5 : 1.3; scene.backgroundBlurriness = raining ? 0.25 : 0;
  scene.fog.color.copy(S.horizon).multiplyScalar(raining ? 0.75 : 1.0);
}

// ===== photo-scanned ground, road, footpath and tin textures =====
async function realGround() {
  const A = RZ.A; if (!A) return; const T = {};
  for (const k of ['grass', 'asphalt', 'paving', 'tin', 'sand']) T[k] = await loadTex(b64blob(A['tex_' + k], 'image/jpeg'));
  scene.traverse((o) => {
    if (!o.isMesh || !o.material) return; const m = o.material;
    if (m.name === 'TerrainMat' && !m.userData.rz && T.grass) { m.userData.rz = true; m.map = T.grass; terrainShader(m, T.sand); }
    else if (m === roadMat && T.asphalt && !m.userData.rz) { m.userData.rz = true; m.map = T.asphalt; m.color.set(0x8a8a8c); worldMap(m, 0.22); m.needsUpdate = true; }
    else if (m.name === 'Sidewalk' && T.paving && !m.userData.rz) { m.userData.rz = true; m.map = T.paving; m.color.set(0xd8d4cc); worldMap(m, 0.42); m.needsUpdate = true; }
    else if (m.vertexColors && m.metalness > 0.3 && m.map && m.name === '' && T.tin && !m.userData.rz && o.geometry.attributes.color && o.geometry.attributes.color.count > 300) { m.userData.rz = true; m.map = T.tin; worldMap(m, 0.5); m.needsUpdate = true; }
  });
}
// grass at two scales (kills tiling), sand blended in where the terrain colour says beach
function terrainShader(mat, sand) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.sandMap = { value: sand };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;').replace('#include <fog_vertex>', '#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform sampler2D sandMap;')
      .replace('#include <map_fragment>', `vec3 g1 = texture2D(map, vWPos.xz * 0.33).rgb, g2 = texture2D(map, vWPos.xz * 0.041).rgb;
        vec3 grassC = mix(g1, g2, 0.45) * 1.35;
        vec3 sandC = texture2D(sandMap, vWPos.xz * 0.25).rgb;
        float beach = smoothstep(0.06, 0.12, vColor.r - vColor.g + 0.05);
        diffuseColor.rgb = mix(grassC * vColor * 1.9, sandC * 1.05, beach);`)
      .replace('#include <color_fragment>', '');
  };
  mat.customProgramCacheKey = () => 'rzTerrain'; mat.needsUpdate = true;
}

// ===== trees: photo cards (two crossed planes) with cut-out shadows =====
async function realTrees() {
  const A = RZ.A; if (!A) return; const T = {};
  for (const k of ['palm1', 'palm2', 'raintree', 'padauk']) T[k] = await loadTex(b64blob(A['tree_' + k], 'image/png'));
  if (!T.palm1) return;
  // remove the old low-poly trees
  if (window.__chunks) { for (const m of window.__chunks) m.parent && m.parent.remove(m); window.__chunks = []; }
  const SPEC = { palm1: [0.67, 15], palm2: [0.67, 9], raintree: [1.0, 13], padauk: [0.67, 22] };
  const geos = {}, mats = {}, depth = {};
  for (const k in SPEC) {
    const [asp] = SPEC[k], a = new THREE.PlaneGeometry(asp, 1), b = a.clone(); a.translate(0, 0.5, 0); b.translate(0, 0.5, 0); b.rotateY(Math.PI / 2);
    const g = mergeGeometries([a, b]); const n = g.attributes.normal; for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0); // lit like foliage, not like a card
    geos[k] = g; mats[k] = new THREE.MeshBasicMaterial({ map: T[k], alphaTest: 0.45, side: THREE.DoubleSide }); RZ.treeMats = RZ.treeMats || []; RZ.treeMats.push(mats[k]); // photos carry their own shading
    depth[k] = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: T[k], alphaTest: 0.45, side: THREE.DoubleSide });
  }
  const by = new Map(), dummy = new THREE.Object3D(), col = new THREE.Color();
  for (const t of D.trees) {
    const x = t[0], z = -t[1], h = t[2]; let k;
    if (t[3] === 0) k = ((x * 13 + z * 7) & 7) < 5 ? 'palm1' : 'palm2'; else k = h > 22 || ((x * 31 + z * 17) & 3) === 0 ? 'padauk' : 'raintree';
    const key = k + '|' + Math.floor(x / 600) + ':' + Math.floor(z / 600); if (!by.has(key)) by.set(key, []); by.get(key).push([x, h, z, t[4], t[5], k]);
  }
  window.__chunks = [];
  for (const [key, list] of by) {
    const k = key.split('|')[0], [, H] = SPEC[k], im = new THREE.InstancedMesh(geos[k], mats[k], list.length);
    im.customDepthMaterial = depth[k]; im.castShadow = true; im.receiveShadow = false;
    list.forEach(([x, y, z, s, r], i) => { const hh = H * s * (0.85 + ((x * 7.13) % 1 + 1) % 1 * 0.3); dummy.position.set(x, y - 0.3, z); dummy.rotation.set(0, r, 0); dummy.scale.set(hh, hh, hh); dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix); col.setHSL(0.27, 0.12, 0.78 + ((x * 3.7) % 1 + 1) % 1 * 0.2); im.setColorAt(i, col); });
    im.computeBoundingSphere(); scene.add(im); window.__chunks.push(im);
  }
  console.log('photo trees:', D.trees.length, 'in', window.__chunks.length, 'chunks');
}

// ===== real car models (Higgsfield/Tripo, slimmed in Blender) =====
async function realCars() {
  const el = document.getElementById('carmodels'); if (!el) return; const src = JSON.parse(el.textContent), loader = new GLTFLoader();
  const LEN = { hatch: 3.95, suv: 4.6, sedan: 4.25, van: 3.85 };
  for (const k of Object.keys(src)) {
    try {
      const gl = await new Promise((res, rej) => loader.parse(window.__b64u8(src[k]).buffer, '', res, rej));
      const m = gl.scene; m.rotation.y = -Math.PI / 2; // models face +X
      m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.material) { o.material.envMapIntensity = 1.2; } } });
      m.updateMatrixWorld(true); let bb = new THREE.Box3().setFromObject(m), sz = new THREE.Vector3(); bb.getSize(sz); m.scale.multiplyScalar(LEN[k] / sz.z); m.updateMatrixWorld(true);
      bb = new THREE.Box3().setFromObject(m); const c = new THREE.Vector3(); bb.getCenter(c); m.position.set(-c.x, -bb.min.y, -c.z);
      const g = new THREE.Group(); g.add(m); RZ.carModels[k] = g;
    } catch (e) { console.warn('car model', k, e); }
  }
  const keys = Object.keys(RZ.carModels); if (!keys.length) return; let n = 0;
  for (const c of traffic) {
    if (c.kind !== 'car' || !c.car3) continue; if (Math.random() < 0.25) continue; // keep some coloured cars for variety
    const k = keys[Math.floor(Math.random() * keys.length)], g = RZ.carModels[k].clone(true);
    c.car3.children.forEach((ch) => { ch.visible = false; }); c.car3.userData.wheels = []; c.car3.add(g); n++;
  }
  console.log('real car models on', n, 'cars');
}

// ===== ambient sound =====
const AMB = { t: 0, horn: 3, bird: 2 };
function ambInit() {
  if (AMB.on || !SND.ctx) return; const c = SND.ctx; AMB.on = true;
  const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const mk = (freq, type, q) => { const s = c.createBufferSource(); s.buffer = noise; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q || 0.7; const g = c.createGain(); g.gain.value = 0; s.connect(f); f.connect(g); g.connect(SND.master); s.start(); return { g, f }; };
  AMB.sea = mk(500, 'lowpass'); AMB.rain = mk(2500, 'bandpass', 0.4); AMB.city = mk(300, 'lowpass');
  const o = c.createOscillator(), og = c.createGain(), lfo = c.createOscillator(), lg = c.createGain(); o.type = 'sine'; o.frequency.value = 3900; lfo.type = 'sine'; lfo.frequency.value = 7; lg.gain.value = 0.0012; og.gain.value = 0; lfo.connect(lg); lg.connect(og.gain); AMB.cricket = og; /* crickets off */
}
function tickAmbient(dt) {
  if (!SND.ctx || SND.ctx.state !== 'running') return; ambInit(); if (!AMB.on) return; const c = SND.ctx, now = c.currentTime;
  AMB.t -= dt; if (AMB.t > 0) return; AMB.t = 0.5;
  const [x, z] = window.__me(); let sea = 0; for (let a = 0; a < 6.28; a += 0.8) for (const r of [20, 45, 90]) if (heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) < 0.35) { sea = Math.max(sea, 1 - r / 110); }
  let town = 0; for (let a = 0; a < 6.28; a += 1.05) if (hitsBuilding(x + Math.cos(a) * 18, z + Math.sin(a) * 18, 6)) town += 1 / 6;
  AMB.sea.g.gain.setTargetAtTime(sea * 0.028 * (0.6 + 0.4 * Math.sin(now * 0.7)), now, 0.8);
  AMB.rain.g.gain.setTargetAtTime(raining ? (0.008 + 0.02 * (window.__wx ? window.__wx.int : 1)) * (PL.onFoot ? 1 : 1.3) : 0, now, 0.8);
  AMB.city.g.gain.setTargetAtTime(night ? town * 0.002 : town * 0.005, now, 1.2);
  AMB.cricket.gain.setTargetAtTime(night && town < 0.5 ? 0.0012 : 0, now, 1.5);
  // distant horns in town by day, birds in the green
  AMB.horn -= 0.5; if (AMB.horn <= 0 && town > 0.3 && !night) { AMB.horn = 2 + Math.random() * 6; const f = [380, 420, 520, 610][Math.floor(Math.random() * 4)], o = c.createOscillator(), g = c.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(0.0035, now + 0.03); g.gain.setValueAtTime(0.0035, now + 0.22); g.gain.linearRampToValueAtTime(0, now + 0.3); o.connect(g); g.connect(SND.master); o.start(now); o.stop(now + 0.35); }
  AMB.bird -= 0.5; if (AMB.bird <= 0 && !night && !raining) { AMB.bird = 1 + Math.random() * 4; if (town < 0.6) { const o = c.createOscillator(), g = c.createGain(), base = 2200 + Math.random() * 1800; o.type = 'sine'; for (let k = 0; k < 3; k++) { o.frequency.setValueAtTime(base, now + k * 0.12); o.frequency.exponentialRampToValueAtTime(base * 1.5, now + k * 0.12 + 0.08); } g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(0.006, now + 0.03); g.gain.linearRampToValueAtTime(0, now + 0.38); o.connect(g); g.connect(SND.master); o.start(now); o.stop(now + 0.4); } }
}

// ===== title screen: slow orbit of the Clock Tower =====
function buildTitle() {
  const d = document.createElement('div'); d.id = 'title2';
  d.innerHTML = `<div class="tbox"><div class="tsub">ANDAMAN &amp; NICOBAR ISLANDS</div><div class="tname">PORT BLAIR HUSTLE</div><div class="ttag">An auto-rickshaw driver's island story</div>
    <div class="tkeys"><span><kbd>W A S D</kbd> drive / walk</span><span><kbd>F</kbd> get out</span><span><kbd>E</kbd> talk / act</span><span><kbd>J</kbd> jobs</span><span><kbd>Shift</kbd> run</span><span><kbd>H</kbd> horn</span><span><kbd>− =</kbd> volume</span></div>
    <div class="tstart">Press <kbd>Enter</kbd> or click to start</div><div class="tcred">Map © OpenStreetMap contributors · Skies &amp; textures: Poly Haven (CC0) · Characters, facades, trees &amp; cars made with Higgsfield</div></div>`;
  const st = document.createElement('style'); st.textContent = `#title2{position:fixed;inset:0;z-index:20;display:flex;align-items:flex-end;justify-content:center;background:linear-gradient(to top,rgba(0,0,0,.75),rgba(0,0,0,0) 55%);cursor:pointer}
    #title2 .tbox{text-align:center;margin-bottom:6vh;color:#fff;text-shadow:0 2px 12px #000}#title2 .tsub{letter-spacing:6px;font-size:13px;opacity:.85}
    #title2 .tname{font-size:clamp(40px,7vw,86px);font-weight:900;letter-spacing:3px;color:#ffd23f}#title2 .ttag{font-size:18px;margin:4px 0 18px;opacity:.9}
    #title2 .tkeys{display:flex;flex-wrap:wrap;gap:10px 18px;justify-content:center;font-size:14px;opacity:.9}#title2 kbd{background:#fff;color:#000;border-radius:4px;padding:0 6px;font-weight:800;font-family:inherit}
    #title2 .tstart{margin-top:22px;font-size:20px;font-weight:700;animation:tp 1.6s infinite}@keyframes tp{50%{opacity:.35}}#title2 .tcred{margin-top:18px;font-size:11px;opacity:.55}`;
  document.head.appendChild(st); document.body.appendChild(d); $('hud').style.visibility = 'hidden';
  const go = () => { if (!RZ.title) return; RZ.title = false; window.__titleBlock = performance.now() + 500; d.style.transition = 'opacity .8s'; d.style.opacity = '0'; setTimeout(() => d.remove(), 900); $('hud').style.visibility = 'visible'; window.__freeze = false; sndInit(); };
  d.addEventListener('click', go); addEventListener('keydown', (e) => { if (RZ.title) { e.stopImmediatePropagation(); if (e.code === 'Enter' || e.code === 'Space') go(); } }, true);
  window.__freeze = true; window.__titleBlock = Infinity; // game keys stay off while the title shows
}
function tick120(dt) {
  tickSky(); tickAmbient(dt);
  if (RZ.treeMats) { const k = night ? 0.1 : raining ? 0.55 : 0.92; for (const m of RZ.treeMats) if (Math.abs(m.color.r - k) > 0.01) m.color.setScalar(k); }
  if (RZ.title && window.__ring) { RZ.titleT += dt * 0.06; const [rx, rz] = window.__ring, y = heightAt(rx, rz); camera.position.set(rx + Math.sin(RZ.titleT) * 70, y + 32, rz + Math.cos(RZ.titleT) * 70); camera.lookAt(rx, y + 8, rz); }
}
async function initRealism() {
  $('help').innerHTML += ' · <b>− / =</b> volume';
  buildTitle(); await realSky(); await realGround(); await realTrees(); await realCars();
}

// ===== volume: - / = keys, remembered =====
function gameVol() { if (window.__vol === undefined) { try { const v = parseFloat(localStorage.getItem('pbh_vol')); window.__vol = v >= 0 && v <= 1 ? v : 0.45; } catch (e) { window.__vol = 0.45; } } return window.__vol; }
addEventListener('keydown', (e) => {
  if (e.code !== 'Minus' && e.code !== 'Equal') return; window.__vol = Math.max(0, Math.min(1, gameVol() + (e.code === 'Equal' ? 0.1 : -0.1)));
  try { localStorage.setItem('pbh_vol', window.__vol.toFixed(2)); } catch (er) {} if (SND.master && !HS.muted) SND.master.gain.setTargetAtTime(window.__vol, SND.ctx.currentTime, 0.05);
  toast('🔊 Volume ' + Math.round(window.__vol * 100) + '%', 1.2);
});
// ---------- v1.3.0: wide roads, clear footpaths, sharper picture ----------
// map: roads widened and buildings pushed back off them (build_v130/widen_roads.py)
// people: walk only on streets that have footpaths, in the middle of the footpath
// picture: higher resolution, crisper shadows, 1024 px facade and tree photos, max anisotropic filtering

// walkers belong on footpaths: move anyone on a street without one to the nearest street that has one
function peopleOnFootpaths() {
  const sw = roads.filter((r) => r.sw && r.p.length > 1); if (!sw.length) return; let moved = 0;
  for (const c of people) {
    if (c.r.sw) continue; const [x, z] = c.r.p[Math.min(c.s, c.r.p.length - 1)];
    let best = sw[0], bd = 1e18; for (const r of sw) { const [a, b] = r.p[0], d = (a - x) ** 2 + (b - z) ** 2; if (d < bd) { bd = d; best = r; } }
    c.r = best; c.s = Math.floor(Math.random() * (best.p.length - 1)); c.t = Math.random(); moved++;
  }
  console.log('people moved onto footpaths:', moved, 'of', people.length);
}
// sharper textures everywhere: highest anisotropic filtering the GPU supports
function sharpenTextures() {
  const an = renderer.capabilities.getMaxAnisotropy(); let n = 0;
  scene.traverse((o) => { if (!o.material) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) for (const k of ['map', 'emissiveMap', 'bumpMap', 'normalMap']) { const t = m[k]; if (t && t.anisotropy !== an) { t.anisotropy = an; t.needsUpdate = true; n++; } } });
  return n;
}
// 1024 px facade photos, composed at 1024 x 2048
async function photoFacadesHi() {
  const el = document.getElementById('facades'); if (!el) return; const src = JSON.parse(el.textContent);
  const load = (b64) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = 'data:image/jpeg;base64,' + b64; });
  const S = 1024, V = [];
  for (let v = 0; v < 4; v++) {
    let up, sh; try { up = await load(src['up' + v]); sh = await load(src['shop' + v]); } catch (e) { console.warn('facade photo failed', v, e); return; }
    const c = cnv(S, 2 * S), g = c.getContext('2d'); g.drawImage(up, 0, 0, S, S); g.drawImage(sh, 0, S, S, S);
    const L = cnv(S, 2 * S), lg = L.getContext('2d'), d = g.getImageData(0, 0, S, 2 * S).data, out = lg.createImageData(S, 2 * S), o = out.data;
    const litUp = v !== 3 || Math.random() < 0.5, shut = v === 1;
    for (let i = 0; i < d.length; i += 4) {
      const p = i >> 2, y = (p / S) | 0, x = p % S, lum = (0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255;
      if (y < S) { const k = litUp ? Math.max(0, Math.min(1, (0.34 - lum) * 4)) : 0; o[i] = 255 * k; o[i + 1] = 205 * k; o[i + 2] = 135 * k; }
      else { const yy = y - S, inside = !shut && yy > 150 && yy < S - 80 && x > 72 && x < S - 72, k = inside ? 0.8 : 0; o[i] = Math.min(255, d[i] * k + 40 * k); o[i + 1] = Math.min(255, d[i + 1] * k + 30 * k); o[i + 2] = d[i + 2] * k; }
      o[i + 3] = 255;
    }
    lg.putImageData(out, 0, 0);
    const map = tx(c), lit = tx(L); map.flipY = false; lit.flipY = false; map.anisotropy = lit.anisotropy = renderer.capabilities.getMaxAnisotropy(); V.push({ map, lit });
  }
  wallMats.forEach((m, i) => { const v = V[i % 4]; m.map = v.map; m.emissiveMap = v.lit; m.bumpMap = v.map; m.bumpScale = 1.0; m.needsUpdate = true; });
  console.log('hi-res facades applied');
}
// worn grey Port Blair asphalt (the photo is dark, and the old tint darkened it again)
function roadTone() { if (roadMat && roadMat.map) { roadMat.color.setScalar(1.7); roadMat.roughness = 0.95; return true; } return false; }
function initV130() { peopleOnFootpaths(); const tryTone = (n) => { if (!roadTone() && n > 0) setTimeout(() => tryTone(n - 1), 1000); }; setTimeout(() => { tryTone(10); console.log('sharpened textures:', sharpenTextures()); }, 4000); }

// ---------- v1.4.0: a real crowd ----------
// the walkers nearest the camera become rigged, animated Port Blair townsfolk (Higgsfield: Tripo model + Meshy walk rig);
// everyone further away stays a lightweight jointed figure
const CROWD = { src: {}, pool: [], female: [], male: [], ZERO: new THREE.Matrix4().makeScale(0, 0, 0) };
async function loadCrowd() {
  const el = document.getElementById('crowd'); if (!el) return; const src = JSON.parse(el.textContent), loader = new GLTFLoader();
  for (const k of Object.keys(src)) {
    try { const gl = await new Promise((res, rej) => loader.parse(window.__b64u8(src[k]).buffer, '', res, rej)); CROWD.src[k] = gl; (k.startsWith('f_') ? CROWD.female : CROWD.male).push(k); }
    catch (e) { console.warn('crowd model', k, e); }
  }
  const per = 8;
  for (const k of Object.keys(CROWD.src)) for (let n = 0; n < per; n++) {
    const C = CROWD.src[k], body = SkeletonUtils.clone(C.scene), g = new THREE.Group(); g.add(body); faceForward(body);
    body.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    body.updateMatrixWorld(true); const bb = new THREE.Box3().setFromObject(body), sz = new THREE.Vector3(); bb.getSize(sz);
    const h = (k.startsWith('f_') ? 1.58 : 1.7) * (0.96 + Math.random() * 0.08); body.scale.multiplyScalar(h / (sz.y || 1)); body.updateMatrixWorld(true);
    const bb2 = new THREE.Box3().setFromObject(body), c = new THREE.Vector3(); bb2.getCenter(c); body.position.x -= c.x; body.position.z -= c.z; body.position.y -= bb2.min.y;
    const mixer = new THREE.AnimationMixer(body); let action = null; if (C.animations.length) { action = mixer.clipAction(C.animations[0]); action.play(); action.time = Math.random() * C.animations[0].duration; }
    // models rigged from a T-pose hold their arms out while walking: bring the upper arms in to a natural hang
    const fix = []; body.updateMatrixWorld(true);
    body.traverse((bn) => { if (!bn.isBone || !/^(Left|Right)Arm$/.test(bn.name)) return; const fore = bn.children.find((ch) => ch.isBone); if (!fore || !bn.parent) return;
      const a0 = new THREE.Vector3().setFromMatrixPosition(bn.matrixWorld), a1 = new THREE.Vector3().setFromMatrixPosition(fore.matrixWorld), d = a1.sub(a0).normalize();
      if (d.y > -0.9) { const t = new THREE.Vector3(Math.sign(d.x) * 0.2, -0.98, d.z * 0.3).normalize(), pq = new THREE.Quaternion(); bn.parent.getWorldQuaternion(pq); pq.invert();
        fix.push([bn, new THREE.Quaternion().setFromUnitVectors(d.clone().applyQuaternion(pq), t.applyQuaternion(pq))]); } });
    g.visible = false; scene.add(g); CROWD.pool.push({ g, mixer, action, key: k, who: null, fix });
  }
  console.log('crowd models:', Object.keys(CROWD.src).length, 'types,', CROWD.pool.length, 'walkers');
}
function tickCrowd(dt) {
  if (!CROWD.pool.length) return; const cp = camera.position;
  // nearest visible people, by kind
  const cand = [];
  for (const c of people) { if (c.wx === undefined) continue; const d = Math.hypot(c.wx - cp.x, c.wz - cp.z); if (d < 75) cand.push([d, c]); }
  cand.sort((a, b) => a[0] - b[0]);
  const want = new Set(); for (const [, c] of cand) want.add(c);
  // free walkers whose person moved away
  for (const w of CROWD.pool) if (w.who && !want.has(w.who)) { w.who.lod = false; w.who = null; w.g.visible = false; }
  const taken = new Set(CROWD.pool.filter((w) => w.who).map((w) => w.who));
  for (const [, c] of cand) {
    if (taken.has(c)) continue; if (!c.ck) { const L = c.woman ? CROWD.female : CROWD.male; c.ck = L.length ? L[Math.floor(Math.random() * L.length)] : null; } if (!c.ck) continue;
    const w = CROWD.pool.find((p) => !p.who && p.key === c.ck); if (!w) continue; w.who = c; c.lod = true; taken.add(c);
  }
  for (const w of CROWD.pool) {
    if (!w.who) continue; const c = w.who; w.g.visible = true; w.g.position.set(c.wx, c.wy, c.wz); w.g.rotation.y = c.wyaw;
    if (w.action) w.action.timeScale = c.stand ? 0 : Math.max(0.6, c.v * (c.cross ? 2.4 : 1) / 1.25); w.mixer.update(dt);
    // (v1.9.1: re-rigged crowd, the walk clip moves the arms; no correction needed)
  }
}

// ---------- v1.5.0: landmarks up close ----------
// Aberdeen Jetty gets its concrete pier with the island ferry and fishing boats alongside, Marina Park its seafront
// promenade (sea wall, railing, lamps, benches, kiosks), the Gandhi statue stands at its real spot, speedboats wait at the
// Water Sports Complex and fishing boats lie off Phoenix Bay. Boat and statue models: Higgsfield (Tripo), slimmed in Blender.
const LM = { src: {}, sites: [], boats: [], lamps: [] };
async function loadLandmarkModels() {
  const el = document.getElementById('landmarks'); if (!el) return; const src = JSON.parse(el.textContent), loader = new GLTFLoader();
  for (const k of Object.keys(src)) {
    try { LM.src[k] = await new Promise((res, rej) => loader.parse(window.__b64u8(src[k]).buffer, '', res, rej)); }
    catch (e) { console.warn('landmark model', k, e); }
  }
}
const lmSpot = (name) => { const l = D.landmarks.find((q) => q[0] === name); return l ? [l[1], -l[2]] : null; };
// a model scaled so its long side (or its height, for a statue) is `size` metres; local +X = long axis; `sink` = share of its height under water
function lmModel(key, size, opt = {}) {
  const S = LM.src[key]; if (!S) return null; const o = S.scene.clone(true), inner = new THREE.Group(), g = new THREE.Group(); inner.add(o); g.add(inner);
  o.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  let bb = new THREE.Box3().setFromObject(o), sz = new THREE.Vector3(); bb.getSize(sz);
  if (!opt.upright && sz.z > sz.x) { o.rotation.y = Math.PI / 2; o.updateMatrixWorld(true); bb = new THREE.Box3().setFromObject(o); bb.getSize(sz); }
  const k = size / (opt.upright ? sz.y : Math.max(sz.x, sz.z)); inner.scale.setScalar(k);
  const c = new THREE.Vector3(); bb.getCenter(c); o.position.x -= c.x; o.position.z -= c.z; o.position.y -= bb.min.y + (opt.sink || 0) * sz.y;
  g.userData.size = sz.clone().multiplyScalar(k); return g;
}
// which way is the sea from here, and how far
function seaward(x, z, maxD = 260) {
  let best = null;
  for (let k = 0; k < 48; k++) { const a = k / 48 * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    for (let d = 0; d < maxD; d += 2) if (heightAt(x + ca * d, z + sa * d) < -0.25) { if (!best || d < best.d) best = { a, d, nx: ca, nz: sa }; break; } }
  return best;
}
// first point along a line where the land meets the sea (h < 0.1), starting from the land end
function shoreOn(x, z, nx, nz, s0 = -50, s1 = 60) {
  if (heightAt(x + nx * s0, z + nz * s0) < 0.3) return null;
  for (let s = s0; s <= s1; s += 0.5) if (heightAt(x + nx * s, z + nz * s) < 0.1) return s; return null;
}
const yawTo = (dx, dz) => Math.atan2(-dz, dx); // rotation.y that points local +X along (dx, dz)

// shared materials and parts
let LMM = null;
function lmMats() {
  if (LMM) return LMM;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  LMM = { concrete: std({ color: 0xb9b4aa, roughness: 0.92 }), stone: std({ color: 0x8d877c, roughness: 0.95 }), white: std({ color: 0xf2efe8, roughness: 0.6 }),
    rail: std({ color: 0xe8e8e4, roughness: 0.4, metalness: 0.5 }), iron: std({ color: 0x2b3135, roughness: 0.5, metalness: 0.6 }), yellow: std({ color: 0xe8b520, roughness: 0.7 }),
    wood: std({ color: 0x7a5434, roughness: 0.85 }), green: std({ color: 0x2f6b4a, roughness: 0.6 }), paving: std({ color: 0xd9d2c4, roughness: 0.9 }),
    lampOn: std({ color: 0xfff1d0, emissive: 0xffd890, emissiveIntensity: 0 }), red: std({ color: 0xb8322a, roughness: 0.7 }), blue: std({ color: 0x2f6fb0, roughness: 0.7 }) };
  LM.lampMat = LMM.lampOn;
  if (RZ.A && RZ.A.tex_paving) loadTex(b64blob(RZ.A.tex_paving, 'image/jpeg')).then((t) => { if (!t) return; for (const m of [LMM.paving, LMM.concrete]) { m.map = t; worldMap(m, m === LMM.paving ? 0.42 : 0.18); m.needsUpdate = true; } });
  return LMM;
}
// many copies of one part in one draw call
function lmInst(parent, geo, mat, mats, shadow = true) {
  if (!mats.length) return; const im = new THREE.InstancedMesh(geo, mat, mats.length); mats.forEach((m, i) => im.setMatrixAt(i, m));
  im.castShadow = shadow; im.receiveShadow = true; im.computeBoundingSphere(); parent.add(im); return im;
}
const M4 = (x, y, z, yaw = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(sx, sy, sz));
function lmBoard(text, sub, w = 6, bg = '#123d6b') {
  const c = cnv(1024, 256), g = c.getContext('2d'); g.fillStyle = bg; g.fillRect(0, 0, 1024, 256); g.strokeStyle = '#f4e9c8'; g.lineWidth = 10; g.strokeRect(12, 12, 1000, 232);
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = 'bold 96px Georgia, serif'; g.fillText(text, 512, sub ? 120 : 160);
  if (sub) { g.font = '54px sans-serif'; g.fillStyle = '#f4d27a'; g.fillText(sub, 512, 205); }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 4), new THREE.MeshStandardMaterial({ map: tx(c), roughness: 0.6, side: THREE.DoubleSide })); return m;
}
function lmLamps(parent, pts, h = 5) {
  const L = lmMats(), pole = [], head = [];
  for (const [x, y, z] of pts) { pole.push(M4(x, y + h / 2, z, 0, 1, h, 1)); head.push(M4(x, y + h + 0.15, z)); }
  lmInst(parent, new THREE.CylinderGeometry(0.07, 0.1, 1, 6), L.iron, pole); lmInst(parent, new THREE.SphereGeometry(0.28, 10, 8), L.lampOn, head, false);
  for (const p of pts) LM.lamps.push(p);
}
function lmBoat(parent, key, len, x, z, yaw, sink) {
  const b = lmModel(key, len, { sink }); if (!b) return null; b.position.set(x, 0.06, z); b.rotation.y = yaw; parent.add(b);
  LM.boats.push({ g: b, ph: Math.random() * 6.28, amp: len > 20 ? 0.05 : 0.14 }); return b;
}
function lmSite(name, x, z) { const g = new THREE.Group(); g.name = 'LM ' + name; scene.add(g); LM.sites.push({ g, x, z }); return g; }

// ---- Aberdeen Jetty: concrete pier, ferry, fishing boats, ticket counter, gate ----
function buildJetty() {
  const p = lmSpot('Aberdeen Jetty'); if (!p) return; const sw = seaward(p[0], p[1]); if (!sw) return; const L = lmMats();
  const { nx, nz } = sw, tx_ = -nz, tz_ = nx, H = (s) => heightAt(p[0] + nx * s, p[1] + nz * s);
  // the jetty stands on a low tidal flat: a concrete quay runs from firm ground (h 0.6 m) out to the water line
  let sL = 0; while (sL < sw.d && H(sL) > 0.6) sL += 1; let sE = sL; while (sE < sw.d + 30 && H(sE) > -0.05) sE += 1; sL = Math.max(0, sL - 6);
  const top = 1.7, yL = H(sL) + 0.15, qLen = sE - sL, qW = 34;
  const rx = p[0] + nx * sE, rz = p[1] + nz * sE, len = 90, wid = 11, yaw = yawTo(nx, nz);
  const g = lmSite('Aberdeen Jetty', rx, rz);
  const quay = new THREE.Mesh(new THREE.BoxGeometry(qLen, 4, qW), L.concrete); const tilt = Math.atan2(top - yL, qLen);
  quay.position.set(p[0] + nx * (sL + qLen / 2), (top + yL) / 2 - 2 / Math.cos(tilt), p[1] + nz * (sL + qLen / 2)); quay.rotation.set(0, yaw, tilt, 'YXZ'); quay.receiveShadow = true; g.add(quay);
  const quayY = (s) => yL + (top - yL) * Math.max(0, Math.min(1, (s - sL) / qLen));
  const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.7, wid), L.concrete); deck.position.set(rx + nx * len / 2, top - 0.35, rz + nz * len / 2); deck.rotation.y = yaw; deck.receiveShadow = true; deck.castShadow = true; g.add(deck);
  const head = new THREE.Mesh(new THREE.BoxGeometry(14, 0.7, 26), L.concrete); head.position.set(rx + nx * (len + 5), top - 0.35, rz + nz * (len + 5)); head.rotation.y = yaw; head.receiveShadow = true; g.add(head);
  // piles, kerbs, bollards, railings
  const piles = [], bol = [], kerb = [];
  for (let d = 2; d <= len + 11; d += 7) for (const o of d > len ? [-12, -6, 0, 6, 12] : [-wid / 2 + 0.5, 0, wid / 2 - 0.5]) piles.push(M4(rx + nx * d + tx_ * o, top - 3.2, rz + nz * d + tz_ * o, 0, 1, 5.6, 1));
  for (let d = 8; d <= len; d += 10) for (const o of [-1, 1]) bol.push(M4(rx + nx * d + tx_ * o * (wid / 2 - 0.5), top + 0.25, rz + nz * d + tz_ * o * (wid / 2 - 0.5)));
  for (const o of [-1, 1]) kerb.push(M4(rx + nx * len / 2 + tx_ * o * (wid / 2 - 0.15), top + 0.08, rz + nz * len / 2 + tz_ * o * (wid / 2 - 0.15), yaw, len, 1, 1));
  lmInst(g, new THREE.CylinderGeometry(0.4, 0.4, 1, 10), L.stone, piles); lmInst(g, new THREE.CylinderGeometry(0.22, 0.28, 0.5, 10), L.iron, bol);
  lmInst(g, new THREE.BoxGeometry(1, 0.16, 0.3), L.yellow, kerb, false);
  // lamps down the middle, a waiting shed at the head
  const lp = []; for (let d = 10; d <= len; d += 20) lp.push([rx + nx * d, top, rz + nz * d]); lmLamps(g, lp, 6);
  const shed = new THREE.Group(); shed.position.set(rx + nx * (len + 5), top, rz + nz * (len + 5)); shed.rotation.y = yaw; g.add(shed);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(8, 0.25, 16), L.blue); roof.position.y = 3.4; roof.castShadow = true; shed.add(roof);
  const posts = []; for (const a of [-3.6, 3.6]) for (const b of [-7.5, 0, 7.5]) posts.push(M4(a, 1.7, b, 0, 1, 3.4, 1)); lmInst(shed, new THREE.BoxGeometry(0.2, 1, 0.2), L.white, posts);
  const benches = []; for (const b of [-5, -1.5, 2, 5.5]) benches.push(M4(0, 0.45, b, 0, 1, 1, 1)); lmInst(shed, new THREE.BoxGeometry(1.2, 0.12, 2.6), L.wood, benches);
  // the island ferry on the right of the head, fishing boats on the left of the pier
  const fy = yaw, ferry = lmBoat(g, 'ferry', 44, 0, 0, fy, 0.22);
  if (ferry) { const beam = ferry.userData.size.z; const o = 13 + beam / 2 + 1; ferry.position.set(rx + nx * (len + 5) + tx_ * o, 0.06, rz + nz * (len + 5) + tz_ * o); }
  for (let i = 0; i < 4; i++) { const d = 22 + i * 13; lmBoat(g, 'fishboat', 9, rx + nx * d - tx_ * (wid / 2 + 3), rz + nz * d - tz_ * (wid / 2 + 3), yaw + (Math.random() - 0.5) * 0.25, 0.25); }
  // gate arch and ticket counter at the root of the pier (on land)
  const gate = new THREE.Group(); gate.position.set(rx + nx * 1, top, rz + nz * 1); gate.rotation.y = yaw + Math.PI / 2; g.add(gate);
  for (const o of [-4.8, 4.8]) { const c = new THREE.Mesh(new THREE.BoxGeometry(0.8, 6, 0.8), L.white); c.position.set(o, 3, 0); c.castShadow = true; gate.add(c); }
  const beamM = new THREE.Mesh(new THREE.BoxGeometry(11, 1.6, 0.6), L.white); beamM.position.y = 6.4; beamM.castShadow = true; gate.add(beamM);
  for (const sgn of [1, -1]) { const b = lmBoard('ABERDEEN JETTY', 'Directorate of Shipping Services', 9); b.position.set(0, 6.4, sgn * 0.31); if (sgn < 0) b.rotation.y = Math.PI; gate.add(b); }
  for (const side of [1, -1]) {
    const sb = sL + qLen * 0.45, bx = p[0] + nx * sb + tx_ * side * 11, bz = p[1] + nz * sb + tz_ * side * 11; if (hitsBuilding(bx, bz, 3)) continue;
    const by = quayY(sb), bo = new THREE.Group(); bo.position.set(bx, by, bz); bo.rotation.y = Math.atan2(-nx, -nz); g.add(bo);
    const body = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 3.2), L.white); body.position.y = 1.5; body.castShadow = body.receiveShadow = true; bo.add(body);
    const r = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.25, 4.2), L.blue); r.position.y = 3.15; bo.add(r);
    const sg = lmBoard(side > 0 ? 'TICKET COUNTER' : 'WAITING HALL', side > 0 ? 'Havelock · Neil · Ross' : 'Passengers only', 4.4); sg.position.set(0, 2.35, 1.62); bo.add(sg);
    extraCols.push([bx, bz, 2.6]);
  }
  LM.jetty = { rx, rz, nx, nz, tx: tx_, tz: tz_, len, wid, top, sL, qLen, qW, yL, p, ferry };
  console.log('Aberdeen Jetty pier built, sea', sw.d.toFixed(0), 'm', (sw.a * 57.3).toFixed(0) + '°');
}

// ---- Marina Park: seafront promenade along the real shoreline ----
function buildPromenade(name, half = 150) {
  const p = lmSpot(name); if (!p) return; const sw = seaward(p[0], p[1]); if (!sw) return; const L = lmMats();
  const { nx, nz } = sw, tx_ = -nz, tz_ = nx, ox = p[0] + nx * sw.d, oz = p[1] + nz * sw.d;
  // trace the shore every 3 m, smooth it, then cut runs that hit roads or buildings
  const E = [];
  for (let t = -half; t <= half; t += 3) { const bx = ox + tx_ * t, bz = oz + tz_ * t, s = shoreOn(bx, bz, nx, nz, -45, 45); E.push(s === null ? null : [bx + nx * s, bz + nz * s]); }
  for (let i = 1; i < E.length - 1; i++) if (E[i] && E[i - 1] && E[i + 1]) { E[i][0] = (E[i - 1][0] + E[i][0] * 2 + E[i + 1][0]) / 4; E[i][1] = (E[i - 1][1] + E[i][1] * 2 + E[i + 1][1]) / 4; }
  const W = 7, Wi = E.map((e) => { if (!e) return 0; for (let w = 7; w >= 3; w -= 0.5) if (!onAnyRoad(e[0] - nx * w, e[1] - nz * w, 0.3) && !hitsBuilding(e[0] - nx * w / 2, e[1] - nz * w / 2, w / 2)) return w; return 0; }), ok = Wi.map((w) => w >= 3);
  const g = lmSite(name, ox, oz); let runs = 0;
  const pave = [], idx = [], wall = [], widx = [], posts = [], rails = [], benches = [], lamps = [];
  let prev = -1;
  E.forEach((e, i) => {
    if (!ok[i]) { prev = -1; return; }
    const sx = e[0] - nx * 0.6, sz = e[1] - nz * 0.6, ix = e[0] - nx * Wi[i], iz = e[1] - nz * Wi[i];
    const y = Math.max(heightAt(sx, sz), heightAt(ix, iz), 0.9) + 0.15;
    const v = pave.length / 3; pave.push(sx, y, sz, ix, Math.max(y, heightAt(ix, iz) + 0.12), iz);
    const wv = wall.length / 3; wall.push(sx + nx * 0.6, y + 0.05, sz + nz * 0.6, sx + nx * 0.6, -1.5, sz + nz * 0.6);
    if (prev >= 0) { idx.push(prev, v, prev + 1, v, v + 1, prev + 1); widx.push(wv - 2, wv, wv - 1, wv, wv + 1, wv - 1); } else runs++;
    prev = v;
    posts.push(M4(sx + nx * 0.3, y + 0.55, sz + nz * 0.3, 0, 1, 1.1, 1));
    if (i % 4 === 0) benches.push([ix + nx * 2.2, y, iz + nz * 2.2]);
    if (i % 6 === 3) lamps.push([ix + nx * 1, y, iz + nz * 1]);
    if (i > 0 && ok[i - 1]) { const q = E[i - 1], ax = q[0] - nx * 0.3, az = q[1] - nz * 0.3, bx = e[0] - nx * 0.3, bz = e[1] - nz * 0.3, d = Math.hypot(bx - ax, bz - az);
      for (const hh of [0.55, 1.05]) rails.push(M4((ax + bx) / 2, y + hh, (az + bz) / 2, yawTo(bx - ax, bz - az), d, 1, 1)); }
  });
  if (!pave.length) return;
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pave, 3)); geo.setIndex(idx); geo.computeVertexNormals();
  if (geo.attributes.normal.getY(0) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } geo.setIndex(idx); geo.computeVertexNormals(); } // face up
  const deck = new THREE.Mesh(geo, L.paving); deck.receiveShadow = true; g.add(deck);
  const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wall, 3)); wg.setIndex(widx); wg.computeVertexNormals();
  const wm = new THREE.Mesh(wg, L.stone.clone()); wm.material.side = THREE.DoubleSide; g.add(wm);
  lmInst(g, new THREE.CylinderGeometry(0.05, 0.05, 1, 6), L.rail, posts); lmInst(g, new THREE.BoxGeometry(1, 0.06, 0.06), L.rail, rails);
  const seat = [], back = [], legs = [];
  for (const [x, y, z] of benches) { const a = yawTo(tx_, tz_); seat.push(M4(x, y + 0.45, z, a)); back.push(M4(x - nx * 0.22, y + 0.75, z - nz * 0.22, a)); for (const o of [-0.7, 0.7]) legs.push(M4(x + tx_ * o, y + 0.22, z + tz_ * o, a)); }
  lmInst(g, new THREE.BoxGeometry(1.8, 0.08, 0.45), L.wood, seat); lmInst(g, new THREE.BoxGeometry(1.8, 0.4, 0.06), L.wood, back); lmInst(g, new THREE.BoxGeometry(0.08, 0.44, 0.45), L.iron, legs);
  lmLamps(g, lamps, 4.5);
  // two snack kiosks behind the walk
  let kiosks = 0;
  for (let i = Math.floor(E.length * 0.3); i < E.length && kiosks < 2; i += Math.floor(E.length * 0.35)) {
    const e = E[i]; if (!e || !ok[i]) continue; const kx = e[0] - nx * (W + 3.5), kz = e[1] - nz * (W + 3.5); if (onAnyRoad(kx, kz, 2) || hitsBuilding(kx, kz, 2.5)) continue;
    const k = new THREE.Group(); k.position.set(kx, heightAt(kx, kz), kz); k.rotation.y = Math.atan2(nx, nz); g.add(k);
    const b = new THREE.Mesh(new THREE.BoxGeometry(3, 2.4, 2.4), L.white); b.position.y = 1.2; b.castShadow = b.receiveShadow = true; k.add(b);
    const aw = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.12, 3.4), kiosks ? L.red : L.green); aw.position.y = 2.6; aw.castShadow = true; k.add(aw);
    const sg = lmBoard(kiosks ? 'COCONUT WATER' : 'TEA · SNACKS', 'Marina Park', 2.8, kiosks ? '#7a1f1a' : '#1f5a3c'); sg.position.set(0, 1.9, 1.22); k.add(sg);
    extraCols.push([kx, kz, 2.0]); kiosks++;
  }
  LM.promE = E.map((e, i) => (ok[i] ? e : null)); LM.promN = [nx, nz, tx_, tz_, W]; LM.promW = Wi;
  console.log('promenade', name, 'segments', E.filter((e, i) => ok[i]).length, 'runs', runs);
  return { g, nx, nz, ox, oz };
}

// ---- Gandhi statue at its real spot (11.66907 N, 92.73949 E) ----
function buildGandhi() {
  let x = 109007.69 * 92.73949 - 10109480.52, z = -(110541.0 * 11.66907 - 1289959.0);
  if (onAnyRoad(x, z, 3.5) || hitsBuilding(x, z, 4)) { let found = false; for (let r = 3; r < 30 && !found; r += 2) for (let k = 0; k < 16; k++) { const a = k / 16 * 6.283, qx = x + Math.cos(a) * r, qz = z + Math.sin(a) * r; if (!onAnyRoad(qx, qz, 3.5) && !hitsBuilding(qx, qz, 4)) { x = qx; z = qz; found = true; break; } } }
  const L = lmMats(), y = heightAt(x, z), g = lmSite('Gandhi statue', x, z);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.4, 0.4, 32), L.white); base.position.set(x, y + 0.2, z); base.receiveShadow = true; g.add(base);
  const lawn = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 0.06, 32), new THREE.MeshStandardMaterial({ color: 0x4f7a34, roughness: 1 })); lawn.position.set(x, y + 0.43, z); g.add(lawn);
  const st = lmModel('gandhi', 6.2, { upright: true });
  if (st) { // face the nearest road
    let best = 0, bd = 1e9; for (let k = 0; k < 24; k++) { const a = k / 24 * 6.283; for (let d = 4; d < 40; d += 2) if (onAnyRoad(x + Math.cos(a) * d, z + Math.sin(a) * d, 0)) { if (d < bd) { bd = d; best = a; } break; } }
    st.position.set(x, y + 0.4, z); st.rotation.y = yawTo(Math.cos(best), Math.sin(best)); g.add(st); LM.gandhiFace = best;
  }
  const ring = []; for (let k = 0; k < 20; k++) { const a = k / 20 * 6.283; ring.push(M4(x + Math.cos(a) * 3.3, y + 0.75, z + Math.sin(a) * 3.3, 0, 1, 0.7, 1)); } lmInst(g, new THREE.CylinderGeometry(0.04, 0.04, 1, 5), L.iron, ring);
  lmLamps(g, [[x + 3.6, y, z], [x - 3.6, y, z]], 4);
  extraCols.push([x, z, 3.4]); window.__gandhi = [x, z];
}

// ---- boats off the Water Sports Complex and Phoenix Bay ----
function buildMoorings() {
  const L = lmMats(), ws = lmSpot('Rajiv Gandhi Water Sports Complex');
  if (ws) { const sw = seaward(ws[0], ws[1]); if (sw) { const s = shoreOn(ws[0], ws[1], sw.nx, sw.nz, -10, sw.d + 30);
    if (s !== null) { const tx_ = -sw.nz, tz_ = sw.nx, rx = ws[0] + sw.nx * s, rz = ws[1] + sw.nz * s, yaw = yawTo(sw.nx, sw.nz), g = lmSite('Water Sports', rx, rz); LM.dock = { rx, rz, nx: sw.nx, nz: sw.nz, tx: tx_, tz: tz_ };
      // a floating wooden dock with speedboats either side
      const dock = new THREE.Mesh(new THREE.BoxGeometry(26, 0.35, 3), L.wood); dock.position.set(rx + sw.nx * 12, 0.35, rz + sw.nz * 12); dock.rotation.y = yaw; dock.receiveShadow = true; g.add(dock);
      const fl = []; for (let d = 1; d < 26; d += 3) for (const o of [-1.2, 1.2]) fl.push(M4(rx + sw.nx * d + tx_ * o, 0.12, rz + sw.nz * d + tz_ * o, yaw)); lmInst(g, new THREE.BoxGeometry(1.2, 0.35, 0.6), L.white, fl, false);
      for (let i = 0; i < 6; i++) { const side = i % 2 ? 1 : -1, d = 6 + Math.floor(i / 2) * 7; lmBoat(g, i === 5 ? 'fishboat' : 'speedboat', i === 5 ? 8 : 7, rx + sw.nx * d + tx_ * side * 3.6, rz + sw.nz * d + tz_ * side * 3.6, yaw + (Math.random() - 0.5) * 0.2, 0.25); }
      const bo = lmBoard('WATER SPORTS', 'Rajiv Gandhi Complex', 5, '#0d5a73'); bo.position.set(rx - sw.nx * 2, heightAt(rx - sw.nx * 2, rz - sw.nz * 2) + 2.6, rz - sw.nz * 2); bo.rotation.y = Math.atan2(-sw.nx, -sw.nz); g.add(bo);
      const lg = []; for (const o of [-2.3, 2.3]) lg.push(M4(bo.position.x + tx_ * o, bo.position.y - 1.3, bo.position.z + tz_ * o, 0, 1, 2.6, 1)); lmInst(g, new THREE.BoxGeometry(0.12, 1, 0.12), L.iron, lg);
    } } }
  const pb = lmSpot('Phoenix Bay');
  if (pb) { const sw = seaward(pb[0], pb[1]); if (sw) { const g = lmSite('Phoenix Bay', pb[0], pb[1]), tx_ = -sw.nz, tz_ = sw.nx;
    for (let i = 0; i < 6; i++) { const d = sw.d + 14 + (i % 3) * 9, o = (i - 2.5) * 8; const bx = pb[0] + sw.nx * d + tx_ * o, bz = pb[1] + sw.nz * d + tz_ * o; if (heightAt(bx, bz) < -0.5) lmBoat(g, 'fishboat', 8 + Math.random() * 3, bx, bz, Math.random() * 6.28, 0.25); } } }
}
async function initV150() {
  await loadLandmarkModels(); lmMats();
  for (const f of [buildJetty, () => buildPromenade('Marina Park'), buildGandhi, buildMoorings]) try { f(); } catch (e) { console.warn('landmark', e); }
  console.log('landmark sites:', LM.sites.length, 'boats:', LM.boats.length);
}
function tick150(dt) {
  if (!LM.sites.length) return; const cp = camera.position, t = performance.now() / 1000;
  for (const s of LM.sites) s.g.visible = Math.hypot(s.x - cp.x, s.z - cp.z) < 1400;
  for (const b of LM.boats) { if (!b.g.parent.visible) continue; b.g.position.y = 0.06 + Math.sin(t * 1.3 + b.ph) * b.amp; b.g.rotation.z = Math.sin(t * 0.9 + b.ph) * b.amp * 0.4; b.g.rotation.x = Math.cos(t * 1.1 + b.ph) * b.amp * 0.3; }
  if (LM.lampMat) { const k = night ? 2.2 : 0; if (LM.lampMat.emissiveIntensity !== k) LM.lampMat.emissiveIntensity = k; }
}

// ---------- v1.6.0: landmark missions ----------
// walkable pier, quay and dock; new on-foot steps (deliver / walkto / jog); five jobs at the landmarks:
// the last Havelock ferry, Light & Sound at the Cellular Jail, a Marina promenade run, petrol for the speedboats,
// and a garland for the Gandhi statue.

// ---- walkable decks over the water (oriented rectangles; y0 -> y1 along their length, null = keep ground height) ----
const DECKS = [];
function addDeck(cx, cz, ux, uz, hl, hw, y0, y1) { DECKS.push({ cx, cz, ux, uz, hl, hw, y0, y1: y1 === undefined ? y0 : y1 }); }
function deckAt(x, z) {
  for (const d of DECKS) { const dx = x - d.cx, dz = z - d.cz, u = dx * d.ux + dz * d.uz, v = -dx * d.uz + dz * d.ux;
    if (Math.abs(u) <= d.hl && Math.abs(v) <= d.hw) return d.y0 === null ? { y: null } : { y: d.y0 + (d.y1 - d.y0) * (u + d.hl) / (2 * d.hl) }; }
  return null;
}
const groundY = (x, z) => heightAt(x, z) + surfaceLift(x, z);
function initDecks() {
  const J = LM.jetty;
  if (J) { const { rx, rz, nx, nz, len, wid, top, sL, qLen, qW, yL, p } = J;
    addDeck(rx + nx * len / 2, rz + nz * len / 2, nx, nz, len / 2 + 0.5, wid / 2, top);
    addDeck(rx + nx * (len + 5), rz + nz * (len + 5), nx, nz, 7, 12.7, top);
    addDeck(p[0] + nx * (sL + qLen / 2), p[1] + nz * (sL + qLen / 2), nx, nz, qLen / 2, qW / 2 - 0.3, yL, top); }
  const K = LM.dock;
  if (K) { addDeck(K.rx + K.nx * 12, K.rz + K.nz * 12, K.nx, K.nz, 13, 1.4, 0.53); addDeck(K.rx - K.nx * 6, K.rz - K.nz * 6, K.nx, K.nz, 6, 1.6, null); }
  // the Marina promenade: one walkable slab per traced shore point, at the paving's height
  if (LM.promE) { const [nx, nz, tx_, tz_, W] = LM.promN; let run = [], best = [];
    LM.promE.forEach((e, i) => { if (!e) { run = []; return; } const Wp = (LM.promW && LM.promW[i]) || W, sx = e[0] - nx * 0.6, sz = e[1] - nz * 0.6, ix = e[0] - nx * Wp, iz = e[1] - nz * Wp, y = Math.max(heightAt(sx, sz), heightAt(ix, iz), 0.9) + 0.15;
      addDeck(e[0] - nx * (Wp + 0.6) / 2, e[1] - nz * (Wp + 0.6) / 2, tx_, tz_, 2.3, (Wp - 0.6) / 2 + 0.4, y); const q = [e[0] - nx * Math.min(3.5, Wp / 2), e[1] - nz * Math.min(3.5, Wp / 2)], last = run[run.length - 1];
      if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) > 6) run = []; run.push(q); if (run.length > best.length) best = run; });
    LM.prom = best; } // the run stays on the longest unbroken stretch
  if (window.__gandhi) { const [x, z] = window.__gandhi; D.landmarks.push(['Gandhi Statue', x, -z]); }
  // where Jetty Road and the Water Sports Complex road end (build_v170/add_roads.py)
  const P3 = (window.__places3 = window.__places3 || {});
  if (J) { const s = J.sL - 7; P3['Jetty Quay'] = [J.p[0] + J.nx * s, J.p[1] + J.nz * s]; }
  if (K) { let s = 8; while (s < 40 && (heightAt(K.rx - K.nx * s, K.rz - K.nz * s) < 0.6 || hitsBuilding(K.rx - K.nx * s, K.rz - K.nz * s, 3))) s += 2; P3['Water Sports Dock'] = [K.rx - K.nx * s, K.rz - K.nz * s]; }
  console.log('walkable decks:', DECKS.length);
}

// ---- things to carry ----
function itemMesh(item) {
  const std = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.7 }, o)), g = new THREE.Group();
  if (item === 'bag') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.25), std([0x8b2c3c, 0x2c5a8b, 0x4a6b2c][Math.floor(Math.random() * 3)])); b.castShadow = true; g.add(b); const h = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.016, 6, 12, Math.PI), std(0x111111)); h.position.y = 0.2; g.add(h); return g; }
  if (item === 'can') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.45, 0.18), std(0xd8a514, { metalness: 0.4 })); b.castShadow = true; g.add(b); const c = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.08, 8), std(0x222222)); c.position.set(0.1, 0.26, 0); g.add(c); return g; }
  if (item === 'garland') { const t = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.09, 8, 20), std(0xff8c1a, { emissive: 0x552200, roughness: 0.9 })); t.rotation.x = Math.PI / 2; t.castShadow = true; g.add(t); const t2 = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.05, 6, 20), std(0xfff2a0)); t2.rotation.x = Math.PI / 2; t2.position.y = 0.06; g.add(t2); return g; }
  return crateMesh(item);
}
function markAt(p, label, color = '#ffd23f') { const g = new THREE.Group(); g.position.set(p[0], groundY(p[0], p[1]) + 0.3, p[1]); scene.add(g); addLabel(g, label, color); return g; }
function dropMark(S, g) { scene.remove(g); removeLabelOf(g); const i = S.marks.indexOf(g); if (i >= 0) S.marks.splice(i, 1); }
const rearOf = () => [car.x - Math.sin(car.heading) * 1.5, car.z - Math.cos(car.heading) * 1.5];
const MS3 = { pre: null, preItems: [], junk: [], sail: null };

// ---- per-frame logic for the new step kinds (called from stepKinds) ----
function kind3(st, dt) {
  if (!MS.cur || MS.cur.st !== st) { MS.cur = { st, t: 0, marks: [], crates: [] }; begin3(st, MS.cur); }
  const S = MS.cur; S.t += dt; const me = [VIEWP.x, VIEWP.z], dist = (p) => Math.hypot(p[0] - me[0], p[1] - me[1]); let prompt = null;
  if (st.kind === 'walkto') {
    setTargetIfChanged(S.at, 'job');
    if (!PL.onFoot) prompt = '<kbd>F</kbd> Get out and walk over';
    else if (dist(S.at) < 2.6) { prompt = `<kbd>E</kbd> ${st.act}`; if (keys.KeyE) { keys.KeyE = false; if (st.cost) { HS.cash = Math.max(0, HS.cash - st.cost); sndCash(); } if (st.toast) toast(st.toast, 3); if (st.fx) st.fx(S); done3(S); return null; } }
    else prompt = st.hint || null;
  } else if (st.kind === 'deliver') {
    const src = S.fromAuto ? rearOf() : S.from;
    st.text = `${st.label} (${S.done}/${S.n})`;
    if (!PL.onFoot) { prompt = '<kbd>F</kbd> Get out of the auto'; setTargetIfChanged(S.to, 'job'); }
    else if (!PL.carry) {
      setTargetIfChanged(src, 'job');
      if (dist(src) < 2.3) { prompt = `<kbd>E</kbd> Pick up ${st.all && S.n > 1 ? 'all the ' + st.item + 's' : 'the ' + st.item}`; if (keys.KeyE) { keys.KeyE = false; const take = st.all ? S.items.slice(S.done) : [S.items[S.done]]; if (take[0]) { const b = new THREE.Group(); b.userData.light = !!st.light; take.forEach((it, k) => { it.parent && it.parent.remove(it); b.add(it); it.position.set(k ? 0.32 : -0.05, k ? -0.35 : 0, 0); it.rotation.set(0, 0, 0); }); PL.ch.g.add(b); b.position.set(0, 1.05, 0.42); PL.carry = b; sndTone([[330, 0, 0.06]], 0.06); } } }
      else prompt = S.fromAuto ? 'Go to the back of your auto' : `Go to the ${st.fromName || 'pile'}`;
    } else {
      setTargetIfChanged(S.to, 'job');
      if (dist(S.to) < 2.6) { prompt = `<kbd>E</kbd> ${st.put || 'Put it down'}`; if (keys.KeyE) { keys.KeyE = false; const b = PL.carry; PL.carry = null; PL.ch.g.remove(b);
        for (const it of b.children.slice()) { b.remove(it); it.rotation.set(0, 0, 0);
          if (S.toAuto) { auto.add(it); it.position.set((S.done % 2) * 0.5 - 0.25, 0.75, -0.75); MS3.preItems.push(it); }
          else { scene.add(it); const k = S.done, ox = (k % 3 - 1) * 0.6, oz = Math.floor(k / 3) * 0.5; it.position.set(S.to[0] + ox, groundY(S.to[0], S.to[1]) + 0.22, S.to[1] + oz); MS3.junk.push(it); }
          S.done++; }
        sndTone([[262, 0, 0.08]], 0.08);
        if (S.done >= S.n) { if (st.fx) st.fx(S); done3(S); return null; } } }
      else prompt = st.light ? `Run! <kbd>Shift</kbd> to sprint with the ${st.item}${PL.carry.children.length > 1 ? 's' : ''}` : `Carrying the ${st.item} (${S.done + 1}/${S.n}) — no running!`;
    }
  } else if (st.kind === 'jog') {
    if (!PL.onFoot) { prompt = '<kbd>F</kbd> Get out — Tiger is already stretching!'; setTargetIfChanged(S.cps[0], 'job'); return prompt; }
    if (!S.go) { S.go = true; S.left = S.limit; toast(`🏃 GO! ${S.cps.length} checkpoints, ${Math.round(S.limit)} seconds`, 2.5); sndTone([[1200, 0, 0.25]], 0.12, 'square'); }
    S.left -= dt; const cp = S.cps[S.i]; setTargetIfChanged(cp, 'job'); beacon.visible = beaconRing.visible = false; // the rings mark the way
    S.rings.forEach((r, i) => { r.visible = i >= S.i; r.material.color.setHex(i === S.i ? 0xffd23f : 0x4fc3ff); r.rotation.z += dt; });
    if (dist(cp) < 3.2) { S.i++; sndTone([[880 + S.i * 60, 0, 0.08]], 0.08); if (S.i >= S.cps.length) { toast(`🏁 Finished with ${Math.ceil(S.left)} s to spare!`, 3); done3(S); return null; } }
    if (S.left <= 0) { cleanup3(S); failMission('Too slow! Tiger ran it faster, carrying his chappals.'); return null; }
    st.text = `Run the Marina promenade: checkpoint ${S.i + 1}/${S.cps.length}`;
    prompt = `⏱ ${Math.ceil(S.left)} s · ${PL.stamina < 15 ? '😮‍💨 out of breath — walk a few steps' : 'hold <kbd>Shift</kbd> to sprint'}${PL.chai > 0 ? ' · ☕ chai power' : ''}`;
  }
  return prompt;
}
function begin3(st, S) {
  if (st.kind === 'walkto') { S.at = st.at(); S.marks.push(markAt(S.at, st.label, st.color)); if (st.prop) { const g = st.prop(S.at); scene.add(g); S.marks.push(g); } }
  if (st.kind === 'deliver') {
    S.n = st.n; S.done = 0; S.to = st.to === 'auto' ? null : st.to(); S.toAuto = st.to === 'auto'; S.fromAuto = !st.from; S.items = [];
    if (S.toAuto) S.to = rearOf();
    if (S.fromAuto) { // what is loaded in the auto (preloaded with the job, or fetched earlier)
      S.items = MS3.preItems.filter((it) => it.userData.item === st.item); MS3.preItems = MS3.preItems.filter((it) => it.userData.item !== st.item);
      while (S.items.length < st.n) { const it = itemMesh(st.item); it.userData.item = st.item; auto.add(it); it.position.set((S.items.length % 2) * 0.5 - 0.25, 0.75, -0.75); S.items.push(it); }
    } else { S.from = st.from(); if (st.stall) { const g = st.stall(S.from); scene.add(g); S.marks.push(g); }
      for (let k = 0; k < st.n; k++) { const it = itemMesh(st.item); it.userData.item = st.item; it.position.set(S.from[0] + (k % 2) * 0.5, groundY(S.from[0], S.from[1]) + (st.stall ? 0.95 : 0.2), S.from[1]); scene.add(it); S.items.push(it); } }
    S.crates.push(...S.items); // removed if the job fails
    if (!S.toAuto) S.marks.push(markAt(S.to, st.toLabel || '📦 Here', '#ffd23f'));
  }
  if (st.kind === 'jog') {
    const P = LM.prom || []; let pts = P.length > 4 ? P : [];
    if (!pts.length) { const c = lm('Marina Park'); for (let k = 0; k < 6; k++) pts.push(walkSpotNear(c[0], c[1], 20, 60)); }
    // from the nearest point of the promenade out to its far end, and back
    let i0 = 0, bd = 1e9; pts.forEach((q, i) => { const d = Math.hypot(q[0] - PL.x, q[1] - PL.z); if (d < bd) { bd = d; i0 = i; } });
    pts = i0 < pts.length / 2 ? pts.slice(i0) : pts.slice(0, i0 + 1).reverse(); // from the nearest point to the far end
    const step = Math.max(1, Math.floor(pts.length / 5)), out = []; for (let i = 0; i < pts.length; i += step) out.push(pts[i]); if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
    S.cps = out.concat(out.slice(0, -1).reverse()); S.i = 0; S.go = false;
    let L = Math.hypot(S.cps[0][0] - PL.x, S.cps[0][1] - PL.z); for (let i = 1; i < S.cps.length; i++) L += Math.hypot(S.cps[i][0] - S.cps[i - 1][0], S.cps[i][1] - S.cps[i - 1][1]);
    S.limit = L / 2.4 + 15; // ~2.4 m/s sprinting on plain stamina, ~4 m/s with a chai
    S.rings = S.cps.map((p, i) => { const r = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.12, 8, 28), new THREE.MeshBasicMaterial({ color: 0x4fc3ff, fog: false })); r.position.set(p[0], groundY(p[0], p[1]) + 1.7, p[1]); r.rotation.y = i < S.cps.length - 1 ? Math.atan2(S.cps[i + 1][0] - p[0], S.cps[i + 1][1] - p[1]) : 0; scene.add(r); S.marks.push(r); return r; });
  }
}
function cleanup3(S) { for (const g of S.marks) { scene.remove(g); removeLabelOf(g); } S.marks = []; }
function done3(S) { cleanup3(S); S.crates = []; stepDone(); }
function tick160(dt) {
  // cargo that comes loaded with the job
  if (HS.state === 'mission' && HS.m && HS.m.preload && MS3.pre !== HS.m) { MS3.pre = HS.m; const [item, n] = HS.m.preload;
    for (let k = 0; k < n; k++) { const it = itemMesh(item); it.userData.item = item; auto.add(it); it.position.set((k % 2) * 0.5 - 0.25, 0.75 + Math.floor(k / 2) * 0.3, -0.75); MS3.preItems.push(it); } }
  if (HS.state !== 'mission') { MS3.pre = null; for (const it of MS3.preItems) it.parent && it.parent.remove(it); MS3.preItems = [];
    MS3.junk = MS3.junk.filter((it) => { if (Math.hypot(it.position.x - VIEWP.x, it.position.z - VIEWP.z) > 80) { it.parent && it.parent.remove(it); return false; } return true; }); }
  // the ferry casts off, sails out and comes back for the next run
  const F = MS3.sail, J = LM.jetty;
  if (F && J && J.ferry) { F.t += dt; const f = J.ferry, v = Math.min(6, F.t * 0.25), out = F.t < 70;
    if (out) { F.d += v * dt; f.position.x = F.home[0] + J.nx * F.d + J.tx * Math.min(25, F.d * 0.25); f.position.z = F.home[1] + J.nz * F.d + J.tz * Math.min(25, F.d * 0.25); f.visible = F.d < 600; }
    else if (F.t > 180) { f.position.x = F.home[0]; f.position.z = F.home[1]; f.visible = true; MS3.sail = null; } }
}
function sailFerry() { const J = LM.jetty; if (!J || !J.ferry || MS3.sail) return; MS3.sail = { t: 0, d: 0, home: [J.ferry.position.x, J.ferry.position.z] }; hornFerry(); }
function hornFerry() { sndTone([[146, 0, 1.6], [110, 0.05, 1.6]], 0.18, 'sawtooth'); setTimeout(() => sndTone([[146, 0, 1.2], [110, 0.05, 1.2]], 0.16, 'sawtooth'), 2000); }
// a marigold garland laid at the foot of the statue (stays once the job is done)
function placeWreath() {
  if (!window.__gandhi || MS3.wreath) return; const [x, z] = window.__gandhi, a = LM.gandhiFace || 0, px = x + Math.cos(a) * 2.6, pz = z + Math.sin(a) * 2.6;
  const g = itemMesh('garland'); g.scale.setScalar(1.2); g.rotation.set(-1.2, Math.atan2(Math.cos(a), Math.sin(a)), 0, 'YXZ'); g.position.set(px, heightAt(x, z) + 0.95, pz); scene.add(g); MS3.wreath = g;
}
function flowerStall(p) {
  const g = new THREE.Group(); g.position.set(p[0], groundY(p[0], p[1]), p[1]);
  const t = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.85, 0.9), new THREE.MeshStandardMaterial({ color: 0x6a4a2c, roughness: 0.9 })); t.position.y = 0.42; t.castShadow = true; g.add(t);
  for (let k = 0; k < 6; k++) { const f = itemMesh('garland'); f.scale.setScalar(0.6); f.position.set(-0.55 + (k % 3) * 0.55, 0.9 + Math.floor(k / 3) * 0.1, -0.2 + Math.floor(k / 3) * 0.3); g.add(f); }
  const um = new THREE.Mesh(new THREE.ConeGeometry(1.4, 0.6, 12, 1, true), new THREE.MeshStandardMaterial({ color: 0xd84a2c, side: THREE.DoubleSide })); um.position.y = 2.3; g.add(um);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.1, 6), new THREE.MeshStandardMaterial({ color: 0x333333 })); pole.position.y = 1.05; g.add(pole);
  const seller = makePerson2(0xe0a030); seller.position.set(0, 0, -0.9); seller.rotation.y = 0; g.add(seller); return g;
}
function ticketKiosk(p) {
  const g = new THREE.Group(); g.position.set(p[0], groundY(p[0], p[1]), p[1]);
  const b = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 1.6), new THREE.MeshStandardMaterial({ color: 0x8e3b2a, roughness: 0.8 })); b.position.set(0, 1.2, -1.4); b.castShadow = true; g.add(b);
  const w = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffc070, emissiveIntensity: 0.8 })); w.position.set(0, 1.4, -0.59); g.add(w); return g;
}

// ---- Chapter 3: jobs at the landmarks ----
const jetty = (f) => () => { const J = LM.jetty; if (!J) return walkSpotNear(...(lm('Aberdeen Jetty') || [car.x, car.z]), 10, 30); return f(J); };
const C3 = [
  { id: 'l1', after: 'n1', title: 'Aakhri Ferry', sub: 'Get Mausi\'s bags onto the last Havelock ferry', giver: 'pinky', pay: 800, pace: 8, extraTime: 70, endAt: 'Aberdeen Jetty',
    intro: [['Pinky', 'Bhaiya, disaster! Mausi is already on the last ferry to Havelock — and her two bags are still with me!'], ['Pinky', 'The ferry leaves Aberdeen Jetty any minute. Drive fast, then run the bags down the pier to the gangway!']],
    steps: [{ go: 'Jetty Quay', text: 'Race to Aberdeen Jetty', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' },
      { kind: 'deliver', item: 'bag', n: 2, all: true, light: true, label: 'Run the bags down the pier to the ferry', toLabel: '⛴️ Gangway', put: 'Hand the bag to the crew', to: jetty((J) => [J.rx + J.nx * (J.len + 5) + J.tx * 11.5, J.rz + J.nz * (J.len + 5) + J.tz * 11.5]), fx: () => { for (const it of MS3.junk.splice(-2)) it.parent && it.parent.remove(it); setTimeout(sailFerry, 1500); } }],
    outro: [['Pinky', 'Look — Mausi is waving from the top deck! You did it, bhaiya!'], ['Pinky', 'She says next time she is taking your auto all the way to Havelock. Ha!']] },
  { id: 'l2', after: 'n3', title: 'Petrol Ki Naav', sub: 'Fuel for the speedboats', giver: 'shankar_mama', pay: 750, noTimer: true, cargo: 'Petrol cans (drive smooth, no spills)', preload: ['can', 3], endAt: 'Rajiv Gandhi Water Sports Complex',
    intro: [['Shankar Mama', 'My nephew runs the speedboats at the Water Sports Complex. Their petrol delivery did not come.'], ['Shankar Mama', 'Three cans are in your auto. Gently, beta — petrol and potholes are not friends. Then carry them out to the dock.']],
    steps: [{ go: 'Water Sports Dock', text: 'Drive the petrol to the Water Sports Complex', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' },
      { kind: 'deliver', item: 'can', n: 3, label: 'Carry the petrol cans out to the boat dock', toLabel: '🚤 Boat dock', put: 'Hand the can to the boatman', to: () => { const K = LM.dock; return K ? [K.rx + K.nx * 18, K.rz + K.nz * 18] : walkSpotNear(...lm('Rajiv Gandhi Water Sports Complex'), 10, 40); } }],
    outro: [['Shankar Mama', 'Vroom! Listen to those boats go. My nephew says your first ride is free.']] },
  { id: 'l3', after: 'n5', title: 'Marina Daud', sub: 'Race Tiger along the Marina promenade', giver: 'tiger', pay: 900, noTimer: true, endAt: 'Marina Park',
    intro: [['Tiger', 'Auto-wala, you sit all day. Bet you cannot run the Marina promenade and back before I finish my bhutta.'], ['Tip', 'Sprint with Shift but watch your stamina. A cutting chai at Marina Cafe (E, ₹10) makes it last much longer!']],
    steps: [{ go: 'Marina Park', text: 'Drive Tiger to Marina Park', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' }, { kind: 'jog', text: 'Run the Marina promenade' }],
    outro: [['Tiger', 'Hah! Not bad for a man who lives on samosas. Fine, the bet is yours.']] },
  { id: 'l4', after: 'n6', title: 'Light & Sound', sub: 'The evening show at the Cellular Jail', giver: 'vicky', pay: 850, night: true, pace: 7, extraTime: 120, endAt: 'Cellular Jail',
    intro: [['Vicky', 'My cousins from Kolkata are here only one night and they want the Light and Sound show at the Cellular Jail.'], ['Vicky', 'Get us there, grab the tickets from the counter, and walk them to the gate before the show starts.']],
    steps: [{ go: 'Cellular Jail', text: 'Drive to the Cellular Jail', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' },
      { kind: 'walkto', text: 'Buy show tickets at the counter', label: '🎟️ Ticket counter', act: 'Buy 4 tickets (₹ on Vicky)', toast: '🎟️ Four tickets for the 7 pm Hindi show', at: () => { const p = spotAt('Cellular Jail'); return walkSpotNear(p[0], p[1], 5, 12); }, prop: ticketKiosk },
      { kind: 'walkto', text: 'Show the cousins in at the gate', label: '🚪 Jail gate', act: 'Show the tickets at the gate', at: () => { const p = spotAt('Cellular Jail'), c = lm('Cellular Jail'), d = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1; return walkSpotNear(p[0] + (c[0] - p[0]) / d * 10, p[1] + (c[1] - p[1]) / d * 10, 0, 6); },
        fx: () => { const L = ['🔦 The lights dim over the old prison…', '🌳 "I am the peepal tree. I have seen it all…"', '🇮🇳 The story of the freedom fighters fills the courtyard.']; L.forEach((t, i) => setTimeout(() => toast(t, 3.5), 2500 + i * 4000)); } }],
    outro: [['Vicky', 'They are crying and clapping at the same time. Thank you — that was the best night of their trip.']] },
  { id: 'l5', after: 'n7', title: 'Bapu Ko Phool', sub: 'A garland for the Gandhi statue', giver: 'businessman', pay: 1200, pace: 7, extraTime: 120, endAt: 'Gandhi Statue',
    intro: [['Mr. Menon', 'Back from Chennai, and now I am chief guest at the Gandhi statue ceremony — and I forgot the garland!'], ['Mr. Menon', 'The flower seller in Aberdeen Bazaar makes the best marigold malas. Then to the statue, quickly!']],
    steps: [{ go: 'Aberdeen Bazaar', text: 'Drive to the flower seller in Aberdeen Bazaar', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' },
      { kind: 'deliver', item: 'garland', n: 1, light: true, label: 'Buy a marigold garland and bring it to the auto', fromName: 'flower stall', from: () => { const p = spotAt('Aberdeen Bazaar'); return walkSpotNear(p[0], p[1], 6, 14); }, stall: flowerStall, to: 'auto', put: 'Put the garland in the auto' },
      { kind: 'enter', text: 'Get back in the auto (F)' }, { go: 'Gandhi Statue', text: 'Drive to the Gandhi statue', hold: 1 }, { kind: 'exit', text: 'Get out of the auto (F)' },
      { kind: 'deliver', item: 'garland', n: 1, light: true, label: 'Lay the garland at the statue', toLabel: '🌼 Gandhi statue', put: 'Lay the garland', to: () => { const [x, z] = window.__gandhi || lm('Aberdeen Bazaar'), a = LM.gandhiFace || 0; return [x + Math.cos(a) * 3.9, z + Math.sin(a) * 3.9]; }, fx: () => { for (const it of MS3.junk.splice(-1)) it.parent && it.parent.remove(it); placeWreath(); } }],
    outro: [['Mr. Menon', 'Just in time for the speech. Bapu would be pleased — and so is my wallet. Here!']] },
];
function addChapter3() {
  for (const m of C3) { const i = MISSIONS.findIndex((q) => q.id === m.after); if (!MISSIONS.find((q) => q.id === m.id)) MISSIONS.splice(i < 0 ? MISSIONS.length : i + 1, 0, m); }
  if (HS.done.includes('l5')) placeWreath();
  placeCast();
}
async function initV160() { initDecks(); addChapter3(); console.log('chapter 3 landmark jobs added:', C3.length, 'of', MISSIONS.length); }

// ---------- v1.8.0: night and rain ----------
// night: warm pools of light under every street lamp, a few real lamp lights near you, the auto's headlight beam on the road,
//        moon and stars. rain: passing monsoon showers that build and fade, roads and footpaths that get wet and dry out,
//        puddles, splashes, slanted rain, lightning and thunder, louder rain on the auto's roof, longer braking.
const WX = (window.__wx = { int: 0, target: 0, wet: 0, next: 150 + Math.random() * 150, hold: 0, forced: false, flash: 0, boltT: 12, upd: 0, ready: false });
const glowTex = (w, h, inner) => canvasTex(w, h, (g) => { const r = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); r.addColorStop(0, inner); r.addColorStop(0.35, 'rgba(255,190,110,0.35)'); r.addColorStop(1, 'rgba(255,170,90,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); });
const NX = (window.__nx = {});
function initV180() {
  // --- lamp light pools (one instanced draw) ---
  const heads = []; scene.traverse((o) => { if (o.isInstancedMesh && o.material === lampHeadMat) heads.push(o); });
  const m4 = new THREE.Matrix4(), v = new THREE.Vector3(), lamps = [];
  for (const im of heads) for (let i = 0; i < im.count; i++) { im.getMatrixAt(i, m4); v.setFromMatrixPosition(m4); lamps.push([v.x, v.z]); }
  const poolMat = new THREE.MeshBasicMaterial({ map: glowTex(128, 128, 'rgba(255,214,150,0.9)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -4, opacity: 0 });
  const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
  const pools = new THREE.InstancedMesh(pg, poolMat, Math.max(1, lamps.length)), dm = new THREE.Object3D(); NX.lampXYZ = [];
  lamps.forEach(([x, z], i) => {
    // pull the pool from the pole towards the road it lights
    const nr = nearestRoad(x, z); let cx = x, cz = z;
    if (nr.road) { let bx = x, bz = z, bd = 1e9; const P = nr.road.p; for (let s = 0; s < P.length - 1; s++) { const [ax, az] = P[s], [ex, ez] = P[s + 1], dx = ex - ax, dz = ez - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L)), qx = ax + dx * t, qz = az + dz * t, d = Math.hypot(qx - x, qz - z); if (d < bd) { bd = d; bx = qx; bz = qz; } }
      const k = Math.min(1, 2.6 / (bd || 1)); cx = x + (bx - x) * k; cz = z + (bz - z) * k; }
    let y = -1e9; for (const [ox, oz] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) y = Math.max(y, heightAt(cx + ox, cz + oz)); y += 0.32;
    dm.position.set(cx, y, cz); dm.scale.set(15, 1, 15); dm.updateMatrix(); pools.setMatrixAt(i, dm.matrix); NX.lampXYZ.push([x, heightAt(x, z) + 6.6, z]);
  });
  pools.frustumCulled = false; pools.renderOrder = 2; pools.visible = false; scene.add(pools); NX.pools = pools;
  // a handful of real lights that follow you from lamp to lamp (lit walls, cars and people nearby)
  NX.lights = []; for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffd29a, 0, 22, 2); l.position.set(0, -100, 0); scene.add(l); NX.lights.push(l); }
  // --- the auto's headlight beam on the road ---
  NX.beam = new THREE.Mesh(pg.clone(), new THREE.MeshBasicMaterial({ map: glowTex(128, 128, 'rgba(255,245,220,0.95)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, polygonOffset: true, polygonOffsetFactor: -4, opacity: 0 }));
  NX.beam.scale.set(6, 1, 13); NX.beam.renderOrder = 2; scene.add(NX.beam);
  // --- moon and stars ---
  const sp = new Float32Array(2400 * 3); for (let i = 0; i < 2400; i++) { const a = Math.random() * 6.283, e = Math.asin(0.05 + Math.random() * 0.95), r = 2600; sp.set([Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r], i * 3); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  NX.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85, depthWrite: false }));
  NX.moon = new THREE.Group(); const moon = new THREE.Mesh(new THREE.SphereGeometry(42, 24, 16), new THREE.MeshBasicMaterial({ color: 0xf3efe2, fog: false })); NX.moon.add(moon);
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex(128, 128, 'rgba(220,230,255,0.55)'), color: 0xbfd0ff, fog: false, depthWrite: false, blending: THREE.AdditiveBlending, transparent: true })); halo.scale.setScalar(420); NX.moon.add(halo);
  NX.moonDir = new THREE.Vector3(-0.55, 0.42, -0.72).normalize(); NX.sky = new THREE.Group(); NX.sky.add(NX.stars, NX.moon); NX.moon.position.copy(NX.moonDir).multiplyScalar(2450); NX.sky.visible = false; NX.sky.renderOrder = -1; scene.add(NX.sky);
  // --- rain: slanted streaks, splashes, puddles, lightning ---
  for (let i = 0; i < rainN; i++) { rainPos[i * 6 + 3] = rainPos[i * 6] + 0.16; rainPos[i * 6 + 5] = rainPos[i * 6 + 2] + 0.08; } rainGeo.attributes.position.needsUpdate = true;
  const ring = new THREE.RingGeometry(0.075, 0.095, 14); ring.rotateX(-Math.PI / 2);
  NX.splash = new THREE.InstancedMesh(ring, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5, fog: true }), 260);
  NX.splash.instanceMatrix.setUsage(THREE.DynamicDrawUsage); NX.splash.setColorAt(0, new THREE.Color(0)); NX.splash.frustumCulled = false; NX.splash.visible = false; scene.add(NX.splash);
  NX.sp = Array.from({ length: 260 }, () => ({ x: 0, y: -100, z: 0, t: Math.random() * 0.4 }));
  const pud = []; for (const r of roads) { if (r.w < 6 || r.p.length < 2) continue; let acc = Math.random() * 40;
    for (let s = 0; s < r.p.length - 1; s++) { const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az);
      for (; acc < L; acc += 12 + Math.random() * 22) { const t = acc / L, off = (Math.random() - 0.5) * (r.w - 2), nx = -(bz - az) / L, nz = (bx - ax) / L, x = ax + (bx - ax) * t + nx * off, z = az + (bz - az) * t + nz * off;
        if (Math.abs(heightAt(x + 1.5, z) - heightAt(x - 1.5, z)) > 0.4 || Math.abs(heightAt(x, z + 1.5) - heightAt(x, z - 1.5)) > 0.4) continue; pud.push([x, z, Math.atan2(bx - ax, bz - az)]); }
      acc -= L; } }
  const cg = new THREE.CircleGeometry(1, 20); cg.rotateX(-Math.PI / 2);
  NX.puddles = new THREE.InstancedMesh(cg, new THREE.MeshStandardMaterial({ color: 0x8a9298, roughness: 0.06, metalness: 1, envMapIntensity: 1.1, alphaMap: canvasTex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 4, 32, 32, 32); r.addColorStop(0, '#fff'); r.addColorStop(0.55, '#ddd'); r.addColorStop(1, '#000'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }), transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), Math.max(1, pud.length));
  const up = new THREE.Vector3(0, 1, 0), nrm = new THREE.Vector3(), qa = new THREE.Quaternion(), qt = new THREE.Quaternion();
  pud.forEach(([x, z, a], i) => { nrm.set(-(heightAt(x + 1, z) - heightAt(x - 1, z)) / 2, 1, -(heightAt(x, z + 1) - heightAt(x, z - 1)) / 2).normalize(); // lie flat on the road's slope
    qt.setFromUnitVectors(up, nrm); qa.setFromAxisAngle(up, a); dm.quaternion.copy(qt).multiply(qa); dm.position.set(x, heightAt(x, z) + 0.31, z); dm.scale.set(0.9 + Math.random() * 1.6, 1, 1.4 + Math.random() * 2.6); dm.updateMatrix(); NX.puddles.setMatrixAt(i, dm.matrix); });
  NX.puddles.visible = false; NX.puddles.frustumCulled = false; NX.puddles.receiveShadow = true; scene.add(NX.puddles);
  NX.flash = new THREE.AmbientLight(0xdfe6ff, 0); scene.add(NX.flash);
  scene.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'Sidewalk') NX.sidewalk = o.material; });
  // R now starts or stops a shower (and holds the weather for a while)
  window.__rainKey = () => { WX.target = WX.int > 0.12 ? 0 : 0.85; WX.hold = 240; if (WX.target === 0) WX.int = Math.min(WX.int, 0.11); else WX.int = Math.max(WX.int, 0.3); toast(WX.target ? '🌧️ Rain' : '🌤️ The rain stops', 1.5); };
  WX.ready = true; console.log('night & rain: lamp pools', lamps.length, 'puddles', pud.length);
}
// roads and footpaths darken and shine as they get wet, and dry out slowly
function wetRoad() {
  const W = window.__wx ? window.__wx.wet : 0;
  // while dry, remember the road's own colour (the photo-asphalt tone); while wet, darken from it
  for (const [m, dark, gloss] of [[roadMat, 0.55, 0.68], [(window.__nx || {}).sidewalk, 0.35, 0.5]]) { if (!m) continue; const ud = m.userData;
    if (W <= 0 || !ud.dry) { ud.dry = m.color.clone(); if (W <= 0) { if (ud.wetted) { m.roughness = 0.95; m.metalness = 0; ud.wetted = false; } continue; } }
    m.color.copy(ud.dry).multiplyScalar(1 - dark * W); m.roughness = 0.95 - gloss * W; m.metalness = m === roadMat ? 0.3 * W : 0; ud.wetted = true; }
}
function thunder(close) {
  if (!SND.ctx) return; const v = 1, d = close ? 0.35 : 1 + Math.random() * 2.5;
  setTimeout(() => { if (close) sndNoise(0.22 * v, 0.5, 1800); sndNoise(0.3 * v, 3.2, 130); setTimeout(() => sndNoise(0.18 * v, 2.2, 90), 400); }, d * 1000);
}
function tick180(dt) {
  if (!WX.ready) return; const cp = camera.position, now = performance.now() / 1000;
  // --- weather: showers come and go; rain jobs are always wet ---
  const forced = !!(HS.state === 'mission' && HS.m && HS.m.rain);
  if (forced) { WX.target = 1; WX.int = Math.max(WX.int, 0.6); } else if (WX.forced) { WX.target = 0; WX.hold = 60; }
  WX.forced = forced; WX.hold -= dt;
  if (!forced && WX.hold <= 0 && !RZ.title) { WX.next -= dt; if (WX.next <= 0) {
    if (WX.target > 0) { WX.target = 0; WX.next = 150 + Math.random() * 240; } // the shower passes
    else if (Math.random() < 0.55) { WX.target = 0.45 + Math.random() * 0.55; WX.next = 50 + Math.random() * 110; } // a monsoon shower rolls in
    else WX.next = 90 + Math.random() * 120; } }
  WX.int += Math.max(-0.05 * dt, Math.min(0.07 * dt, WX.target - WX.int));
  WX.wet = Math.max(0, Math.min(1, WX.wet + (WX.int > 0.12 ? 0.05 * WX.int : -0.011) * dt));
  const want = WX.int > 0.12; if (want !== raining) { raining = want; rain.visible = want; applyAtmos(); }
  // rain streak density and fog follow the strength of the shower
  if (raining) { rainGeo.setDrawRange(0, Math.floor(rainN * Math.min(1, 0.25 + WX.int)) * 2); rain.material.opacity = 0.18 + 0.4 * WX.int;
    scene.fog.near = 250 - 210 * WX.int; scene.fog.far = 2200 - 1600 * WX.int; }
  WX.upd -= dt; if (WX.upd <= 0) { WX.upd = 0.4; wetRoad(); }
  // a monsoon sky by day: grey, dim and soft-shadowed while it pours
  if (WX.int > 0.01 && !night) { const k = WX.int; scene.backgroundIntensity = 1.3 - 1.0 * k; scene.backgroundBlurriness = 0.35 * k; scene.fog.color.lerp(NX.grey || (NX.grey = new THREE.Color(0x868e94)), Math.min(1, k * 1.2));
    if (window.__sunBase) sun.intensity = Math.min(sun.intensity, window.__sunBase * (1 - 0.6 * k)); }
  // --- lightning in heavy rain ---
  WX.boltT -= dt; if (raining && WX.int > 0.6 && WX.boltT <= 0) { WX.boltT = 9 + Math.random() * 22; WX.flash = 1; thunder(Math.random() < 0.25); }
  if (WX.flash > 0) { WX.flash = Math.max(0, WX.flash - dt * 3.2); const f = WX.flash > 0.55 || (WX.flash > 0.2 && WX.flash < 0.32) ? WX.flash : 0; NX.flash.intensity = f * (night ? 5 : 2.5); } else if (NX.flash.intensity) NX.flash.intensity = 0;
  // --- splashes around you ---
  NX.splash.visible = raining; if (raining) { const n = Math.floor(260 * Math.min(1, WX.int + 0.2)), c = new THREE.Color(), m = new THREE.Matrix4();
    for (let i = 0; i < 260; i++) { const s = NX.sp[i]; s.t += dt;
      if (s.t > 0.38) { s.t = 0; if (i >= n) { s.y = -100; } else { const a = Math.random() * 6.283, r = 2 + Math.sqrt(Math.random()) * 24; s.x = cp.x + Math.cos(a) * r; s.z = cp.z + Math.sin(a) * r; const h = heightAt(s.x, s.z); s.y = h < 0.06 ? 0.1 : h + (onAnyRoad(s.x, s.z, 1.8) ? 0.3 : 0.06); } }
      const k = s.t / 0.38, sc = 0.6 + k * 2.2; m.makeScale(sc, 1, sc); m.setPosition(s.x, s.y, s.z); NX.splash.setMatrixAt(i, m); c.setScalar((1 - k) * (1 - k) * (night ? 0.45 : 0.3)); NX.splash.setColorAt(i, c); }
    NX.splash.instanceMatrix.needsUpdate = true; NX.splash.instanceColor.needsUpdate = true; }
  NX.puddles.visible = WX.wet > 0.03; NX.puddles.material.opacity = 0.85 * Math.min(1, WX.wet * 1.4);
  // --- night lights ---
  const nk = night ? 1 : 0; NX.pools.visible = night; NX.pools.material.opacity = 0.85 + 0.4 * WX.wet; // wet tarmac throws the light further
  NX.lampT = (NX.lampT || 0) - dt; if (NX.lampT <= 0) { NX.lampT = 0.5; const near = NX.lampXYZ.map((p) => [Math.hypot(p[0] - cp.x, p[2] - cp.z), p]).sort((a, b) => a[0] - b[0]).slice(0, NX.lights.length);
    NX.lights.forEach((l, i) => { const q = near[i]; if (q && night) { l.position.set(q[1][0], q[1][1], q[1][2]); l.intensity = 22; } else l.intensity = 0; }); }
  const beamOn = night && !PL.onFoot; NX.beam.visible = beamOn;
  if (beamOn) { const fx = Math.sin(car.heading), fz = Math.cos(car.heading), bx = car.x + fx * 8.5, bz = car.z + fz * 8.5; NX.beam.position.set(bx, Math.max(heightAt(bx, bz), heightAt(car.x, car.z)) + 0.34, bz); NX.beam.rotation.y = car.heading; NX.beam.material.opacity = 0.55 + 0.3 * WX.wet; }
  NX.sky.visible = night && WX.int < 0.3; if (NX.sky.visible) { NX.sky.position.copy(cp); NX.stars.material.opacity = 0.85 * (1 - WX.int / 0.3); }
  if (water && water.material.uniforms.distortionScale) { const u = water.material.uniforms.distortionScale; if (NX.dist0 === undefined) NX.dist0 = u.value; u.value = NX.dist0 * (1 + 1.5 * WX.int); }
}

// ---------- v1.9.0: level hill roads, walkers face where they walk ----------
// Roads used to be laid edge by edge onto the hillside, so on a slope they leaned sideways and everything on them rolled.
// Now every road has a graded surface: level from kerb to kerb (at the height of its uphill side), sloping only along its
// length. heightAt() returns that surface on roads and footpaths, so the road mesh, footpaths, lamps, cars, traffic and
// walkers all sit on it; a retaining wall fills the gap where the downhill side stands above the ground.
const GRADE = (window.__grade = { on: false, cell: 16, grid: new Map(), n: 0 });
const GFOOT = ['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'track'];
// how wide the level strip is: the carriageway plus its footpaths (same rule as buildSidewalks), or just the path
function gradeHalfWidth(r) {
  if (r.aero) return r.w / 2 + 1;
  if (GFOOT.includes(r.k)) return r.w / 2 + 0.3;
  const town = r.p.some(([x, z]) => Math.hypot(x - GRADE.centre[0], z - GRADE.centre[1]) < 1100);
  const sw = ['trunk', 'primary', 'secondary', 'tertiary'].includes(r.k) || ((r.k === 'residential' || r.k === 'unclassified') && town);
  return r.w / 2 + (sw ? 2.15 : 0.35);
}
function buildGrade() {
  const t0 = performance.now(); GRADE.centre = lm('Aberdeen Bazaar') || [0, 0]; const C = GRADE.cell;
  GRADE.all = roads.concat(window.__aeroRoads || []); GRADE.all.forEach((r, ri) => {
    if (r.p.length < 2) return; const hw = gradeHalfWidth(r), pts = [];
    for (let s = 0; s < r.p.length - 1; s++) { const [ax, az] = r.p[s], [bx, bz] = r.p[s + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / 2)); for (let k = 0; k < n; k++) pts.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]); }
    pts.push(r.p[r.p.length - 1].slice());
    const N = pts.length, raw = new Float32Array(N);
    for (let i = 0; i < N; i++) { // level across the road: the highest ground under it
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(N - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L;
      let h = -1e9; for (const o of [-hw, -hw / 2, 0, hw / 2, hw]) h = Math.max(h, terrainAt(pts[i][0] + nx * o, pts[i][1] + nz * o)); raw[i] = h; }
    const gp = new Float32Array(N * 3); // smooth along the road so it climbs evenly, never dipping under the ground
    for (let i = 0; i < N; i++) { let s = 0, c = 0; const sw_ = r.smooth || 3; for (let j = Math.max(0, i - sw_); j <= Math.min(N - 1, i + sw_); j++) { s += raw[j]; c++; } gp[i * 3] = pts[i][0]; gp[i * 3 + 1] = Math.max(s / c, raw[i] - (r.cut || 0.05)); gp[i * 3 + 2] = pts[i][1]; }
    r.gp = gp; r.ghw = hw;
    for (let i = 0; i < N - 1; i++) { const x0 = Math.min(gp[i * 3], gp[i * 3 + 3]) - hw, x1 = Math.max(gp[i * 3], gp[i * 3 + 3]) + hw, z0 = Math.min(gp[i * 3 + 2], gp[i * 3 + 5]) - hw, z1 = Math.max(gp[i * 3 + 2], gp[i * 3 + 5]) + hw;
      for (let cx = Math.floor(x0 / C); cx <= Math.floor(x1 / C); cx++) for (let cz = Math.floor(z0 / C); cz <= Math.floor(z1 / C); cz++) { const k = cx * 100003 + cz; let L = GRADE.grid.get(k); if (!L) GRADE.grid.set(k, (L = [])); L.push(ri, i); } }
    GRADE.n += N;
  });
  GRADE.on = true; console.log('graded roads:', GRADE.n, 'stations,', GRADE.grid.size, 'cells,', Math.round(performance.now() - t0), 'ms');
}
// the graded surface height at a point on a road or footpath (null off the roads); where roads meet, the higher one wins
function gradeAt(x, z) {
  const L = GRADE.grid.get(Math.floor(x / GRADE.cell) * 100003 + Math.floor(z / GRADE.cell)); if (!L) return null; let best = null;
  for (let k = 0; k < L.length; k += 2) { const r = GRADE.all[L[k]], g = r.gp, i = L[k + 1] * 3, ax = g[i], az = g[i + 2], dx = g[i + 3] - ax, dz = g[i + 5] - az, LL = dx * dx + dz * dz || 1e-6;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / LL)), qx = ax + dx * t - x, qz = az + dz * t - z;
    if (qx * qx + qz * qz <= r.ghw * r.ghw) { const h = g[i + 1] + (g[i + 4] - g[i + 1]) * t; if (best === null || h > best) best = h; } }
  return best;
}
// retaining walls along the downhill edge where the level road stands above the hillside
function buildSkirts(parent) {
  // laterite and stone masonry, like the walls along Port Blair's hill roads
  const stone = canvasTex(256, 256, (g) => { g.fillStyle = '#d8d0c2'; g.fillRect(0, 0, 256, 256); let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let row = 0; row < 8; row++) { const h = 32, off = row % 2 ? 22 : 0; for (let x = -off; x < 256; ) { const w = 34 + rnd() * 30, c = 165 + rnd() * 38, red = rnd() < 0.4 ? 22 : 8; g.fillStyle = `rgb(${c + red},${c - 4},${c - 22 - red})`; g.fillRect(x + 2, row * h + 2, w - 4, h - 4); x += w; } } });
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: stone, roughness: 0.95, side: THREE.DoubleSide }); mat.name = 'RetainingWall';
  const B = new Map(); let quads = 0;
  for (const r of GRADE.all) { const g = r.gp; if (!g) continue; const N = g.length / 3, hw = r.ghw, lift = GFOOT.includes(r.k) ? 0.2 : 0.24;
    for (const side of [-1, 1]) for (let i = 0; i < N - 1; i++) {
      const e = [i, i + 1].map((j) => { const a = Math.max(0, j - 1) * 3, b = Math.min(N - 1, j + 1) * 3, L = Math.hypot(g[b] - g[a], g[b + 2] - g[a + 2]) || 1, nx = -(g[b + 2] - g[a + 2]) / L, nz = (g[b] - g[a]) / L, x = g[j * 3] + nx * hw * side, z = g[j * 3 + 2] + nz * hw * side;
        return { x, z, top: (gradeAt(x, z) ?? g[j * 3 + 1]) + lift * 0.5, bot: terrainAt(x, z) - 0.4 }; });
      if (e[0].top - e[0].bot < 0.55 && e[1].top - e[1].bot < 0.55) continue; // flush with the ground here
      const k = Math.floor(e[0].x / 800) + ':' + Math.floor(e[0].z / 800); let q = B.get(k); if (!q) B.set(k, (q = { p: [], uv: [] }));
      q.p.push(e[0].x, e[0].top, e[0].z, e[1].x, e[1].top, e[1].z, e[1].x, e[1].bot, e[1].z, e[0].x, e[0].top, e[0].z, e[1].x, e[1].bot, e[1].z, e[0].x, e[0].bot, e[0].z);
      const u0 = i * 0.55, u1 = u0 + 0.55, V = (y) => y * 0.42; q.uv.push(u0, V(e[0].top), u1, V(e[1].top), u1, V(e[1].bot), u0, V(e[0].top), u1, V(e[1].bot), u0, V(e[0].bot)); quads++; } }
  for (const q of B.values()) { const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(q.p, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(q.uv, 2)); geo.computeVertexNormals(); addChunk(parent, geo, mat); }
  console.log('retaining walls:', quads, 'pieces');
}
// rigged walkers: turn each model so its chest faces +Z, the way the game moves people. The hip bones give the body's
// facing. The crowd rigs (auto-rigged Tripo models) have their hip line a quarter turn round from the story characters'
// rigs, so they pass extra = PI/2 (checked by eye from the front for all four crowd types and the driver). Toes are no good:
// their bones point every which way.
function faceForward(body, extra = 0) {
  body.updateMatrixWorld(true); const bones = {}; body.traverse((b) => { if (b.isBone) bones[b.name] = b; });
  const L = bones.LeftUpLeg, R = bones.RightUpLeg; if (!L || !R) return 0;
  const a = new THREE.Vector3().setFromMatrixPosition(L.matrixWorld), b = new THREE.Vector3().setFromMatrixPosition(R.matrixWorld), vx = b.x - a.x, vz = b.z - a.z;
  if (Math.hypot(vx, vz) < 1e-4) return 0; const yaw = Math.atan2(vz, -vx) + extra; body.rotation.y -= yaw; body.updateMatrixWorld(true); return yaw;
}

// ---------- v2.0.0: a proper Clock Tower circle, the airport, Netaji Stadium, cleaner roofs ----------
// map data (build_v200/roundabout_airport.py): the Clock Tower junction is a real circle now, and the airport's runway,
// taxiways and aprons come from OpenStreetMap. Here they are drawn, with markings; the stadium gets a cricket ground.

// runway and taxiways join the graded road surfaces (level across, smooth along), but not the road network
window.__aeroRoads = (() => {
  const A = D.aero; if (!A) return []; const out = [];
  for (const [k, list] of [['runway', A.runway], ['taxiway', A.taxiway]]) for (const line of list) {
    const p = []; for (let i = 0; i < line.length; i += 2) p.push([line[i], -line[i + 1]]);
    out.push({ k, n: k, w: k === 'runway' ? 45 : 18, p, aero: true, smooth: k === 'runway' ? 25 : 6, cut: 0.25 });
  }
  return out;
})();

// ---- shared helpers ----
const V2 = {};
// a ribbon along a polyline: offset `off` from the centre line, half-width hw, optional dashes [on, off] in metres
function ribbonGeo(line, hw, off, lift, dash, step = 4) {
  const pos = []; let acc = 0;
  for (let s = 0; s < line.length - 1; s++) {
    const [ax, az] = line[s], [bx, bz] = line[s + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
    const fx = (bx - ax) / L, fz = (bz - az) / L, nx = -fz, nz = fx, n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) {
      const t0 = k / n * L, t1 = (k + 1) / n * L, mid = acc + (t0 + t1) / 2;
      if (dash && (mid % (dash[0] + dash[1])) > dash[0]) continue;
      const P = (t, o) => { const x = ax + fx * t + nx * o, z = az + fz * t + nz * o; return [x, heightAt(x, z) + lift, z]; };
      const a = P(t0, off - hw), b = P(t0, off + hw), c = P(t1, off + hw), d = P(t1, off - hw);
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    acc += L;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}
const flatMat = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide }, o));
// a quad lying on the ground: centre, direction (fx, fz), length, width
function groundQuad(pos, cx, cz, fx, fz, len, wid, lift) {
  const nx = -fz, nz = fx, P = (u, v) => { const x = cx + fx * u + nx * v, z = cz + fz * u + nz * v; return [x, heightAt(x, z) + lift, z]; };
  const a = P(-len / 2, -wid / 2), b = P(-len / 2, wid / 2), c = P(len / 2, wid / 2), d = P(len / 2, -wid / 2); pos.push(...a, ...b, ...c, ...a, ...c, ...d);
}
const geoOf = (pos) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g; };

// ---- the airport ----
function buildAirport() {
  const A = D.aero; if (!A) return; const grp = new THREE.Group(); grp.name = 'Airport'; scene.add(grp);
  const tarmac = flatMat(0x8e8f92, { roughness: 0.92, polygonOffsetFactor: -1, map: roadMat && roadMat.map ? roadMat.map : null }); if (tarmac.map) worldMap(tarmac, 0.12);
  const white = flatMat(0xf4f4f0, { roughness: 0.6, polygonOffsetFactor: -3 }), yellow = flatMat(0xe8b830, { roughness: 0.6, polygonOffsetFactor: -3 }), apronM = flatMat(0xb4b2ab, { roughness: 0.92 });
  const add = (g, m) => { const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = true; grp.add(mesh); return mesh; };
  // aprons first (under everything)
  for (const ap of A.apron) { const pts = []; for (let i = 0; i < ap.length; i += 2) pts.push(new THREE.Vector2(ap[i], -ap[i + 1]));
    const sg = new THREE.ShapeGeometry(new THREE.Shape(pts)); const pa = sg.attributes.position, out = []; const idx = sg.index.array;
    for (let i = 0; i < idx.length; i++) { const x = pa.getX(idx[i]), z = pa.getY(idx[i]); out.push(x, heightAt(x, z) + 0.2, z); } add(geoOf(out), apronM); }
  for (const r of window.__aeroRoads) {
    const line = r.p; if (line.length < 2) continue;
    if (r.k === 'taxiway') { add(ribbonGeo(line, 9, 0, 0.21), tarmac); add(ribbonGeo(line, 0.25, 0, 0.24), yellow); continue; }
    add(ribbonGeo(line, 22.5, 0, 0.21, null, 6), tarmac);
    for (const o of [-21.5, 21.5]) add(ribbonGeo(line, 0.45, o, 0.24, null, 6), white); // edge lines
    add(ribbonGeo(line, 0.45, 0, 0.24, [30, 20], 5), white); // centre line
    // thresholds, numbers, touchdown and aiming-point markings at both ends
    const total = line.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0);
    const at = (d) => { let acc = 0; for (let i = 1; i < line.length; i++) { const [ax, az] = line[i - 1], [bx, bz] = line[i], L = Math.hypot(bx - ax, bz - az); if (acc + L >= d) { const t = (d - acc) / L; return [ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / L, (bz - az) / L]; } acc += L; } const n = line.length; return [line[n - 1][0], line[n - 1][1], 1, 0]; };
    const mk = []; const marks = (d0, sgn) => {
      const [cx, cz, fx0, fz0] = at(d0), fx = fx0 * sgn, fz = fz0 * sgn, nx = -fz, nz = fx;
      for (let k = 0; k < 8; k++) for (const s of [-1, 1]) { const o = s * (3 + k * 2.3); groundQuad(mk, cx + fx * 22 + nx * o, cz + fz * 22 + nz * o, fx, fz, 30, 1.5, 0.25); } // piano keys
      for (const [d, len, n] of [[150, 22, 3], [300, 45, 1], [450, 22, 2], [600, 22, 2]]) for (let k = 0; k < n; k++) for (const s of [-1, 1]) { const o = s * (6 + k * 3); const q = [cx + fx * d + nx * o, cz + fz * d + nz * o]; groundQuad(mk, q[0], q[1], fx, fz, len, d === 300 ? 7 : 1.8, 0.25); }
      // the runway number, read as you land: heading in tens of degrees (north is -z)
      const hdg = ((Math.atan2(fx, -fz) * 180 / Math.PI) + 360) % 360, num = String(Math.round(hdg / 10) % 36 || 36).padStart(2, '0');
      const c2 = cnv(256, 512), g2 = c2.getContext('2d'); g2.fillStyle = '#fff'; g2.font = 'bold 300px sans-serif'; g2.textAlign = 'center'; g2.textBaseline = 'middle'; g2.save(); g2.translate(128, 256); g2.scale(0.55, 1.4); g2.fillText(num, 0, 0); g2.restore();
      const txt = new THREE.Mesh(new THREE.PlaneGeometry(10, 18), new THREE.MeshStandardMaterial({ map: tx(c2), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
      const p = [cx + fx * 60, cz + fz * 60]; txt.position.set(p[0], heightAt(p[0], p[1]) + 0.27, p[1]); txt.rotation.set(-Math.PI / 2, Math.atan2(-fx, -fz), 0, 'YXZ'); grp.add(txt); // top of the number points down the runway
    };
    marks(8, 1); marks(total - 8, -1); add(geoOf(mk), white);
  }
  V2.airport = grp; console.log('airport drawn: runway + taxiways', window.__aeroRoads.length, 'aprons', A.apron.length);
}

// ---- Netaji Stadium: a cricket ground where the map has an open field ----
let _stadium;
function stadiumSite() {
  if (_stadium !== undefined) return _stadium; _stadium = null; const L = lm('Netaji Stadium'); if (!L) return null;
  let best = null;
  for (const sc of [1, 0.92, 0.84, 0.76, 0.68]) { const a = 62 * sc, b = 50 * sc;
    for (let dx = -45; dx <= 45; dx += 5) for (let dz = -45; dz <= 45; dz += 5) for (const ang of [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4]) {
      const cx = L[0] + dx, cz = L[1] + dz, ca = Math.cos(ang), sa = Math.sin(ang); let ok = true, hmin = 1e9, hmax = -1e9;
      for (let k = 0; k < 32 && ok; k++) { const t = k / 32 * Math.PI * 2; for (const f of [1.12, 0.75, 0.35]) { const u = Math.cos(t) * a * f, v = Math.sin(t) * b * f, x = cx + u * ca - v * sa, z = cz + u * sa + v * ca;
        if (hitsBuilding(x, z, 1.5) || onAnyRoad(x, z, 2) || heightAt(x, z) < 0.6) { ok = false; break; } const h = heightAt(x, z); hmin = Math.min(hmin, h); hmax = Math.max(hmax, h); } }
      if (!ok || hmax - hmin > 7) continue; const d = Math.hypot(dx, dz) + (hmax - hmin) * 3; if (!best || d < best.d) best = { cx, cz, a, b, ang, d };
    }
    if (best) break; }
  _stadium = best; return best;
}
function inStadium(x, z) { const s = stadiumSite(); if (!s) return false; const dx = x - s.cx, dz = z - s.cz, ca = Math.cos(s.ang), sa = Math.sin(s.ang), u = dx * ca + dz * sa, v = -dx * sa + dz * ca; return (u / (s.a * 1.18)) ** 2 + (v / (s.b * 1.18)) ** 2 < 1; }
function buildStadium() {
  const s = stadiumSite(); if (!s) { console.log('stadium: no open site'); return; }
  const grp = new THREE.Group(); grp.name = 'Netaji Stadium'; scene.add(grp); const ca = Math.cos(s.ang), sa = Math.sin(s.ang);
  const W = (u, v) => [s.cx + u * ca - v * sa, s.cz + u * sa + v * ca];
  // the outfield: mown stripes, draped on the ground
  const grass = canvasTex(512, 512, (g) => { for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#4f8a35' : '#5c9a3d'; g.fillRect(i * 32, 0, 32, 512); } for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${30 + Math.random() * 40},${70 + Math.random() * 60},${20 + Math.random() * 30},0.25)`; g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2); } });
  grass.wrapS = grass.wrapT = THREE.RepeatWrapping;
  const RN = 14, SN = 72, pos = [], uv = [], idx = [];
  for (let i = 0; i <= RN; i++) for (let j = 0; j <= SN; j++) { const f = i / RN, t = j / SN * Math.PI * 2, u = Math.cos(t) * s.a * f, v = Math.sin(t) * s.b * f, [x, z] = W(u, v); pos.push(x, heightAt(x, z) + 0.1, z); uv.push(u / 40, v / 40); }
  for (let i = 0; i < RN; i++) for (let j = 0; j < SN; j++) { const a = i * (SN + 1) + j, b = a + SN + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); fg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); fg.setIndex(idx); fg.computeVertexNormals();
  if (fg.attributes.normal.getY(SN + 5) < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } fg.setIndex(idx); fg.computeVertexNormals(); }
  const field = new THREE.Mesh(fg, new THREE.MeshStandardMaterial({ map: grass, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1 })); field.receiveShadow = true; grp.add(field);
  // boundary rope, inner circle, the pitch with its creases
  const ringLine = (f, w, dash) => { const out = []; for (let j = 0; j < 96; j++) { if (dash && j % 2) continue; const t0 = j / 96 * Math.PI * 2, t1 = (j + 1) / 96 * Math.PI * 2, p0 = W(Math.cos(t0) * s.a * f, Math.sin(t0) * s.b * f), p1 = W(Math.cos(t1) * s.a * f, Math.sin(t1) * s.b * f), L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    groundQuad(out, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L, L + 0.05, w, 0.16); } return out; };
  const lines = ringLine(0.95, 0.35).concat(ringLine(0.46, 0.18, true)); const pitch = [];
  groundQuad(pitch, s.cx, s.cz, ca, sa, 20.1, 3.05, 0.15);
  for (const o of [-8.8, 8.8, -10.06, 10.06]) { const [x, z] = W(o, 0); groundQuad(lines, x, z, -sa, ca, 3.6, 0.08, 0.17); }
  grp.add(new THREE.Mesh(geoOf(lines), flatMat(0xf6f6f2, { polygonOffsetFactor: -3 }))); const pm = new THREE.Mesh(geoOf(pitch), flatMat(0xc9b183, { roughness: 1, polygonOffsetFactor: -2 })); pm.receiveShadow = true; grp.add(pm);
  // stumps
  for (const o of [-10.06, 10.06]) for (const w of [-0.11, 0, 0.11]) { const [x, z] = W(o, w); const st = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.71, 6), flatMat(0xf0e6cc)); st.position.set(x, heightAt(x, z) + 0.5, z); grp.add(st); }
  // stands on both long sides: stepped terraces with coloured seats, a roof over the main one
  const concrete = new THREE.MeshStandardMaterial({ color: 0xc9c3b6, roughness: 0.9 }), seatM = [new THREE.MeshStandardMaterial({ color: 0x2f66b0, roughness: 0.7 }), new THREE.MeshStandardMaterial({ color: 0xe0782a, roughness: 0.7 })], roofM = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide });
  let pieces = 0;
  for (const side of [1, -1]) for (let j = -5; j <= 5; j++) {
    const t = (side > 0 ? Math.PI / 2 : -Math.PI / 2) + j * 0.12, [x, z] = W(Math.cos(t) * s.a * 1.1, Math.sin(t) * s.b * 1.1); if (hitsBuilding(x, z, 3) || onAnyRoad(x, z, 3)) continue;
    const yaw = Math.atan2(s.cx - x, s.cz - z), g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = yaw; grp.add(g);
    for (let k = 0; k < 4; k++) { const step = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.6 + k * 0.6, 1.4), concrete); step.position.set(0, (0.6 + k * 0.6) / 2, -k * 1.4); step.castShadow = step.receiveShadow = true; g.add(step);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.18, 0.5), seatM[(k + (j & 1)) % 2]); seat.position.set(0, 0.7 + k * 0.6, -k * 1.4 + 0.2); g.add(seat); }
    if (side > 0) { const roof = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.12, 6.4), roofM); roof.position.set(0, 4.6, -2.4); roof.rotation.x = -0.08; roof.castShadow = true; g.add(roof); const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 4.6, 0.2), concrete); post.position.set(0, 2.3, -5.4); g.add(post); }
    extraCols.push([x, z, 3]); pieces++;
  }
  // floodlight towers on the four diagonals
  V2.flood = new THREE.MeshStandardMaterial({ color: 0xf4f4ff, emissive: 0xffffff, emissiveIntensity: 0 });
  for (const t of [0.7, Math.PI - 0.7, Math.PI + 0.7, -0.7]) { const [x, z] = W(Math.cos(t) * s.a * 1.14, Math.sin(t) * s.b * 1.14); if (hitsBuilding(x, z, 2) || onAnyRoad(x, z, 2)) continue;
    const y = heightAt(x, z), pole = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.6, 30, 8), new THREE.MeshStandardMaterial({ color: 0x8a8d90, metalness: 0.5, roughness: 0.5 })); pole.position.set(x, y + 15, z); pole.castShadow = true; grp.add(pole);
    const head = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 0.6), V2.flood); head.position.set(x, y + 30.5, z); head.rotation.y = Math.atan2(s.cx - x, s.cz - z); head.rotation.x = 0.35; grp.add(head); extraCols.push([x, z, 1]); }
  // sight screens at both ends
  for (const e of [1, -1]) { const [x, z] = W(e * s.a * 0.99, 0); if (hitsBuilding(x, z, 2)) continue; const sc = new THREE.Mesh(new THREE.BoxGeometry(9, 4, 0.3), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8 })); sc.position.set(x, heightAt(x, z) + 2.1, z); sc.rotation.y = s.ang + Math.PI / 2; sc.castShadow = true; grp.add(sc); }
  V2.stadium = grp; console.log('Netaji Stadium ground: %d x %d m, %d stand pieces', Math.round(s.a * 2), Math.round(s.b * 2), pieces);
}

// ---- cleaner flat roofs: light weathered concrete instead of near-black ----
function cleanRoofs() {
  const tex = canvasTex(256, 256, (g) => { g.fillStyle = '#d9d3c7'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) { const v = 170 + Math.random() * 60; g.fillStyle = `rgba(${v},${v - 4},${v - 12},0.35)`; g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 3, 1 + Math.random() * 3); }
    for (let i = 0; i < 14; i++) { const r = g.createRadialGradient(0, 0, 0, 0, 0, 30 + Math.random() * 40); r.addColorStop(0, 'rgba(110,104,92,0.16)'); r.addColorStop(1, 'rgba(110,104,92,0)'); g.save(); g.translate(Math.random() * 256, Math.random() * 256); g.fillStyle = r; g.fillRect(-80, -80, 160, 160); g.restore(); }
    g.strokeStyle = 'rgba(120,114,104,0.35)'; g.lineWidth = 2; for (let k = 0; k <= 256; k += 64) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 256); g.stroke(); g.beginPath(); g.moveTo(0, k); g.lineTo(256, k); g.stroke(); } });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; let n = 0;
  scene.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'Roof' && !o.material.userData.v200) { const m = o.material; m.userData.v200 = true; m.map = tex; m.color.set(0xd2ccc0); m.roughness = 0.95; m.needsUpdate = true; n++; } });
  return n;
}
// lane markings around the Clock Tower circle: dashed centre, solid edges broken where the roads join
function ringMarks() {
  if (!D.ring) return; const cx = D.ring[0], cz = -D.ring[1], Rc = D.ring[2], W = D.ring[3], pos = [];
  const joins = roads.filter((r) => r.n === 'Clock Tower Circle approach').map((r) => { const q = r.p[r.p.length - 1]; return [Math.atan2(q[1] - cz, q[0] - cx), r.w]; });
  const nearJoin = (a, R) => joins.some(([ja, w]) => { let d = Math.abs(a - ja); if (d > Math.PI) d = 2 * Math.PI - d; return d * R < w / 2 + 2.5; });
  const circle = (R, wid, dash, gapAtJoins) => { const n = Math.ceil(2 * Math.PI * R / 1.5); for (let k = 0; k < n; k++) { if (dash && k % 4 >= 2) continue; const a0 = k / n * 2 * Math.PI, a1 = (k + 1) / n * 2 * Math.PI, am = (a0 + a1) / 2; if (gapAtJoins && nearJoin(am, R)) continue;
    const p0 = [cx + Math.cos(a0) * R, cz + Math.sin(a0) * R], p1 = [cx + Math.cos(a1) * R, cz + Math.sin(a1) * R], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]); groundQuad(pos, (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L, L + 0.04, wid, 0.29); } };
  circle(Rc, 0.16, true, true); circle(Rc - W / 2 + 0.45, 0.16, false, false); circle(Rc + W / 2 - 0.45, 0.16, false, true);
  const m = new THREE.Mesh(geoOf(pos), flatMat(0xf2f2ee, { roughness: 0.6, polygonOffsetFactor: -4 })); m.receiveShadow = true; scene.add(m);
}
function initV200() {
  for (const f of [buildAirport, buildStadium, ringMarks]) try { f(); } catch (e) { console.warn('v2.0', e); }
  console.log('roofs cleaned:', cleanRoofs());
}
function tick200() { if (V2.flood) { const k = night ? 2.5 : 0; if (V2.flood.emissiveIntensity !== k) V2.flood.emissiveIntensity = k; } }

// ---------- v2.0.1: Clock Tower plaza, turning wheels, grounded vehicles, walkers with somewhere to go ----------

// ---- a paved footpath ring round the Clock Tower circle (gaps where the roads come in) ----
function plazaPaving() {
  if (!D.ring) return; const cx = D.ring[0], cz = -D.ring[1], Rc = D.ring[2], W = D.ring[3], r0 = Rc + W / 2, r1 = r0 + 5.5;
  const joins = roads.filter((r) => r.k !== 'footway' && r.p.some(([x, z]) => Math.abs(Math.hypot(x - cx, z - cz) - (r0 + 2)) < 6 || Math.hypot(x - cx, z - cz) < r1 + 2))
    .filter((r) => r.n !== 'Clock Tower Circle').map((r) => { const q = r.p.reduce((b, p) => (Math.abs(Math.hypot(p[0] - cx, p[1] - cz) - r1) < Math.abs(Math.hypot(b[0] - cx, b[1] - cz) - r1) ? p : b)); return [Math.atan2(q[1] - cz, q[0] - cx), r.w]; });
  const gap = (a, R) => joins.some(([ja, w]) => { let d = Math.abs(a - ja); if (d > Math.PI) d = 2 * Math.PI - d; return d * R < w / 2 + 0.4; });
  const top = [], side = [], N = 120;
  for (let k = 0; k < N; k++) {
    const a0 = k / N * 2 * Math.PI, a1 = (k + 1) / N * 2 * Math.PI, am = (a0 + a1) / 2; if (gap(am, r0 + 2.5)) continue;
    const P = (a, r, lift) => { const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; return [x, heightAt(x, z) + lift, z]; };
    if (hitsBuilding(cx + Math.cos(am) * (r0 + 2.5), cz + Math.sin(am) * (r0 + 2.5), 0)) continue;
    const a = P(a0, r0, 0.36), b = P(a1, r0, 0.36), c = P(a1, r1, 0.36), d = P(a0, r1, 0.36); top.push(...a, ...c, ...b, ...a, ...d, ...c);
    const a2 = P(a0, r0, 0.2), b2 = P(a1, r0, 0.2); side.push(...a2, ...b, ...b2, ...a2, ...a, ...b); // kerb face towards the road
  }
  const mk = (pos, mat) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m; };
  const paveM = (window.__nx && window.__nx.sidewalk) || new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.95, side: THREE.DoubleSide });
  mk(top, paveM); mk(side, new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.9, side: THREE.DoubleSide }));
}

// ---- your auto's wheels turn: spoked wheels over the model's solid ones ----
const W201 = { wheels: [], shadows: [] };
function autoWheels() {
  const tread = canvasTex(64, 256, (g) => { g.fillStyle = '#151515'; g.fillRect(0, 0, 64, 256); g.fillStyle = '#2c2c2c'; for (let y = 0; y < 256; y += 16) g.fillRect(0, y, 64, 7); });
  const tyreM = new THREE.MeshStandardMaterial({ map: tread, roughness: 0.95 }), hubM = new THREE.MeshStandardMaterial({ color: 0x9a9da2, metalness: 0.7, roughness: 0.35 }), darkM = new THREE.MeshStandardMaterial({ color: 0x222326, roughness: 0.6 });
  for (const [x, y, z, r, w] of [[0.62, 0.285, -0.86, 0.29, 0.17], [-0.62, 0.285, -0.86, 0.29, 0.17], [0, 0.27, 1.08, 0.27, 0.2]]) {
    const g = new THREE.Group(); g.position.set(x, y, z); auto.add(g);
    const tg = new THREE.CylinderGeometry(r, r, w, 24, 1, false); tg.rotateZ(Math.PI / 2); const tyre = new THREE.Mesh(tg, tyreM); tyre.castShadow = true; g.add(tyre);
    const hg = new THREE.CylinderGeometry(r * 0.58, r * 0.58, w + 0.012, 18); hg.rotateZ(Math.PI / 2); g.add(new THREE.Mesh(hg, darkM));
    for (let k = 0; k < 4; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(w + 0.02, r * 1.05, 0.045), hubM); sp.rotation.x = k * Math.PI / 4; g.add(sp); } // spokes show the spin
    const cg = new THREE.CylinderGeometry(r * 0.2, r * 0.2, w + 0.03, 12); cg.rotateZ(Math.PI / 2); g.add(new THREE.Mesh(cg, hubM));
    W201.wheels.push({ g, r });
  }
}

// ---- soft contact shadows so vehicles sit on the road ----
function contactShadows() {
  const tex = canvasTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 8, 64, 64, 64); r.addColorStop(0, 'rgba(0,0,0,0.62)'); r.addColorStop(0.55, 'rgba(0,0,0,0.35)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); });
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, color: 0x000000, opacity: 1 });
  mat.map.colorSpace = THREE.NoColorSpace; const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
  const mk = (w, l) => { const m = new THREE.Mesh(pg, mat); m.scale.set(w, 1, l); m.renderOrder = 1; return m; };
  W201.autoShadow = mk(1.9, 3.4); scene.add(W201.autoShadow);
  for (const c of traffic) { const [w, l] = c.kind === 'bus' ? [3, 10.5] : c.kind === 'car' ? [2.3, 4.9] : [0.9, 2.1]; const s = mk(w, l); s.position.y = -0.22; c.mesh.add(s); }
}

// ---- walkers carry on to the next footpath at the end of a road instead of pacing back ----
let _walkIdx = null;
function walkIndex() {
  if (_walkIdx) return _walkIdx; _walkIdx = new Map(); const C = 4;
  roads.forEach((r) => r.p.forEach(([x, z], j) => { const k = Math.round(x / C) + ':' + Math.round(z / C); let L = _walkIdx.get(k); if (!L) _walkIdx.set(k, (L = [])); L.push([r, j]); }));
  return _walkIdx;
}
function walkOn(c) {
  const p = c.r.p, n = p.length, end = c.dir > 0 ? n - 1 : 0, E = p[end], prev = p[c.dir > 0 ? n - 2 : 1];
  const hx = E[0] - prev[0], hz = E[1] - prev[1], hl = Math.hypot(hx, hz) || 1, idx = walkIndex(), C = 4, opts = [];
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const L = idx.get((Math.round(E[0] / C) + dx) + ':' + (Math.round(E[1] / C) + dz)); if (!L) continue;
    for (const [r, j] of L) { if (r === c.r && j === end) continue; const q = r.p[j]; if (Math.hypot(q[0] - E[0], q[1] - E[1]) > 3) continue; if (['steps', 'path', 'track'].includes(r.k)) continue;
      for (const d of [1, -1]) { const k = j + d; if (k < 0 || k >= r.p.length) continue; const ox = r.p[k][0] - q[0], oz = r.p[k][1] - q[1], ol = Math.hypot(ox, oz) || 1, turn = Math.acos(Math.max(-1, Math.min(1, (hx * ox + hz * oz) / (hl * ol))));
        if (turn > 2.6) continue; opts.push({ r, j, d, score: turn + (r.sw ? 0 : 0.8) + Math.random() * 0.5 }); } } }
  if (!opts.length) return false; opts.sort((a, b) => a.score - b.score); const o = opts[0];
  const travelSide = c.side * c.dir; c.r = o.r; c.dir = o.d; c.side = travelSide * o.d; c.s = o.d > 0 ? o.j : o.j - 1; c.t = o.d > 0 ? 0 : 1; return true;
}
function initV201() {
  for (const f of [plazaPaving, autoWheels, contactShadows]) try { f(); } catch (e) { console.warn('v2.0.1', e); }
  console.log('v2.0.1: plaza paved, auto wheels', W201.wheels.length, 'contact shadows on', traffic.length + 1, 'vehicles');
}
function tick201(dt) {
  for (const w of W201.wheels) w.g.rotation.x += (car.speed || 0) * dt / w.r;
  const s = W201.autoShadow; if (s) { s.position.set(car.x, heightAt(car.x, car.z) + 0.3, car.z); s.rotation.y = car.heading; }
}

// ---------- v2.0.4: softer distant islands, leafy roadside shrubs ----------
// leaves for the roadside shrubs (they were faceted low-poly blobs)
function leafTex() {
  const t = canvasTex(256, 256, (g) => { g.fillStyle = '#4c6e34'; g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) { const x = Math.random() * 256, y = Math.random() * 256, r = 2 + Math.random() * 5, v = Math.random(); g.fillStyle = `rgb(${50 + v * 50},${85 + v * 70},${30 + v * 30})`; g.beginPath(); g.ellipse(x, y, r, r * 0.55, Math.random() * 3.14, 0, 6.283); g.fill(); }
    for (let i = 0; i < 500; i++) { g.fillStyle = 'rgba(15,30,10,0.35)'; g.fillRect(Math.random() * 256, Math.random() * 256, 3, 3); } });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
// a rounded, lumpy shrub instead of a 20-sided blob
function shrubGeo() {
  const g = new THREE.IcosahedronGeometry(1, 3); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 1 + 0.13 * Math.sin(x * 7.1 + z * 5.3) * Math.cos(y * 6.7 + x * 3.1) + 0.06 * Math.sin(z * 13 + y * 11); p.setXYZ(i, x * n, y * n * 0.72, z * n); }
  g.computeVertexNormals(); return g;
}
// the distant islands: smooth the sharp DEM peaks and fade them into the sky with distance from you
const V204 = {};
function softBackdrop() {
  let m = null; scene.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'Backdrop') m = o; }); if (!m) return;
  const g = m.geometry, p = g.attributes.position, idx = g.index.array, n = p.count, nb = Array.from({ length: n }, () => new Set());
  for (let k = 0; k < idx.length; k += 3) { const a = idx[k], b = idx[k + 1], c = idx[k + 2]; nb[a].add(b).add(c); nb[b].add(a).add(c); nb[c].add(a).add(b); }
  if (!g.userData.smoothed) for (let pass = 0; pass < 4 && (g.userData.smoothed = true); pass++) { const y = new Float32Array(n); for (let i = 0; i < n; i++) { let s = p.getY(i), c = 1; for (const j of nb[i]) { s += p.getY(j); c++; } y[i] = p.getY(i) * 0.4 + (s / c) * 0.6; } for (let i = 0; i < n; i++) if (p.getY(i) > 0.5) p.setY(i, Math.max(0.5, y[i])); }
  p.needsUpdate = true; g.computeVertexNormals(); g.computeBoundingSphere();
  const mat = m.material; V204.haze = { value: new THREE.Color(0xa9bfcc) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.hazeColor = V204.haze;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPh;').replace('#include <project_vertex>', '#include <project_vertex>\nvWPh = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPh;\nuniform vec3 hazeColor;')
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\nfloat hd = distance(vWPh.xz, cameraPosition.xz); gl_FragColor.rgb = mix(gl_FragColor.rgb, hazeColor, clamp((hd - 1500.0) / 12000.0, 0.0, 0.55));');
  };
  mat.customProgramCacheKey = () => 'backdropHaze'; mat.needsUpdate = true; V204.ok = true;
}
function initV204() { try { softBackdrop(); } catch (e) { console.warn('v2.0.4', e); } console.log('v2.0.4: distant islands softened', !!V204.ok); }
function tick204() { if (V204.haze && scene.fog) { const c = V204.haze.value; c.copy(scene.fog.color); if (!night) c.lerp(new THREE.Color(0xb9cad6), 0.35); } }

// ---------- v2.0.5: tidy-ups from the drive-round ----------
// roadside shrubs were scattered before the jetty quay, the boat dock, the statue circle and the Clock Tower plaza were
// built: take out any that ended up on them
function clearShrubs() {
  const bm = window.__bushes, pts = window.__bushPts; if (!bm || !pts) return 0;
  const keepOut = [];
  if (LM.jetty) { const J = LM.jetty; keepOut.push([J.p[0] + J.nx * (J.sL + J.qLen / 2), J.p[1] + J.nz * (J.sL + J.qLen / 2), J.qLen / 2 + 14]); keepOut.push([J.rx + J.nx * J.len / 2, J.rz + J.nz * J.len / 2, J.len / 2 + 10]); }
  if (LM.dock) keepOut.push([LM.dock.rx, LM.dock.rz, 30]);
  if (window.__gandhi) keepOut.push([window.__gandhi[0], window.__gandhi[1], 9]);
  if (window.__ring) keepOut.push([window.__ring[0], window.__ring[1], window.__ring[2] + 12]);
  const zero = new THREE.Matrix4().makeScale(0, 0, 0); let n = 0;
  pts.forEach(([x, z], i) => { if (keepOut.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r)) { bm.setMatrixAt(i, zero); n++; } });
  bm.instanceMatrix.needsUpdate = true; return n;
}
// directions to Netaji Stadium lead to the cricket ground itself (the map's point was 100 m away behind buildings)
function stadiumMarker() { const s = stadiumSite(), l = D.landmarks.find((q) => q[0] === 'Netaji Stadium'); if (s && l) { l[1] = s.cx; l[2] = -s.cz; return true; } return false; }
function initV205() { setInterval(keepHaze, 3000); keepHaze(); console.log('v2.0.5: shrubs cleared off the quay, dock and plazas:', clearShrubs(), '| stadium marker on the ground:', stadiumMarker()); }

// the distant islands' haze: something rebuilds the backdrop's material after start-up, so re-apply it whenever it is missing
function keepHaze() {
  let m = null; scene.traverse((o) => { if (o.isMesh && o.material && o.material.name === 'Backdrop') m = o; }); if (!m) return;
  if (!String(m.material.onBeforeCompile).includes('hazeColor')) softBackdrop();
}
// ---------- v2.1.0: a livelier, more real Port Blair ----------
// water: turquoise shallows over sand, surf lines rolling in to the shore, boats going about the harbour
// people: a soft shadow under everyone, friends standing and chatting on the footpaths, fewer people out at night,
//         umbrellas when it rains
// birds: crows over the town, gulls over the water, roosting at night
const R210 = { t: 0 };

// ===== water =====
function shallowWater() {
  const G0 = HM, n = 300, x0 = G0.x0, x1 = G0.x1, y0 = G0.y0, y1 = G0.y1, dx = (x1 - x0) / n, dy = (y1 - y0) / n;
  const hAt = (i, j) => terrainAt(x0 + i * dx, -(y0 + j * dy)); const H = new Float32Array((n + 1) * (n + 1));
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) H[j * (n + 1) + i] = hAt(i, j);
  const pos = [], dep = [], vid = new Int32Array((n + 1) * (n + 1)).fill(-1), idx = [];
  const v = (i, j) => { const k = j * (n + 1) + i; if (vid[k] < 0) { vid[k] = pos.length / 3; pos.push(x0 + i * dx, 0.1, -(y0 + j * dy)); dep.push(Math.max(0, 0.06 - H[k])); } return vid[k]; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = H[j * (n + 1) + i], b = H[j * (n + 1) + i + 1], c = H[(j + 1) * (n + 1) + i], d = H[(j + 1) * (n + 1) + i + 1];
    const lo = Math.min(a, b, c, d), hi = Math.max(a, b, c, d); if (lo > 0.06 || hi < -3.2) continue; // dry land, or deep water
    const A = v(i, j), B = v(i + 1, j), C = v(i, j + 1), Dd = v(i + 1, j + 1); idx.push(A, Dd, B, A, C, Dd);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('depth', new THREE.Float32BufferAttribute(dep, 1)); g.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  R210.wu = { uTime: { value: 0 }, uLum: { value: 1 } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, R210.wu);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float depth; varying float vDepth; varying vec3 vWPw;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvDepth = depth; vWPw = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vDepth; varying vec3 vWPw; uniform float uTime; uniform float uLum;')
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        float d = clamp(vDepth / 3.0, 0.0, 1.0);
        vec3 col = mix(vec3(0.30, 0.80, 0.76), vec3(0.06, 0.38, 0.46), d);                     // sand under shallow water -> deeper blue
        float n = sin(vWPw.x * 0.29 + uTime * 1.2) * sin(vWPw.z * 0.33 - uTime * 0.9) * 0.5 + 0.5;
        float edge = smoothstep(0.32, 0.0, vDepth) * (0.6 + 0.4 * n);                          // the wash at the water's edge
        float band = fract(vDepth * 1.4 - uTime * 0.22); float surf = smoothstep(0.1, 0.0, abs(band - 0.5) - 0.4) * (1.0 - smoothstep(0.0, 1.6, vDepth)) * (0.5 + 0.5 * n); // waves rolling in
        col = mix(col, vec3(0.96, 0.98, 0.97), clamp(edge + surf * 0.5, 0.0, 1.0));
        gl_FragColor = vec4(col * uLum, clamp((1.0 - d) * 0.62 + edge * 0.35 + surf * 0.2, 0.0, 0.9));`);
  };
  mat.customProgramCacheKey = () => 'shallows210';
  const m = new THREE.Mesh(g, mat); m.renderOrder = 1; m.frustumCulled = false; scene.add(m); R210.shallow = m;
  return idx.length / 6;
}
// boats going about the harbour: circuits over open water near the jetty, Marina and Phoenix Bay
function harbourBoats() {
  if (!LM.src.fishboat) return 0; R210.boats = []; const out = [];
  const centres = [];
  if (LM.jetty) centres.push([LM.jetty.rx + LM.jetty.nx * 260, LM.jetty.rz + LM.jetty.nz * 260]);
  for (const n of ['Marina Park', 'Phoenix Bay', 'Rajiv Gandhi Water Sports Complex']) { const p = lm(n); if (!p) continue; const sw = seaward(p[0], p[1], 600); if (sw) centres.push([p[0] + sw.nx * (sw.d + 220), p[1] + sw.nz * (sw.d + 220)]); }
  for (const [cx, cz] of centres) {
    let R = 0; for (const r of [200, 160, 120, 90, 60]) { let ok = true; for (let k = 0; k < 24 && ok; k++) { const a = k / 24 * Math.PI * 2; if (terrainAt(cx + Math.cos(a) * r, cz + Math.sin(a) * r) > -1.5) ok = false; } if (ok && terrainAt(cx, cz) < -1.5) { R = r; break; } }
    if (!R) continue;
    for (const [key, len, speed] of [['fishboat', 9, 3.2], ['fishboat', 8, 2.6], ['speedboat', 7, 9]]) {
      const b = lmModel(key, len, { sink: 0.25 }); if (!b) continue; scene.add(b);
      R210.boats.push({ g: b, cx, cz, R: R * (0.55 + Math.random() * 0.45), a: Math.random() * 6.283, w: speed / R * (Math.random() < 0.5 ? 1 : -1), ph: Math.random() * 6.28, amp: key === 'speedboat' ? 0.05 : 0.12 });
    }
    out.push(Math.round(R));
  }
  return out;
}

// ===== people =====
function initPeople210() {
  const N = people.length; if (!N) return;
  const blobT = canvasTex(64, 64, (g) => { const r = g.createRadialGradient(32, 32, 4, 32, 32, 32); r.addColorStop(0, 'rgba(0,0,0,0.5)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); });
  blobT.colorSpace = THREE.NoColorSpace; const pg = new THREE.PlaneGeometry(0.9, 0.9); pg.rotateX(-Math.PI / 2);
  R210.blob = new THREE.InstancedMesh(pg, new THREE.MeshBasicMaterial({ map: blobT, color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), N);
  R210.blob.frustumCulled = false; R210.blob.renderOrder = 1; scene.add(R210.blob);
  // umbrellas: a canopy and a stick, in Port Blair colours
  const can = new THREE.ConeGeometry(0.62, 0.32, 10, 1, true); can.translate(0, 0.16, 0); const stick = new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5); stick.translate(0, -0.47, 0);
  R210.umb = new THREE.InstancedMesh(can, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, side: THREE.DoubleSide }), N); R210.stick = new THREE.InstancedMesh(stick, new THREE.MeshStandardMaterial({ color: 0x222222 }), N);
  const cols = [0x1b1b1b, 0x1b1b1b, 0x2a3f8f, 0xb52a2a, 0x6a2a8a, 0x2f7a3a, 0xe0a020]; const c = new THREE.Color();
  for (let i = 0; i < N; i++) R210.umb.setColorAt(i, c.setHex(cols[i % cols.length]));
  for (const m of [R210.umb, R210.stick]) { m.frustumCulled = false; m.castShadow = true; scene.add(m); }
  for (let i = 0; i < N; i++) { R210.blob.setMatrixAt(i, ZERO210); R210.umb.setMatrixAt(i, ZERO210); R210.stick.setMatrixAt(i, ZERO210); } // until each person is placed
  // friends stopping to chat on the footpath: pairs, facing each other
  const town = people.filter((p) => p.r.sw); let pairs = 0;
  for (let k = 0; k + 1 < town.length && pairs < Math.floor(town.length * 0.14); k += 7) {
    const a = town[k], b = town[k + 1]; a.stand = b.stand = true; b.r = a.r; b.s = a.s; b.dir = a.dir; b.side = a.side; b.t = Math.min(1, a.t + 0.9 / Math.max(1, Math.hypot(a.r.p[a.s + 1][0] - a.r.p[a.s][0], a.r.p[a.s + 1][1] - a.r.p[a.s][1])));
    a.face = 0; b.face = Math.PI; pairs++;
  }
  R210.pairs = pairs;
}
// per person, every frame (called from the walkers' update): shadow, umbrella, who stays home at night or in the rain
const _m210 = new THREE.Matrix4(), _q210 = new THREE.Quaternion(), _v210 = new THREE.Vector3(), _s210 = new THREE.Vector3(1, 1, 1), _up210 = new THREE.Vector3(0, 1, 0), ZERO210 = new THREE.Matrix4().makeScale(0, 0, 0);
function personExtras(c, i, x, z, yaw, M) {
  if (!R210.blob) return false;
  const home = (night && i % 3 !== 0) || (raining && i % 4 === 1); // most people are indoors at night; some shelter from the rain
  if (home) { c.wx = undefined; for (const k of PARTS) M[k].setMatrixAt(i, ZERO210); R210.blob.setMatrixAt(i, ZERO210); R210.umb.setMatrixAt(i, ZERO210); R210.stick.setMatrixAt(i, ZERO210); R210.dirty = true; return true; }
  const y = c.wy; _m210.makeTranslation(x, y + 0.02, z); R210.blob.setMatrixAt(i, _m210);
  if (raining && i % 5 !== 0) { _q210.setFromAxisAngle(_up210, yaw); _m210.compose(_v210.set(x + Math.sin(yaw + 1.2) * 0.18, y + 1.74 * (c.h || 1), z + Math.cos(yaw + 1.2) * 0.18), _q210, _s210); R210.umb.setMatrixAt(i, _m210); R210.stick.setMatrixAt(i, _m210); }
  else { R210.umb.setMatrixAt(i, ZERO210); R210.stick.setMatrixAt(i, ZERO210); }
  R210.dirty = true; return false;
}

// ===== birds =====
function initBirds() {
  const wing = (s) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.18, s * 0.95, 0, -0.05, 0, 0, -0.22, 0, 0, 0.18, s * 0.45, 0, 0.12, s * 0.95, 0, -0.05], 3)); g.computeVertexNormals(); return g; };
  const N = 48, mat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
  R210.wL = new THREE.InstancedMesh(wing(1), mat, N); R210.wR = new THREE.InstancedMesh(wing(-1), mat, N); R210.bd = [];
  const flocks = []; const ct = window.__ring ? [window.__ring[0], window.__ring[1]] : lm('Clock Tower'); if (ct) flocks.push([ct[0], ct[1], 'crow']);
  for (const n of ['Aberdeen Bazaar', 'Junglighat']) { const p = lm(n); if (p) flocks.push([p[0], p[1], 'crow']); }
  for (const n of ['Marina Park', 'Aberdeen Jetty', 'Phoenix Bay']) { const p = lm(n); if (!p) continue; const sw = seaward(p[0], p[1], 400); flocks.push(sw ? [p[0] + sw.nx * (sw.d + 60), p[1] + sw.nz * (sw.d + 60), 'gull'] : [p[0], p[1], 'gull']); }
  const col = new THREE.Color();
  for (let i = 0; i < N; i++) { const f = flocks[i % flocks.length], gull = f[2] === 'gull';
    R210.bd.push({ cx: f[0] + (Math.random() - 0.5) * 30, cz: f[1] + (Math.random() - 0.5) * 30, r: 18 + Math.random() * 40, h: (gull ? 12 : 22) + Math.random() * 25, a: Math.random() * 6.283, w: (0.25 + Math.random() * 0.25) * (Math.random() < 0.5 ? 1 : -1), ph: Math.random() * 6.28, s: gull ? 0.75 : 0.55, glide: gull });
    col.setHex(gull ? 0xf2f2ee : 0x16161a); R210.wL.setColorAt(i, col); R210.wR.setColorAt(i, col); }
  for (const m of [R210.wL, R210.wR]) { m.frustumCulled = false; scene.add(m); }
}
function tickBirds(dt) {
  if (!R210.bd) return; const show = !night && !(raining && R210.rainHeavy); R210.wL.visible = R210.wR.visible = show; if (!show) return;
  const q = new THREE.Quaternion(), qw = new THREE.Quaternion(), e = new THREE.Euler(), m = new THREE.Matrix4(), s = new THREE.Vector3(), p = new THREE.Vector3();
  R210.bd.forEach((b, i) => {
    b.a += b.w * dt; b.ph += dt * (b.glide ? 5 : 11); const x = b.cx + Math.cos(b.a) * b.r, z = b.cz + Math.sin(b.a) * b.r, y = heightAt(b.cx, b.cz) + b.h + Math.sin(b.a * 2 + i) * 2;
    const yaw = Math.atan2(-Math.sin(b.a) * Math.sign(b.w), Math.cos(b.a) * Math.sign(b.w)), flap = b.glide ? Math.sin(b.ph) * 0.15 + 0.08 : Math.sin(b.ph) * 0.65;
    s.setScalar(b.s); p.set(x, y, z);
    for (const [mesh, sg] of [[R210.wL, 1], [R210.wR, -1]]) { e.set(0, yaw, 0, 'YXZ'); q.setFromEuler(e); qw.setFromAxisAngle(new THREE.Vector3(0, 0, 1), flap * sg); q.multiply(qw); m.compose(p, q, s); mesh.setMatrixAt(i, m); }
  });
  R210.wL.instanceMatrix.needsUpdate = R210.wR.instanceMatrix.needsUpdate = true;
}

function initV210() {
  let s = 0, b = 0; try { s = shallowWater(); } catch (e) { console.warn('v2.1 water', e); } try { initPeople210(); } catch (e) { console.warn('v2.1 people', e); } try { initBirds(); } catch (e) { console.warn('v2.1 birds', e); }
  console.log('v2.1.0: shallow water cells', s, '| chatting pairs', R210.pairs, '| birds', R210.bd ? R210.bd.length : 0);
}
function initBoats210() { try { console.log('v2.1.0: harbour boat circuits', harbourBoats()); } catch (e) { console.warn('v2.1 boats', e); } }
function tick210(dt) {
  R210.t += dt; R210.rainHeavy = window.__wx && window.__wx.int > 0.6;
  if (R210.wu) { R210.wu.uTime.value = R210.t; R210.wu.uLum.value = night ? 0.16 : raining ? 0.65 : 1; }
  if (R210.boats) { const T = R210.t; for (const b of R210.boats) { b.a += b.w * dt; const x = b.cx + Math.cos(b.a) * b.R, z = b.cz + Math.sin(b.a) * b.R; b.g.position.set(x, 0.06 + Math.sin(T * 1.3 + b.ph) * b.amp, z); b.g.rotation.y = yawTo(-Math.sin(b.a) * Math.sign(b.w), Math.cos(b.a) * Math.sign(b.w)); b.g.rotation.z = Math.sin(T * 0.9 + b.ph) * b.amp * 0.4; } }
  if (R210.dirty) { R210.dirty = false; for (const m of [R210.blob, R210.umb, R210.stick]) if (m) m.instanceMatrix.needsUpdate = true; }
  tickBirds(dt);
}

// ---------- loop ----------
const clock = new THREE.Clock(); let hudT = 0;
async function start() {
  await loadModels(); await loadChars(); const __steps = [
    ["drapeRoads", () => { drapeRoads(); }],
    ["buildingDetails", () => { buildingDetails(); }],
    ["buildSidewalks", () => { buildSidewalks(); }],
    ["infill", () => { infill(); }],
    ["wallMats.push", () => { wallMats.push(...genWallMats); }],
    ["D.trees", () => { D.trees = D.trees.filter((t) => !hitsBuilding(t[0], -t[1], 2.5) && !onAnyRoad(t[0], -t[1], 1.5) && !inStadium(t[0], -t[1]) && !nearRing(t[0], -t[1], 8)); }],
    ["buildInstances", () => { buildInstances(); }],
    ["makeTraffic", () => { makeTraffic(); }],
    ["reset", () => { reset(); }],
    ["applyModels", () => { applyModels(); }],
    ["fixRiders", () => { fixRiders(); }],
    ["upgradeCars", () => { upgradeCars(); }],
    ["realism", () => { realism(); }],
    ["aberdeen", () => { aberdeen(); }],
    ["portBlairLook", () => { portBlairLook(); }],
    ["buildMinimap", () => { buildMinimap(); }],
    ["applyAtmos", () => { applyAtmos(); }],
    ["initPeople2", () => { initPeople2(); }],
    ["addChapter2", () => { addChapter2(); }],
    ["initHustle", () => { initHustle(); }],
    ["initHud090", () => { initHud090(); }],
    ["initRealism", () => { initRealism(); }],
    ["initV130", () => { initV130(); }],
    ["loadCrowd", () => { loadCrowd(); }],
    ["initV150", () => { initV150().then(initV160).then(initV205).then(initBoats210); }],
    ["initV180", () => { initV180(); }],
    ["initV200", () => { initV200(); }],
    ["initV201", () => { initV201(); }],
    ["initV204", () => { initV204(); }],
    ["initV210", () => { initV210(); }]
  ];
  for (let __i = 0; __i < __steps.length; __i++) { const [__n, __f] = __steps[__i]; $('loadmsg').textContent = 'Building Port Blair… ' + (__i + 1) + ' / ' + __steps.length + ' (' + __n + ')'; await new Promise((r) => setTimeout(r, 30));
    const __t0 = performance.now(); try { __f(); } catch (e) { console.error(__n, e); window.__bootErr = (window.__bootErr || []).concat(__n + ': ' + (e && e.message || e)); } (window.__stepMs = window.__stepMs || []).push([__n, Math.round(performance.now() - __t0)]); }
  if (window.__bootErr) setTimeout(() => { throw new Error('Some parts did not load: ' + window.__bootErr.join(' | ')); }, 2000);
  console.log("start-up complete");
  camera.position.set(car.x, car.y + 40, car.z - 40);
  $('load').style.display = 'none';
  renderer.setAnimationLoop((__tms) => { if (window.__fpsCap && __tms - (window.__lastF || 0) < 1000 / window.__fpsCap - 3) return; window.__lastF = __tms;
    const dt = Math.min(clock.getDelta(), 0.05);
    const info = stepCar(dt); stepTraffic(dt); hustle(dt, info); tick090(dt); tickLook(); if (PL.onFoot) footCamera(dt); else stepCamera(dt); postCam(dt); adaptRes(dt); updateChunks(dt); carTick(dt); tick120(dt); tickCrowd(dt); tick150(dt); tick160(dt); tick180(dt); tick200(dt); tick201(dt); tick204(dt); tick210(dt);
    hudT += dt; if (hudT > 0.15) { hudT = 0; $('speed').innerHTML = `${Math.round(Math.abs(car.speed) * 3.6)}<small> km/h</small>`; $('zone').textContent = '📍 ' + zoneName(info.road); drawMinimap(); }
    renderFrame();
  });
}
