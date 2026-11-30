// 程序化模型：森旅者棋偶、林間動物、雙骰、藤蔓、補給帳篷、落石、樹、路標、木樁盤
import * as THREE from 'three';

const mats = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, ...opts }));
  return mats.get(key);
}

// 圓角方塊：把細分方塊的頂點推成倒角（保留每面 UV，可配 6 面材質）
export function roundedBox(w, h, d, r = 0.08, seg = 3) {
  const g = new THREE.BoxGeometry(w, h, d, seg * 2, seg * 2, seg * 2);
  const p = g.attributes.position;
  const v = new THREE.Vector3(), inner = new THREE.Vector3(w / 2 - r, h / 2 - r, d / 2 - r);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const c = new THREE.Vector3(
      THREE.MathUtils.clamp(v.x, -inner.x, inner.x),
      THREE.MathUtils.clamp(v.y, -inner.y, inner.y),
      THREE.MathUtils.clamp(v.z, -inner.z, inner.z));
    const dir = v.clone().sub(c);
    if (dir.lengthSq() > 1e-9) v.copy(c.add(dir.normalize().multiplyScalar(r)));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

function shadowy(obj) {
  obj.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return obj;
}

// ---------- 森旅者 ----------
function flagShape(kind) {
  const s = new THREE.Shape();
  if (kind === 'triangle') { s.moveTo(0, 0); s.lineTo(0.32, -0.09); s.lineTo(0, -0.2); }
  else if (kind === 'square') { s.moveTo(0, 0); s.lineTo(0.28, 0); s.lineTo(0.28, -0.2); s.lineTo(0, -0.2); }
  else if (kind === 'swallow') { s.moveTo(0, 0); s.lineTo(0.32, 0); s.lineTo(0.2, -0.1); s.lineTo(0.32, -0.2); s.lineTo(0, -0.2); }
  else { s.moveTo(0, 0); s.lineTo(0.42, -0.06); s.lineTo(0, -0.14); }
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.015, bevelEnabled: false });
}

export function makeHiker(color, flagKind) {
  const root = new THREE.Group();
  const body = new THREE.Group(); // 走路時整體上下彈跳
  root.add(body);
  const c = new THREE.Color(color);
  const shirt = mat(color, { roughness: 0.6 });
  const dark = mat('#3b3027');
  const skin = mat('#f1c9a0', { roughness: 0.55 });

  // 底座（原作的紙板底座）＋色環
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 24), mat('#8a6a48'));
  base.position.y = 0.025; root.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 8, 28), mat(color, { emissive: c, emissiveIntensity: 0.25 }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.055; root.add(ring);

  const mkLeg = (x) => {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.3, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.16, 4, 8), dark);
    leg.position.y = -0.11; pivot.add(leg);
    const boot = new THREE.Mesh(roundedBox(0.09, 0.06, 0.13, 0.02, 1), mat('#5a3a22'));
    boot.position.set(0, -0.22, 0.02); pivot.add(boot);
    body.add(pivot); return pivot;
  };
  const legL = mkLeg(-0.06), legR = mkLeg(0.06);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.16, 6, 14), shirt);
  torso.position.y = 0.44; body.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.095, 18, 14), skin);
  head.position.y = 0.66; body.add(head);
  const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.018, 20), mat('#c98a3a'));
  hatBrim.position.y = 0.72; body.add(hatBrim);
  const hatTop = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.08, 16), mat('#c98a3a'));
  hatTop.position.y = 0.77; body.add(hatTop);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.02, 16), shirt);
  band.position.y = 0.745; body.add(band);
  const pack = new THREE.Mesh(roundedBox(0.18, 0.22, 0.1, 0.03, 2), mat('#6b5a3a'));
  pack.position.set(0, 0.46, -0.13); body.add(pack);
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.2, 10), mat('#a7c084'));
  roll.rotation.z = Math.PI / 2; roll.position.set(0, 0.59, -0.14); body.add(roll);
  const mkArm = (x) => {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.53, 0);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.14, 4, 8), shirt);
    arm.position.y = -0.09; pivot.add(arm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), skin);
    hand.position.y = -0.18; pivot.add(hand);
    body.add(pivot); return pivot;
  };
  const armL = mkArm(-0.14), armR = mkArm(0.14);
  // 背包上的隊旗（形狀＋顏色雙重辨識）
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.55, 6), mat('#e8d8b0'));
  pole.position.set(0.07, 0.75, -0.15); body.add(pole);
  const flagPivot = new THREE.Group(); flagPivot.position.set(0.07, 1.0, -0.15); body.add(flagPivot);
  const flag = new THREE.Mesh(flagShape(flagKind), mat(color, { side: THREE.DoubleSide, roughness: 0.9 }));
  flagPivot.add(flag);
  // 臉朝 +z：眼睛
  for (const x of [-0.035, 0.035]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.013, 6, 6), mat('#222'));
    eye.position.set(x, 0.675, 0.085); body.add(eye);
  }
  shadowy(root);
  return { root, body, legL, legR, armL, armR, flagPivot, ring };
}

