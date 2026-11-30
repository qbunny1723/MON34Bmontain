// 登頂山：100 格山路的佈局與山體建模。
// 佈局由藤蔓反推：每條藤蔓都從下面那層路接到「正上方」那層路（tests/vine_layout.cjs 驗證）。
//   L0、L1 每圈 25 格  → 7 正上方是 32
//   33 之後髮夾彎往回（L2）→ 50 回到 18 正上方
//   51 之後髮夾彎轉回（L3）→ 56 在 47 正上方
//   L3、L4 每圈 23 格  → 88 在 65 正上方
//   98、99 往山中心爬，100 是山尖的登頂平台
import * as THREE from 'three';
import { mat } from './models.js';

export const LEVEL_R = [7.4, 6.3, 5.25, 4.3, 3.4, 2.3];
export const LEVEL_DY = 1.15;
const lerp = (a, b, t) => a + (b - a) * t;
export const rOf = L => { const i = Math.min(4, Math.floor(L)); return lerp(LEVEL_R[i], LEVEL_R[i + 1], L - i); };
export const yOf = L => 0.3 + L * LEVEL_DY;
export const SUMMIT_Y = yOf(5) + 0.45;
export const TYPE_NAME = { dirt: '土路', road: '馬路', stone: '石階' };

// ---------- 佈局 ----------
export function planCell(n) {
  let L, th;
  if (n <= 33) th = (n - 1) / 25;
  else if (n === 34) th = 32 / 25 + 0.025;
  else if (n <= 51) th = 32 / 25 - (n - 35) / 25;
  else if (n === 52) th = 16 / 25 - 0.025;
  else th = 16 / 25 + (n - 53) / 23;
  if (n <= 12) L = 0;
  else if (n <= 16) L = (n - 12) / 5;
  else if (n <= 33) L = 1;
  else if (n === 34) L = 1.5;
  else if (n <= 51) L = 2;
  else if (n === 52) L = 2.5;
  else if (n <= 69) L = 3;
  else if (n <= 74) L = 3 + (n - 69) / 6;
  else if (n <= 92) L = 4;
  else if (n <= 98) L = 4 + (n - 92) / 6;   // 和 70–74 那段坡正好隔一圈
  else L = 5;
  const type = n <= 16 ? 'dirt' : n <= 33 ? 'road' : n === 34 ? 'stone' : n <= 51 ? 'dirt' : n === 52 ? 'stone'
    : n <= 69 ? 'road' : n <= 74 ? 'stone' : n <= 92 ? 'dirt' : 'stone';
  return { n, L, th, type };
}
const wig = (th, type) => type === 'dirt' ? 0.18 * Math.sin(th * Math.PI * 2 * 7) : 0;
const place = (L, th, type) => { const r = rOf(L) + wig(th, type), a = th * Math.PI * 2; return { x: Math.sin(a) * r, y: yOf(L), z: Math.cos(a) * r }; };