// ---------- 林間動物（小熊） ----------
export function makeAnimal() {
  const root = new THREE.Group();
  const fur = mat('#7a4f2c', { roughness: 0.95 });
  const light = mat('#c79a6a');
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 14), fur);
  body.scale.set(1.25, 0.9, 0.9); body.position.y = 0.24; root.add(body);
  const headPivot = new THREE.Group(); headPivot.position.set(0.22, 0.34, 0); root.add(headPivot);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), fur); headPivot.add(head);
  const snout = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), light);
  snout.position.set(0.1, -0.03, 0); snout.scale.set(1.2, 0.8, 1); headPivot.add(snout);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), mat('#1d1410'));
  nose.position.set(0.17, -0.01, 0); headPivot.add(nose);
  for (const z of [-0.07, 0.07]) {
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), fur);
    ear.position.set(-0.02, 0.1, z); headPivot.add(ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 6), mat('#111'));
    eye.position.set(0.09, 0.03, z * 0.6); headPivot.add(eye);
  }
  const legs = [];
  for (const [x, z] of [[0.13, 0.09], [0.13, -0.09], [-0.13, 0.09], [-0.13, -0.09]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.16, z);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.08, 4, 8), fur);
    leg.position.y = -0.08; pivot.add(leg); root.add(pivot); legs.push(pivot);
  }
  shadowy(root);
  return { root, headPivot, legs };
}

// ---------- 骰子 ----------
const PIPS = { 1: [[.5, .5]], 2: [[.27, .27], [.73, .73]], 3: [[.25, .25], [.5, .5], [.75, .75]],
  4: [[.27, .27], [.73, .27], [.27, .73], [.73, .73]], 5: [[.25, .25], [.75, .25], [.5, .5], [.25, .75], [.75, .75]],
  6: [[.28, .22], [.72, .22], [.28, .5], [.72, .5], [.28, .78], [.72, .78]] };