export function buildLayout() {
  const plan = []; for (let n = 1; n <= 100; n++) plan.push(planCell(n));
  const cells = plan.map(p => ({ ...p, ...place(p.L, p.th, p.type) }));
  { const a = cells[98].th * Math.PI * 2; Object.assign(cells[98], { x: Math.sin(a) * 1.25, z: Math.cos(a) * 1.25, y: yOf(5) + 0.22 }); }
  Object.assign(cells[99], { x: 0, z: 0, y: SUMMIT_Y });
  const raw = [];
  for (let i = 0; i < 99; i++) {
    const a = plan[i], b = plan[i + 1];
    for (let s = 0; s < 16; s++) {
      const t = s / 16, type = t < 0.5 ? a.type : b.type, L = lerp(a.L, b.L, t);
      if (i >= 97) { const A = cells[i], B = cells[i + 1]; raw.push({ x: lerp(A.x, B.x, t), y: lerp(A.y, B.y, t), z: lerp(A.z, B.z, t), type, L }); continue; }
      raw.push({ ...place(L, lerp(a.th, b.th, t), type), type, L });
    }
  }
  raw.push({ ...cells[99], L: 5 });
  // 每格的朝向：沿路方向；往回走的路段轉 180°，格號從山外側看都是正的
  cells.forEach((c, i) => {
    const a = cells[Math.max(0, i - 1)], b = cells[Math.min(99, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, dxz = Math.hypot(dx, dz) || 1e-6;
    const ccw = (c.x * dz - c.z * dx) < 0;
    c.dir = { x: dx / dxz, z: dz / dxz };
    c.yaw = Math.atan2(-dz, dx) + (ccw ? 0 : Math.PI);
    c.pitch = c.type === 'stone' ? 0 : THREE.MathUtils.clamp(Math.atan2(b.y - a.y, dxz), -0.35, 0.35);
    c.top = c.y + (c.n === 100 ? 0.15 : c.type === 'stone' ? 0.1 : 0.075);
    const near = Math.min(Math.hypot(c.x - a.x, c.z - a.z, c.y - a.y) || 9, Math.hypot(c.x - b.x, c.z - b.z, c.y - b.y) || 9);
    c.len = THREE.MathUtils.clamp(near * 0.9, 0.7, 1.6);
  });
  const out = [null, ...cells];   // 1 起算
  return { cells: out, raw };
}

// ---------- 地形 ----------
const prof = [[0, SUMMIT_Y - 0.15], [1.0, SUMMIT_Y - 0.18], [LEVEL_R[5] - 0.4, yOf(5) - 0.05]];
for (let L = 5; L >= 0; L--) prof.push([LEVEL_R[L] + 0.15, yOf(L) - 0.12]);
prof.push([LEVEL_R[0] + 2.6, -0.5], [LEVEL_R[0] + 9, -1.2], [80, -1.2]);
const profile = r => { for (let i = 1; i < prof.length; i++) if (r <= prof[i][0]) { const [r0, y0] = prof[i - 1], [r1, y1] = prof[i]; return lerp(y0, y1, (r - r0) / (r1 - r0)); } return -1.2; };
const noise = (x, z) => Math.sin(x * 0.9 + Math.sin(z * 0.6) * 1.8) * 0.5 + Math.sin(z * 1.3 - x * 0.5) * 0.4 + Math.sin((x + z) * 2.6) * 0.12;
const base = (x, z) => { const r = Math.hypot(x, z); return profile(r) + noise(x, z) * (r < LEVEL_R[0] + 1 ? 0.35 : 0.6); };

export function buildMountain(scene, board, opts = {}) {
  const { cells, raw } = buildLayout();
  const samp = raw.filter((_, i) => i % 2 === 0);
  const carve = (x, z, h) => {
    let best = 1e9, py = 0;
    for (const p of samp) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; py = p.y; } }
    const d = Math.sqrt(best);
    if (d < 1.6) { const w = d < 0.6 ? 1 : 1 - (d - 0.6) / 1.0; const s = w * w * (3 - 2 * w); const target = py - 0.12; return { h: h > target ? lerp(h, target, s) : lerp(h, target, s * 0.85), d }; }
    return { h, d };
  };
  const hAt = (x, z) => carve(x, z, base(x, z));
  const tmp = new THREE.Color();
  const groups = { terrain: new THREE.Group(), road: new THREE.Group(), decor: new THREE.Group() };
  Object.values(groups).forEach(g => scene.add(g));

  // 地形網格
  const seg = opts.low ? 150 : 220;
  const G = new THREE.PlaneGeometry(70, 70, seg, seg); G.rotateX(-Math.PI / 2);
  const pos = G.attributes.position, hs = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) { const c = hAt(pos.getX(i), pos.getZ(i)); hs[i] = c.h; pos.setY(i, c.h); }
  G.computeVertexNormals();
  const nor = G.attributes.normal, cols = [];
  for (let i = 0; i < pos.count; i++) {
    const h = hs[i], ny = nor.getY(i), n = noise(pos.getX(i) * 4, pos.getZ(i) * 4);
    if (h > SUMMIT_Y - 0.5) tmp.set('#e9eeee');
    else if (ny < 0.6) tmp.set(n > 0 ? '#8c8a84' : '#77746b');
    else if (h > yOf(3.5)) tmp.set(n > 0 ? '#86907a' : '#6f8a50');
    else if (h < -0.6) tmp.set('#8fa86a');
    else tmp.set(n > 0.2 ? '#5f8a3e' : n > -0.3 ? '#6f9a48' : '#7da553');
    cols.push(tmp.r, tmp.g, tmp.b);
  }
  G.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  const terrain = new THREE.Mesh(G, new THREE.MeshLambertMaterial({ vertexColors: true }));
  terrain.receiveShadow = true; terrain.castShadow = true; groups.terrain.add(terrain);

  // 連續路面（土路、馬路）
  const HALF = { dirt: 0.5, road: 0.58 };
  const surfMat = { dirt: new THREE.MeshLambertMaterial({ map: surfTex('dirt') }), road: new THREE.MeshLambertMaterial({ map: surfTex('road') }) };
  const edgeMat = { dirt: mat('#6e4a2a'), road: mat('#3a3c40') };
  const buildStrip = (pts, type) => {
    const half = HALF[type], P = [], UV = [], top = [], side = [];
    let len = 0;
    pts.forEach((p, i) => {
      const q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
      let tx = q.x - o.x, tz = q.z - o.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const nx = -tz * half, nz = tx * half;
      if (i) len += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y, p.z - pts[i - 1].z);
      P.push(p.x + nx, p.y + 0.07, p.z + nz, p.x - nx, p.y + 0.07, p.z - nz, p.x + nx, p.y - 0.16, p.z + nz, p.x - nx, p.y - 0.16, p.z - nz);
      UV.push(0, len / 2, 1, len / 2, 0, len / 2, 1, len / 2);
      if (i < pts.length - 1) { const a = i * 4, b = a + 4; top.push(a, b, a + 1, a + 1, b, b + 1); side.push(a, a + 2, b, b, a + 2, b + 2, a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setIndex([...top, ...side]); g.addGroup(0, top.length, 0); g.addGroup(top.length, side.length, 1); g.computeVertexNormals();
    const m = new THREE.Mesh(g, [surfMat[type], edgeMat[type]]); m.castShadow = true; m.receiveShadow = true; groups.road.add(m);
  };
  {
    const runs = [];
    raw.forEach((p, i) => { if (!runs.length || p.type !== runs[runs.length - 1].type) runs.push({ type: p.type, a: i, b: i }); else runs[runs.length - 1].b = i; });
    runs.forEach((r, k) => {
      if (r.type === 'stone') return;
      const prev = runs[k - 1], next = runs[k + 1];
      const a = prev ? Math.max(0, r.a - (prev.type === 'stone' ? 6 : 1)) : r.a;
      const b = next ? Math.min(raw.length - 1, r.b + (next.type === 'stone' ? 6 : 1)) : r.b;
      buildStrip(raw.slice(a, b + 1), r.type);
    });
  }

  // 格號印記與石階
  const kindOf = opts.kindOf || (() => 'none');
  const labelMats = [];
  const stoneSide = mat('#93918a'), nose = mat('#6f6c64'), post = mat('#f4f4f0'), red = mat('#d8452f');
  for (let n = 1; n <= 100; n++) {
    const c = cells[n], kind = kindOf(n);
    const grp = new THREE.Group(); grp.position.set(c.x, c.y, c.z); grp.rotation.set(0, c.yaw, c.pitch, 'YZX');
    if (n === 100) {
      const lm = new THREE.MeshLambertMaterial({ map: stoneTex(100, kind), emissive: new THREE.Color('#ffd27a'), emissiveIntensity: 0 });
      grp.rotation.set(0, Math.atan2(cells[99].x, cells[99].z) + Math.PI / 2, 0);
      grp.add(new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.95, 0.3, 32), [stoneSide, lm, stoneSide]));
      labelMats[n] = lm;
    } else if (c.type === 'stone') {
      const lm = new THREE.MeshLambertMaterial({ map: stoneTex(n, kind), emissive: new THREE.Color('#ffd27a'), emissiveIntensity: 0 });
      grp.add(new THREE.Mesh(new THREE.BoxGeometry(c.len, 0.2, 1.05), [stoneSide, stoneSide, lm, stoneSide, stoneSide, stoneSide]));
      const riser = new THREE.Mesh(new THREE.BoxGeometry(c.len * 0.98, 0.5, 1.0), stoneSide); riser.position.y = -0.35; grp.add(riser);
      const ns = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.22, 1.07), nose); ns.position.x = -c.len / 2; grp.add(ns);
      labelMats[n] = lm;
    } else {
      const lm = new THREE.MeshLambertMaterial({ map: numTex(n, c.type, kind), transparent: true, polygonOffset: true, polygonOffsetFactor: -2, emissive: new THREE.Color('#ffd27a'), emissiveIntensity: 0 });
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), lm);
      decal.rotation.x = -Math.PI / 2; decal.position.y = 0.072; decal.receiveShadow = true; grp.add(decal);
      labelMats[n] = lm;
      if (c.type === 'road') {
        const o = outward(c);
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.32, 0.08), post); p.position.set(c.x + o.x * 0.66, c.y + 0.18, c.z + o.z * 0.66);
        const st = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.05, 0.09), red); st.position.copy(p.position).add(new THREE.Vector3(0, 0.1, 0));
        groups.road.add(p, st);
      }
    }
    grp.traverse(m => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    groups.road.add(grp);
  }

  // 藤蔓：根部長在路外緣，往上一層接到正上方那格
  const vines = [];
  const vineMat = mat('#3f7a2e', { roughness: 0.8 });
  const leafGeo = new THREE.SphereGeometry(0.1, 8, 6); leafGeo.scale(1.6, 0.25, 0.8);
  for (const [a, b] of Object.entries(board.vines)) {
    const A = cells[a], B = cells[b], oa = outward(A), ob = outward(B);
    const p0 = new THREE.Vector3(A.x + oa.x * 0.42, A.top + 0.03, A.z + oa.z * 0.42), p3 = new THREE.Vector3(B.x + ob.x * 0.42, B.top + 0.03, B.z + ob.z * 0.42);
    const p1 = p0.clone().add(new THREE.Vector3(oa.x * 0.55, 0.5, oa.z * 0.55));
    const p2 = p3.clone().add(new THREE.Vector3(ob.x * 1.1, 0.2, ob.z * 1.1));
    const curve = new THREE.CubicBezierCurve3(p0, p1, p2, p3);
    const group = new THREE.Group();
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.07, 8, false), vineMat); tube.castShadow = true; group.add(tube);
    const leaves = [];
    for (let i = 1; i < 12; i++) {
      const pv = new THREE.Group(); pv.position.copy(curve.getPointAt(i / 12));
      const lf = new THREE.Mesh(leafGeo, mat(i % 2 ? '#6fae46' : '#8cc35a')); lf.position.x = 0.1 * (i % 2 ? 1 : -1);
      pv.rotation.set(i, i * 2.1, i * 0.7); pv.add(lf); group.add(pv); leaves.push(pv);
    }
    scene.add(group);
    vines.push({ from: +a, to: b, curve, leaves, group, tube });
  }

  // 植被與岩石（InstancedMesh）
  const avoid = opts.avoid || [];
  let s0 = 11; const rnd = () => (s0 = (s0 * 16807) % 2147483647) / 2147483647;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
  const inst = [];
  const scatter = (geo, material, count, ok, scl, color, rmax = LEVEL_R[0] + 11) => {
    const im = new THREE.InstancedMesh(geo, material, count); let k = 0, tries = 0;
    while (k < count && tries < count * 20) {
      tries++; const r = Math.sqrt(rnd()) * rmax, a = rnd() * 6.283, x = Math.sin(a) * r, z = Math.cos(a) * r, c = hAt(x, z);
      if (!ok(c, r) || avoid.some(([ax, az, ar]) => Math.hypot(x - ax, z - az) < ar)) continue;
      m4.compose(new THREE.Vector3(x, c.h - 0.05, z), q.setFromAxisAngle(Y, rnd() * 6), scl(sc)); im.setMatrixAt(k, m4);
      if (color) im.setColorAt(k, tmp.set(color()));
      k++;
    }
    im.count = k; im.userData.full = k; im.castShadow = true; im.receiveShadow = true; groups.decor.add(im); inst.push(im); return im;
  };
  const pine = new THREE.ConeGeometry(0.45, 1.1, 7); pine.translate(0, 0.95, 0);
  const pine2 = new THREE.ConeGeometry(0.33, 0.8, 7); pine2.translate(0, 1.45, 0);
  const trunk = new THREE.CylinderGeometry(0.07, 0.1, 0.6, 5); trunk.translate(0, 0.3, 0);
  const leaf = new THREE.IcosahedronGeometry(0.6, 0); leaf.translate(0, 1.05, 0);
  const treeOk = (c, r) => c.d > 1.3 && c.h < yOf(3.2) && (r > LEVEL_R[0] + 1.2 || c.d > 1.5);
  const pal = () => ['#2f5a34', '#3d6b3a', '#4a7a3c', '#29502e'][Math.floor(rnd() * 4)];
  const tS = s => s.setScalar(0.55 + rnd() * 0.7).multiply(new THREE.Vector3(1, 0.9 + rnd() * 0.5, 1));
  const nT = opts.low ? 160 : 340;
  s0 = 11; scatter(pine, mat('#ffffff', { flatShading: true }), nT, treeOk, tS, pal);
  s0 = 11; scatter(pine2, mat('#ffffff', { flatShading: true }), nT, treeOk, tS, pal);
  s0 = 11; scatter(trunk, mat('#5a3d26'), nT, treeOk, tS);
  const leafOk = c => c.d > 1.5 && c.h < yOf(1.5);
  s0 = 77; scatter(leaf, mat('#ffffff', { flatShading: true }), 150, leafOk, s => s.setScalar(0.7 + rnd() * 0.6), () => ['#5f9a3e', '#6fae46', '#4f8a34'][Math.floor(rnd() * 3)]);
  s0 = 77; scatter(trunk, mat('#6b4a2e'), 150, leafOk, s => s.setScalar(0.7 + rnd() * 0.6));
  const grass = new THREE.ConeGeometry(0.08, 0.34, 4); grass.translate(0, 0.15, 0);
  s0 = 5; const grassIM = scatter(grass, mat('#ffffff'), opts.low ? 900 : 2600, c => c.d > 0.75 && c.h < yOf(4), s => s.setScalar(0.7 + rnd() * 0.9), () => rnd() > 0.5 ? '#86b25a' : '#9cc46a');
  grassIM.castShadow = false;
  const rock = new THREE.DodecahedronGeometry(0.28, 0);
  s0 = 9; scatter(rock, mat('#8a877f', { flatShading: true }), 200, c => c.d > 0.95 && c.h > yOf(2), s => s.set(0.6 + rnd(), 0.5 + rnd() * 0.6, 0.6 + rnd()), null, LEVEL_R[0]);

  return { cells, raw, labelMats, vines, groups, instanced: inst, hAt };
}