function faceTex(v, bg, pip) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const g = cv.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 128, 128);
  g.fillStyle = v === 1 ? '#c8322b' : pip;
  for (const [x, y] of PIPS[v]) { g.beginPath(); g.arc(x * 128, y * 128, v === 1 ? 17 : 12, 0, Math.PI * 2); g.fill(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
// BoxGeometry 材質順序 +x,-x,+y,-y,+z,-z → 點數 2,5,1,6,3,4（對面和為 7）
const FACE_VALUES = [2, 5, 1, 6, 3, 4];
export function makeDie(bg = '#fff4ec', pip = '#3a2a22') {
  const mats6 = FACE_VALUES.map(v => new THREE.MeshStandardMaterial({ map: faceTex(v, bg, pip), roughness: 0.45 }));
  const m = new THREE.Mesh(roundedBox(0.42, 0.42, 0.42, 0.07, 3), mats6);
  m.castShadow = true;
  return m;
}
// 讓點數 v 朝上的姿態
export function dieQuat(v, yaw = 0) {
  const e = new THREE.Euler();
  if (v === 1) e.set(0, 0, 0);
  else if (v === 6) e.set(Math.PI, 0, 0);
  else if (v === 2) e.set(0, 0, Math.PI / 2);
  else if (v === 5) e.set(0, 0, -Math.PI / 2);
  else if (v === 3) e.set(-Math.PI / 2, 0, 0);
  else e.set(Math.PI / 2, 0, 0);
  const q = new THREE.Quaternion().setFromEuler(e);
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw).multiply(q);
}

// ---------- 木樁盤 ----------
function barkTex() {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = '#6b4a2e'; g.fillRect(0, 0, 256, 64);
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = `rgba(${40 + Math.random() * 30},${25 + Math.random() * 20},15,0.6)`;
    g.lineWidth = 1 + Math.random() * 3;
    const x = Math.random() * 256; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (Math.random() - 0.5) * 12, 64); g.stroke();
  }
  const t = new THREE.CanvasTexture(cv); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
}
function ringsTex() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const g = cv.getContext('2d');
  g.fillStyle = '#d8b07a'; g.fillRect(0, 0, 256, 256);
  for (let r = 8; r < 128; r += 9 + Math.random() * 5) {
    g.strokeStyle = 'rgba(140,95,50,0.45)'; g.lineWidth = 2;
    g.beginPath(); g.arc(128 + Math.random() * 3, 128, r, 0, Math.PI * 2); g.stroke();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function makeStump() {
  const g = new THREE.Group();
  const side = new THREE.MeshStandardMaterial({ map: barkTex(), roughness: 0.95 });
  side.map.repeat.set(3, 1);
  const top = new THREE.MeshStandardMaterial({ map: ringsTex(), roughness: 0.85 });
  const stump = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.45, 40), [side, top, side]);
  stump.position.y = 0.225; g.add(stump);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.06, 8, 48), mat('#5a3a22'));
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.46; g.add(rim);
  return shadowy(g);
}

// ---------- 藤蔓 ----------
export function makeVine(a, b) {
  const g = new THREE.Group();
  const A = new THREE.Vector3(a.x, a.y + 0.15, a.z), B = new THREE.Vector3(b.x, b.y + 0.15, b.z);
  const mid = A.clone().lerp(B, 0.5); mid.y += 1.0 + A.distanceTo(B) * 0.06;
  const q1 = A.clone().lerp(mid, 0.5); q1.x += 0.4; q1.y += 0.2;
  const q2 = mid.clone().lerp(B, 0.5); q2.x -= 0.4; q2.y += 0.2;
  const curve = new THREE.CatmullRomCurve3([A, q1, mid, q2, B]);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 80, 0.06, 8, false), mat('#3f7a2e', { roughness: 0.8 }));
  g.add(tube);
  const leafGeo = new THREE.SphereGeometry(0.1, 8, 6); leafGeo.scale(1.6, 0.25, 0.8);
  const leaves = [];
  const N = Math.max(8, Math.round(curve.getLength() * 2.2));
  for (let i = 1; i < N; i++) {
    const t = i / N, p = curve.getPointAt(t);
    const pivot = new THREE.Group(); pivot.position.copy(p);
    const leaf = new THREE.Mesh(leafGeo, mat(i % 2 ? '#6fae46' : '#8cc35a'));
    leaf.position.x = 0.12 * (i % 2 ? 1 : -1);
    pivot.rotation.set(Math.random(), Math.random() * 6, Math.random() * 0.8);
    pivot.add(leaf); g.add(pivot); leaves.push(pivot);
  }
  shadowy(g);
  return { group: g, curve, leaves, tube };
}

// ---------- 補給帳篷 ----------
export function makeTent() {
  const g = new THREE.Group();
  const tent = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.42, 4), mat('#e07b2a', { flatShading: true }));
  tent.rotation.y = Math.PI / 4; tent.position.y = 0.21; g.add(tent);
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.2), mat('#4a2a14', { side: THREE.DoubleSide }));
  door.position.set(0, 0.1, 0.17); door.rotation.x = -0.35; g.add(door);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.3, 6), mat('#ddd'));
  pole.position.y = 0.5; g.add(pole);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.08), mat('#2f6fd8', { side: THREE.DoubleSide }));
  flag.position.set(0.07, 0.6, 0); g.add(flag);
  const crate = new THREE.Mesh(roundedBox(0.14, 0.1, 0.12, 0.02, 1), mat('#9a7448'));
  crate.position.set(0.3, 0.05, 0.05); g.add(crate);
  return shadowy(g);
}