export function outward(c) {
  const r = Math.hypot(c.x, c.z) || 1;
  return { x: c.x / r, z: c.z / r };
}

// ---------- 貼圖 ----------
const KIND_TAG = { vine: ['藤', '#3f7a2e'], rock: ['石', '#5b5752'], animal: ['獸', '#7a4f2c'], supply: ['補', '#2a5c9a'], goal: ['終', '#b0521a'], start: ['起', '#6b4a2e'] };
function surfTex(type) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256; const g = c.getContext('2d');
  if (type === 'dirt') {
    g.fillStyle = '#9a6a3e'; g.fillRect(0, 0, 128, 256);
    for (let i = 0; i < 500; i++) { g.fillStyle = `rgba(${Math.random() > 0.5 ? '60,35,15' : '200,160,110'},${0.12 + Math.random() * 0.2})`; g.fillRect(Math.random() * 128, Math.random() * 256, 2 + Math.random() * 3, 2); }
    g.fillStyle = 'rgba(70,42,20,.18)'; g.fillRect(30, 0, 14, 256); g.fillRect(84, 0, 14, 256);
    g.fillStyle = 'rgba(95,130,60,.55)'; g.fillRect(0, 0, 7, 256); g.fillRect(121, 0, 7, 256);
  } else {
    g.fillStyle = '#4f5256'; g.fillRect(0, 0, 128, 256);
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.06})`; g.fillRect(Math.random() * 128, Math.random() * 256, 2, 2); }
    g.fillStyle = '#e9e9e4'; g.fillRect(6, 0, 4, 256); g.fillRect(118, 0, 4, 256);
    g.fillStyle = '#f1d34a'; g.fillRect(61, 0, 6, 128);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function drawNumber(g, n, size, fill, stroke, tag) {
  g.font = `bold ${size}px "Segoe UI","Microsoft JhengHei",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const y = tag ? 54 : 66;
  if (stroke) { g.lineWidth = 8; g.strokeStyle = stroke; g.strokeText(n, 64, y); }
  g.fillStyle = fill; g.fillText(n, 64, y);
  if (tag) {
    g.fillStyle = tag[1]; g.beginPath(); g.roundRect(36, 92, 56, 30, 8); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold 22px "Microsoft JhengHei",sans-serif'; g.fillText(tag[0], 64, 108);
  }
}
function numTex(n, type, kind) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const tag = KIND_TAG[kind];
  if (tag) { g.strokeStyle = tag[1]; g.lineWidth = 7; g.beginPath(); g.roundRect(6, 6, 116, 116, 18); g.stroke(); }
  drawNumber(g, n, tag ? 56 : 66, type === 'road' ? '#ffffff' : '#3a2412', type === 'road' ? 'rgba(30,30,32,.9)' : 'rgba(240,222,190,.9)', tag);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function stoneTex(n, kind) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#b9b6ad'; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(80,75,65,.35)'; g.lineWidth = 2; for (let i = 0; i < 4; i++) { g.beginPath(); g.moveTo(0, 26 + i * 28); g.lineTo(128, 18 + i * 32); g.stroke(); }
  const tag = KIND_TAG[kind];
  if (tag) { g.strokeStyle = tag[1]; g.lineWidth = 8; g.strokeRect(5, 5, 118, 118); }
  drawNumber(g, n, n >= 100 ? 50 : tag ? 56 : 64, '#2d2219', null, tag);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