// ---------- 落石 ----------
export function makeRock(s = 1) {
  const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.16 * s, 0), mat('#8d8a82', { flatShading: true, roughness: 0.95 }));
  m.scale.set(1, 0.8, 0.95);
  return shadowy(m);
}
export function makeRockPile() {
  const g = new THREE.Group();
  [[0, 0.12, 0, 1.1], [0.2, 0.08, 0.06, 0.7], [-0.18, 0.08, 0.05, 0.75], [0.05, 0.27, -0.02, 0.6]].forEach(([x, y, z, s]) => {
    const r = makeRock(s); r.position.set(x, y, z); r.rotation.set(x * 3, y * 7, z); g.add(r);
  });
  return g;
}
// 留置標記：落石休息時掛在棋偶頭上
export function makeRestMarker() {
  const g = new THREE.Group();
  const r = makeRock(0.7); g.add(r);
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 64;
  const c = cv.getContext('2d');
  c.fillStyle = '#5b5752'; c.beginPath(); c.roundRect(2, 2, 124, 60, 18); c.fill();
  c.fillStyle = '#fff'; c.font = 'bold 36px "Microsoft JhengHei",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('休息', 64, 34);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sp.scale.set(0.5, 0.25, 1); sp.position.y = 0.26; sp.renderOrder = 10; g.add(sp);
  return g;
}

// ---------- 樹、路標、終點牌 ----------
export function makePine(h = 1, tint = '#2f5a34') {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * h, 0.07 * h, 0.3 * h, 6), mat('#5a3d26'));
  trunk.position.y = 0.15 * h; g.add(trunk);
  for (let i = 0; i < 3; i++) {
    const cone = new THREE.Mesh(new THREE.ConeGeometry((0.42 - i * 0.1) * h, 0.5 * h, 8), mat(tint, { flatShading: true }));
    cone.position.y = (0.45 + i * 0.28) * h; g.add(cone);
  }
  return g;
}
export function makeMarker() {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.4, 6), mat('#6b4a2e'));
  post.position.y = 0.2; g.add(post);
  const sign = new THREE.Mesh(roundedBox(0.2, 0.09, 0.03, 0.01, 1), mat('#e8792a'));
  sign.position.set(0.05, 0.36, 0); g.add(sign);
  return shadowy(g);
}
export function makeGoalSign() {
  const g = new THREE.Group();
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
  const c = cv.getContext('2d');
  c.fillStyle = '#7a4f2c'; c.fillRect(0, 0, 256, 128);
  c.fillStyle = '#fff3c4'; c.font = 'bold 54px "Microsoft JhengHei",sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText('100 山頂', 128, 66);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const boardMat = new THREE.MeshStandardMaterial({ map: tex, emissive: new THREE.Color('#ffcf4a'), emissiveIntensity: 0, emissiveMap: tex });
  const board = new THREE.Mesh(roundedBox(0.9, 0.42, 0.05, 0.02, 1), [mat('#5a3a22'), mat('#5a3a22'), mat('#5a3a22'), mat('#5a3a22'), boardMat, mat('#5a3a22')]);
  board.position.y = 0.75; g.add(board);
  for (const x of [-0.38, 0.38]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.8, 6), mat('#5a3a22'));
    p.position.set(x, 0.4, -0.03); g.add(p);
  }
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.3, 6), mat('#ddd'));
  pole.position.set(0.55, 0.65, -0.2); g.add(pole);
  const flagPivot = new THREE.Group(); flagPivot.position.set(0.55, 1.25, -0.2); g.add(flagPivot);
  const flag = new THREE.Mesh(flagShape('swallow'), mat('#e8792a', { side: THREE.DoubleSide }));
  flag.scale.setScalar(1.4); flagPivot.add(flag);
  shadowy(g);
  return { group: g, boardMat, flagPivot };
}
