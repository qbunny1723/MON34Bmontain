// 3D 世界：登頂山（山路、地形、道具）、棋偶、攝影機、補間動畫與特效
import * as THREE from 'three';
import * as M from './models.js';
import { buildMountain, LEVEL_R, SUMMIT_Y, outward } from './mountain.js';

const wrapA = a => Math.atan2(Math.sin(a), Math.cos(a));

// ---------------- 補間動畫 ----------------
const tweens = new Set();
export const anim = { speed: 1, instant: false };
const easeIO = t => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);
export function tween(sec, fn, ease = easeIO) {
  return new Promise(res => {
    if (anim.instant || sec <= 0) { fn(1, 1); res(); return; }
    tweens.add({ t: 0, dur: sec / anim.speed, fn, ease, res });
  });
}
export const wait = sec => tween(sec, () => {});
export function finishAll() {
  for (const tw of [...tweens]) { tweens.delete(tw); try { tw.fn(1, 1); } catch (e) { console.warn(e); } tw.res(); }
}
function stepTweens(dt) {
  for (const tw of [...tweens]) {
    tw.t = Math.min(1, tw.t + dt / tw.dur);
    tw.fn(tw.ease(tw.t), tw.t);
    if (tw.t >= 1) { tweens.delete(tw); tw.res(); }
  }
}


export class World {
  constructor(canvas, board, overlay) {
    this.canvas = canvas;
    this.board = board;
    this.overlay = overlay;
    this.kind = n => n === 100 ? 'goal' : n === 1 ? 'start' : board.vines[n] ? 'vine'
      : board.rockfalls.includes(n) ? 'rock' : board.animals.includes(n) ? 'animal'
        : board.supplies.includes(n) ? 'supply' : 'none';
    this.low = false;
    this.autoCam = true;
    this.view = 'play';
    this.pieces = [];
    this.players = [];
    this.clock = new THREE.Clock();
    this.elapsed = 0;

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;

    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color('#cfe0d6');
    s.fog = new THREE.Fog('#cfe0d6', 34, 80);
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    this.rig = { target: new THREE.Vector3(), yaw: 0, pitch: THREE.MathUtils.degToRad(45), dist: 30 };

    this._lights();
    this._mountain();
    this._props();
    this._particles();
    this._dice();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.renderer.setAnimationLoop(() => this._frame());
  }

  // ---------------- 建場 ----------------
  _lights() {
    const s = this.scene;
    s.add(new THREE.HemisphereLight('#d6e6ff', '#56663f', 0.85));
    const key = this.key = new THREE.DirectionalLight('#fff0d4', 2.3);
    key.position.set(-14, 24, 18);
    key.castShadow = true;
    key.shadow.mapSize.set(4096, 4096);
    const c = key.shadow.camera; c.left = -20; c.right = 20; c.top = 20; c.bottom = -20; c.near = 1; c.far = 70;
    key.shadow.bias = -0.0006; key.shadow.normalBias = 0.02;
    s.add(key); s.add(key.target);
    const rim = new THREE.DirectionalLight('#b8d4ff', 0.9);
    rim.position.set(10, 7, -14); s.add(rim);
  }

  _mountain() {
    const STUMP = { x: 0, z: LEVEL_R[0] + 2.3 };
    const m = this.mtn = buildMountain(this.scene, this.board, { kindOf: this.kind, avoid: [[STUMP.x, STUMP.z, 2.0]] });
    this.cells = m.cells;
    this.labelMats = m.labelMats;
    this.vines = m.vines;
    this.stumpAt = { ...STUMP, y: m.hAt(STUMP.x, STUMP.z).h };
    const R0 = LEVEL_R[0] + 1.2;
    this.bounds = { minX: -R0, maxX: R0, minZ: -R0, maxZ: R0, maxY: SUMMIT_Y };
    // 地面延伸到遠處
    const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 48), M.mat('#93ab6c'));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -1.25; ground.receiveShadow = true; this.scene.add(ground);
    // 遠山（低飽和、淡出）
    const peakMat = M.mat('#8e9a94', { flatShading: true, roughness: 1 });
    [[-34, -46, 10, 8], [8, -55, 14, 11], [40, -40, 9, 7], [-52, -12, 8, 6]].forEach(([x, z, r, h]) => {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), peakMat); cone.position.set(x, h / 2 - 1.3, z); this.scene.add(cone);
    });
    // 高亮環（目前玩家腳下）
    this.hiRing = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.46, 32), new THREE.MeshBasicMaterial({ color: '#fff6c0', transparent: true, opacity: 0.85, depthWrite: false }));
    this.hiRing.rotation.x = -Math.PI / 2; this.scene.add(this.hiRing);
    // 給佈局測試讀（tests/vine_layout.cjs）
    window.__layout = {
      cells: this.cells.slice(1).map(c => ({ n: c.n, x: c.x, y: c.y, z: c.z, type: c.type, L: c.L })),
      path: m.raw.map(p => ({ x: p.x, y: p.y, z: p.z })), vines: this.board.vines, pathWidth: 1.1,
    };
  }

  // 道具位置：路內側（靠山壁、上坡側）或外側（下坡側）
  inside(n, d = 0.8) { const c = this.cells[n], o = outward(c); return new THREE.Vector3(c.x - o.x * d, c.y, c.z - o.z * d); }
  outside(n, d = 0.8) { const c = this.cells[n], o = outward(c); return new THREE.Vector3(c.x + o.x * d, c.y, c.z + o.z * d); }
  topY(n) { return this.cells[n].top; }

  _props() {
    const s = this.scene, B = this.board;
    const face = (obj, n) => { const c = this.cells[n]; obj.lookAt(c.x, obj.position.y, c.z); };
    this.rockPiles = {};
    for (const n of B.rockfalls) {
      const p = M.makeRockPile(); p.position.copy(this.inside(n, 0.78)); p.scale.setScalar(0.7); s.add(p); this.rockPiles[n] = p;
    }
    this.animals = {};
    for (const n of B.animals) {
      const a = M.makeAnimal(); a.root.position.copy(this.inside(n, 0.8)); a.root.scale.setScalar(0.85);
      s.add(a.root); this.animals[n] = a; a.home = a.root.position.clone();
      const c = this.cells[n]; a.root.rotation.y = Math.atan2(c.x - a.home.x, c.z - a.home.z) - Math.PI / 2;
    }
    this.tents = {};
    for (const n of B.supplies) {
      const t = M.makeTent(); t.position.copy(this.inside(n, 0.85)); t.scale.setScalar(0.8); face(t, n); s.add(t); this.tents[n] = t;
    }
    // 橘色路標：每 10 格（放在路外緣）
    for (let n = 10; n < 100; n += 10) {
      if (B.supplies.includes(n) || this.cells[n].type === 'road') continue;
      const mk = M.makeMarker(); mk.position.copy(this.outside(n, 0.62)); face(mk, n); s.add(mk);
    }
    // 終點牌：插在山頂平台後緣，面向上山的第 99 格
    const goal = this.goal = M.makeGoalSign();
    const c99 = this.cells[99], o = outward(c99);
    goal.group.position.set(-o.x * 0.55, this.cells[100].top - 0.02, -o.z * 0.55);
    goal.group.rotation.y = Math.atan2(o.x, o.z); goal.group.scale.setScalar(0.85);
    s.add(goal.group);
    // 起點旗
    const st = M.makeMarker(); st.position.copy(this.outside(1, 0.75)); st.scale.setScalar(1.5); s.add(st);
  }

  _particles() {
    const N = 90, pos = new Float32Array(N * 3);
    const rnd = mulberry(3);
    for (let i = 0; i < N; i++) { pos[i * 3] = -14 + rnd() * 28; pos[i * 3 + 1] = rnd() * 5; pos[i * 3 + 2] = -9 + rnd() * 17; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ color: '#fff7d8', size: 0.06, transparent: true, opacity: 0.7, depthWrite: false }));
    this.scene.add(this.dust);
    this.bursts = [];
  }

  _dice() {
    // 木樁盤在前景中央，矮道具
    const st = this.stump = M.makeStump();
    const S0 = this.stumpAt, top = S0.y - 0.05 + 0.315;
    st.position.set(S0.x, S0.y - 0.05, S0.z); st.scale.set(1, 0.7, 0.75);
    this.scene.add(st);
    this.dice = [M.makeDie(), M.makeDie(), M.makeDie('#fff1c2', '#7a3a10')];
    this.diceHome = [new THREE.Vector3(S0.x - 0.45, top + 0.21, S0.z), new THREE.Vector3(S0.x + 0.45, top + 0.21, S0.z), new THREE.Vector3(S0.x, top + 0.21, S0.z)];
    this.dice.forEach((d, i) => { d.position.copy(this.diceHome[i]); d.visible = i < 2; this.scene.add(d); });
    this.dice[0].quaternion.copy(M.dieQuat(1, 0.3)); this.dice[1].quaternion.copy(M.dieQuat(1, -0.4));
  }

  // ---------------- 棋偶 ----------------
  setPlayers(players) {
    for (const p of this.pieces) { this.scene.remove(p.root); p.tag?.remove(); p.marker && this.scene.remove(p.marker); }
    this.pieces = players.map((pl, i) => {
      const h = M.makeHiker(pl.color.hex, pl.color.flag);
      this.scene.add(h.root);
      const tag = document.createElement('div');
      tag.className = 'ptag'; tag.style.setProperty('--c', pl.color.hex);
      tag.innerHTML = `<span class="sym sym-${pl.color.flag}"></span>${escapeHtml(pl.name)}`;
      this.overlay.appendChild(tag);
      const marker = M.makeRestMarker(); marker.visible = false; this.scene.add(marker);
      // 剪影：棋偶在山背面被擋住時，用半透明輪廓透出來
      const gm = new THREE.MeshBasicMaterial({ color: pl.color.hex, transparent: true, opacity: 0.7, depthTest: false, depthWrite: false });
      const ghost = new THREE.Group();
      const gb = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.3, 4, 10), gm); gb.position.y = 0.42;
      const gh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), gm); gh.position.y = 0.72;
      ghost.add(gb, gh); ghost.scale.setScalar(1.6); gb.renderOrder = gh.renderOrder = 20; ghost.visible = false; h.root.add(ghost);
      return { ...h, tag, marker, ghost, idx: i, cell: pl.pos };
    });
    this.players = players;
  }

  slotFor(i, players) {
    const p = players[i];
    const same = players.map((q, j) => j).filter(j => players[j].pos === p.pos);
    const c = this.cells[p.pos];
    if (same.length === 1) return new THREE.Vector3(c.x, c.top, c.z);
    const k = same.indexOf(i);
    const offs = same.length === 2 ? [[-0.2, 0], [0.2, 0]] : [[-0.2, 0.18], [0.2, 0.18], [-0.2, -0.2], [0.2, -0.2]];
    const [ox, oz] = offs[k];
    const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw);
    return new THREE.Vector3(c.x + ox * cos + oz * sin, c.top, c.z - ox * sin + oz * cos);
  }

  snap(state) {
    if (this.pieces.length !== state.players.length) this.setPlayers(state.players);
    state.players.forEach((pl, i) => {
      const pc = this.pieces[i];
      pc.root.position.copy(this.slotFor(i, state.players));
      pc.root.rotation.y = 0; pc.cell = pl.pos;
      pc.body.position.y = 0; pc.legL.rotation.x = pc.legR.rotation.x = 0;
      pc.marker.visible = pl.skip;
    });
    this.players = state.players;
    this.goalGlow(state.phase === 'over' ? 1 : 0);
    Object.values(this.animals).forEach(a => { a.root.position.copy(a.home); a.root.scale.setScalar(1); });
    this.hilite = state.current;
    const fp = state.current != null ? state.current : state.winner;
    this.focusN = fp != null ? state.players[fp].pos : 1;
  }

  async settle(state) {
    const from = this.pieces.map(p => p.root.position.clone());
    const to = state.players.map((_, i) => this.slotFor(i, state.players));
    await tween(0.25, t => this.pieces.forEach((p, i) => p.root.position.lerpVectors(from[i], to[i], t)));
    this.snap(state);
  }

  // 逐格跳躍；path = 依序經過的格號
  async hop(i, path, { per = 0.2, back = false } = {}) {
    const pc = this.pieces[i];
    for (const n of path) {
      const c = this.cells[n];
      const a = pc.root.position.clone();
      const b = new THREE.Vector3(c.x, c.top, c.z);
      const yaw = Math.atan2(b.x - a.x, b.z - a.z) + (back ? Math.PI : 0);
      pc.root.rotation.y = yaw;
      await tween(per, (t, raw) => {
        pc.root.position.lerpVectors(a, b, raw);
        pc.root.position.y += Math.sin(Math.PI * raw) * 0.22;
        const sw = Math.sin(raw * Math.PI * 2) * 0.7;
        pc.legL.rotation.x = sw; pc.legR.rotation.x = -sw; pc.armL.rotation.x = -sw * 0.6; pc.armR.rotation.x = sw * 0.6;
      }, x => x);
      pc.cell = n;
      this.onStep?.(i, n);
    }
    pc.legL.rotation.x = pc.legR.rotation.x = pc.armL.rotation.x = pc.armR.rotation.x = 0;
    pc.root.rotation.y = 0;
  }

  async climbVine(i, from) {
    const v = this.vines.find(x => x.from === from);
    const pc = this.pieces[i];
    v.leaves.forEach(l => (l.userData.glow = 1));
    const start = pc.root.position.clone();
    await tween(0.25, t => pc.root.position.lerpVectors(start, v.curve.getPointAt(0), t));
    await tween(1.1, t => {
      const p = v.curve.getPointAt(t);
      pc.root.position.copy(p);
      const sw = Math.sin(t * Math.PI * 10) * 0.9;
      pc.armL.rotation.x = -2.6 + sw * 0.4; pc.armR.rotation.x = -2.6 - sw * 0.4;
      pc.legL.rotation.x = sw * 0.5; pc.legR.rotation.x = -sw * 0.5;
    });
    const c = this.cells[v.to];
    const end = pc.root.position.clone();
    await tween(0.2, t => pc.root.position.lerpVectors(end, new THREE.Vector3(c.x, c.top, c.z), t));
    pc.armL.rotation.x = pc.armR.rotation.x = pc.legL.rotation.x = pc.legR.rotation.x = 0;
    pc.cell = v.to;
    this.burst(new THREE.Vector3(c.x, c.y + 0.4, c.z), '#9fdc6a', 18);
  }

  // 事件二：落石只在路外（上坡空地）沿側邊滾落，停在路旁
  async rockFall(i, n) {
    // 落石沿山壁（路內側）滾下，停在路旁，不壓到路面
    const c = this.cells[n], tdir = new THREE.Vector3(c.dir.x, 0, c.dir.z);
    const end = this.inside(n, 0.72).add(tdir.clone().multiplyScalar(0.45)); end.y = c.y + 0.12;
    const start = this.inside(n, 1.5).add(tdir.clone().multiplyScalar(1.6)); start.y = c.y + 2.0;
    const rock = M.makeRock(1.1); this.scene.add(rock);
    await tween(0.7, (t) => {
      rock.position.lerpVectors(start, end, t);
      rock.position.y = end.y + (start.y - end.y) * (1 - t) * (1 - t) + Math.abs(Math.sin(t * Math.PI * 3)) * 0.25 * (1 - t);
      rock.rotation.z = t * 8; rock.rotation.x = t * 3;
    }, easeOut);
    this.burst(end, '#b9b1a3', 22);
    this.shake = 0.25;
    const pc = this.pieces[i];
    pc.marker.visible = true;
    pc.marker.position.copy(pc.root.position).add(new THREE.Vector3(0.32, 0.75, 0.1));
    await tween(0.3, t => pc.marker.scale.setScalar(t));
    setTimeout(() => { this.scene.remove(rock); }, 1600 / anim.speed);
  }

  async animalCharge(n) {
    const a = this.animals[n];
    if (!a) return;
    const c = this.cells[n];
    const home = a.home.clone();
    const near = new THREE.Vector3((home.x + c.x) / 2, home.y + 0.1, (home.z + c.z) / 2 - 0.1);
    await tween(0.45, (t, raw) => {
      a.root.position.lerpVectors(home, near, t);
      a.root.position.y += Math.sin(raw * Math.PI) * 0.35;
      a.headPivot.rotation.z = Math.sin(raw * Math.PI * 4) * 0.35;
      a.root.scale.setScalar(1 + Math.sin(raw * Math.PI) * 0.25);
    });
    this.burst(near.clone().add(new THREE.Vector3(0, 0.3, 0)), '#d9a066', 12);
    return () => tween(0.4, t => a.root.position.lerpVectors(near, home, t));
  }

  goalGlow(v) {
    this.goal.boardMat.emissiveIntensity = v * 1.1;
    this.labelMats[100].emissiveIntensity = v * 0.6;
  }
  async goalFlash() {
    await tween(0.35, t => this.goalGlow(t));
    this.burst(new THREE.Vector3(this.cells[100].x, this.cells[100].y + 0.8, this.cells[100].z), '#ffd65a', 20);
  }

  markTile(n, on) { if (this.labelMats[n]) this.labelMats[n].emissiveIntensity = on ? 0.55 : 0; }

  // ---------------- 骰子 ----------------
  async rollDice(values) {
    const ds = values.length === 1 ? [this.dice[2]] : [this.dice[0], this.dice[1]];
    this.dice.forEach(d => (d.visible = ds.includes(d)));
    const homes = values.length === 1 ? [this.diceHome[2]] : [this.diceHome[0], this.diceHome[1]];
    const starts = homes.map((h, k) => h.clone().add(new THREE.Vector3(k ? 0.9 : -0.9, 1.6, -0.6)));
    const qEnd = values.map((v, k) => M.dieQuat(v, (k ? -0.35 : 0.3) + Math.random() * 0.4));
    const spin = values.map(() => new THREE.Vector3(Math.random() * 14 + 6, Math.random() * 10, Math.random() * 14 + 6));
    await tween(0.75, (t) => {
      ds.forEach((d, k) => {
        d.position.lerpVectors(starts[k], homes[k], t);
        d.position.y = homes[k].y + (starts[k].y - homes[k].y) * (1 - t) + Math.abs(Math.sin(t * Math.PI * 2.5)) * 0.35 * (1 - t);
        if (t < 0.999) {
          const rem = 1 - t;
          const e = new THREE.Euler(spin[k].x * rem, spin[k].y * rem, spin[k].z * rem);
          d.quaternion.copy(qEnd[k]).multiply(new THREE.Quaternion().setFromEuler(e));
        } else d.quaternion.copy(qEnd[k]);
      });
    }, easeOut);
    ds.forEach((d, k) => { d.position.copy(homes[k]); d.quaternion.copy(qEnd[k]); });
    this.burst(homes[0].clone().add(new THREE.Vector3(0.45, 0.1, 0)), '#f3e1c0', 10);
  }
  showDice(values) {
    if (!values) return;
    const ds = values.length === 1 ? [this.dice[2]] : [this.dice[0], this.dice[1]];
    const homes = values.length === 1 ? [this.diceHome[2]] : [this.diceHome[0], this.diceHome[1]];
    this.dice.forEach(d => (d.visible = ds.includes(d)));
    ds.forEach((d, k) => { d.position.copy(homes[k]); d.quaternion.copy(M.dieQuat(values[k], k ? -0.35 : 0.3)); });
  }
  diceTopValue(k) {
    // 驗收用：從骰子實際姿態反推朝上的點數
    const d = this.dice[k];
    const normals = [[1, 0, 0, 2], [-1, 0, 0, 5], [0, 1, 0, 1], [0, -1, 0, 6], [0, 0, 1, 3], [0, 0, -1, 4]];
    let best = null, bestY = -2;
    for (const [x, y, z, v] of normals) {
      const w = new THREE.Vector3(x, y, z).applyQuaternion(d.quaternion);
      if (w.y > bestY) { bestY = w.y; best = v; }
    }
    return best;
  }

  // ---------------- 特效 ----------------
  burst(at, color, n = 16) {
    if (this.low) n = Math.ceil(n / 3);
    const pos = new Float32Array(n * 3), vel = [];
    for (let i = 0; i < n; i++) {
      pos.set([at.x, at.y, at.z], i * 3);
      vel.push(new THREE.Vector3((Math.random() - 0.5) * 2.2, Math.random() * 2.2 + 0.6, (Math.random() - 0.5) * 2.2));
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const p = new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.11, transparent: true, opacity: 1, depthWrite: false }));
    this.scene.add(p); this.bursts.push({ p, vel, life: 1 });
  }
  confetti(i) {
    const c = this.cells[100];
    const cols = ['#d8452f', '#2f6fd8', '#e8b520', '#4fa83a', '#ffffff'];
    for (let k = 0; k < (this.low ? 2 : 6); k++) this.burst(new THREE.Vector3(c.x, c.y + 1, c.z), cols[(k + i) % cols.length], 24);
  }

  // ---------------- 攝影機 ----------------
  _apply(r = this.rig) {
    const cp = Math.cos(r.pitch), sp = Math.sin(r.pitch);
    this.camera.position.set(r.target.x + Math.sin(r.yaw) * cp * r.dist, r.target.y + sp * r.dist, r.target.z + Math.cos(r.yaw) * cp * r.dist);
    this.camera.lookAt(r.target);
  }
  _fit(box, pitch, margin = 0.94) {
    const center = new THREE.Vector3((box.minX + box.maxX) / 2, box.y ?? 1.2, (box.minZ + box.maxZ) / 2);
    const corners = [];
    for (const x of [box.minX, box.maxX]) for (const z of [box.minZ, box.maxZ]) for (const y of [box.y0 ?? 0, box.y1 ?? 3.5]) corners.push(new THREE.Vector3(x, y, z));
    const rig = { target: center, yaw: 0, pitch, dist: 30 };
    let lo = 3, hi = 120;
    for (let it = 0; it < 22; it++) {
      rig.dist = (lo + hi) / 2;
      this._apply(rig); this.camera.updateMatrixWorld();
      const ok = corners.every(c => { const p = c.clone().project(this.camera); return Math.abs(p.x) <= margin && Math.abs(p.y) <= margin && p.z < 1; });
      if (ok) hi = rig.dist; else lo = rig.dist;
    }
    rig.dist = hi;
    return rig;
  }
  viewRig(mode) {
    const b = this.bounds, D = THREE.MathUtils.degToRad;
    if (mode === 'top') return this._fit({ ...b, y: 1.5, y0: 0, y1: SUMMIT_Y }, D(88.5), 0.95);
    if (mode === 'full') return this._fit({ minX: -19, maxX: 19, minZ: -19, maxZ: 19, y: 2, y0: -1, y1: SUMMIT_Y + 1 }, D(28), 0.98);
    if (this.camera.aspect < 0.9) { // 直式窄視窗：繞到目前玩家那一面近看
      const c = this.cells[this.focusN || 1];
      return { target: new THREE.Vector3(c.x * 0.7, c.y + 0.4, c.z * 0.7), yaw: Math.atan2(c.x, c.z), pitch: D(46), dist: 12 };
    }
    // 待機（B）：固定從正面斜俯看整座山與前景骰盤，背面的人用剪影
    return this._fit({ ...b, maxZ: this.stumpAt.z + 0.8, y: 2.2, y0: 0, y1: SUMMIT_Y - 0.5 }, D(42), 0.99);
  }
  focusRig(point) {
    // 行動（A）：繞到這一格所在的那一面
    return { target: point.clone(), yaw: Math.atan2(point.x, point.z), pitch: THREE.MathUtils.degToRad(42), dist: 10 };
  }
  async moveCam(to, sec = 0.4) {
    const from = { target: this.rig.target.clone(), yaw: this.rig.yaw, pitch: this.rig.pitch, dist: this.rig.dist };
    const dYaw = wrapA(to.yaw - from.yaw);   // 走最短的方向繞山
    if (sec <= 0 || anim.instant) { Object.assign(this.rig, { ...to, yaw: from.yaw + dYaw, target: to.target.clone() }); this._apply(); return; }
    await tween(sec, t => {
      this.rig.target.lerpVectors(from.target, to.target, t);
      this.rig.yaw = from.yaw + dYaw * t;
      this.rig.pitch = from.pitch + (to.pitch - from.pitch) * t;
      this.rig.dist = from.dist + (to.dist - from.dist) * t;
    });
  }
  setView(mode, sec = 0.4) { this.view = mode; return this.moveCam(this.viewRig(mode), sec); }
  async focusCell(n, sec = 0.4) {
    if (!this.autoCam) return;
    const c = this.cells[n];
    await this.moveCam(this.focusRig(new THREE.Vector3(c.x, c.top + 0.4, c.z)), sec);
  }
  async focusDice(sec = 0.4) {
    if (!this.autoCam) return;
    const h = this.diceHome[0];
    await this.moveCam({ target: new THREE.Vector3(this.stumpAt.x, h.y, this.stumpAt.z), yaw: 0, pitch: THREE.MathUtils.degToRad(50), dist: 6.5 }, sec);
  }
  // 事件中的跟隨鏡頭（不 await，跟著棋偶滑動）
  follow(i) { this.followIdx = i; }
  resetCam(sec = 0.4) { this.followIdx = null; return this.setView(this.view, sec); }

  async intro(skipSignal) {
    const full = this.viewRig('full');
    Object.assign(this.rig, { ...full, target: full.target.clone() }); this._apply();
    await wait(0.4);
    if (skipSignal.skipped) return;
    await this.moveCam(this.viewRig(this.view), 2.4);
  }

  resize() {
    const r = this.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(200, r.width), h = Math.max(200, r.height);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    if (!this.busyCam) { const v = this.viewRig(this.view); Object.assign(this.rig, { ...v, target: v.target.clone() }); }
    this._apply();
  }

  setLowPower(on) {
    this.low = on;
    this.renderer.setPixelRatio(on ? 1 : Math.min(devicePixelRatio, 2));
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(on ? 512 : 2048, on ? 512 : 2048);
    this.key.shadow.map?.dispose(); this.key.shadow.map = null;
    this.dust.visible = !on;
    this.mtn.instanced.forEach(im => (im.count = on ? Math.floor(im.userData.full / 2) : im.userData.full));
    this.resize();
  }

  project(v) {
    const p = v.clone().project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: (p.x + 1) / 2 * r.width, y: (1 - p.y) / 2 * r.height, vis: p.z < 1 && Math.abs(p.x) < 1.1 && Math.abs(p.y) < 1.1 };
  }
  cellScreen(n, lift = 0.6) { const c = this.cells[n]; return this.project(new THREE.Vector3(c.x, c.y + lift, c.z)); }

  // ---------------- 每幀 ----------------
  _frame() {
    const dt = Math.min(0.1, this.clock.getDelta());
    this.elapsed += dt;
    const T = this.elapsed;
    stepTweens(dt);
    if (this.followIdx != null && this.pieces[this.followIdx] && this.autoCam) {
      const p = this.pieces[this.followIdx].root.position;
      const k = 1 - Math.pow(0.002, dt);
      this.rig.target.lerp(new THREE.Vector3(p.x, p.y + 0.4, p.z), k);
      if (Math.hypot(p.x, p.z) > 0.8) this.rig.yaw += wrapA(Math.atan2(p.x, p.z) - this.rig.yaw) * k * 0.6;   // 跟著繞到山的那一面
    }
    let shake = new THREE.Vector3();
    if (this.shake > 0) { this.shake -= dt; shake.set((Math.random() - 0.5) * 0.08, (Math.random() - 0.5) * 0.06, 0); }
    this._apply(); this.camera.position.add(shake);
    // 待機動畫
    this.pieces.forEach((pc, i) => {
      pc.flagPivot.rotation.y = Math.sin(T * 3 + i) * 0.35;
      pc.body.scale.y = 1 + Math.sin(T * 2.2 + i) * 0.015;
      const camYaw = Math.atan2(this.camera.position.x, this.camera.position.z), pp = pc.root.position;
      pc.ghost.visible = this.view !== 'top' && Math.hypot(pp.x, pp.z) > 1.2 && Math.cos(Math.atan2(pp.x, pp.z) - camYaw) < 0.15;
      pc.tag.classList.toggle('behind', pc.ghost.visible);
      if (pc.marker.visible) pc.marker.position.copy(pc.root.position).add(new THREE.Vector3(0.32, 0.75 + Math.sin(T * 2) * 0.04, 0.1));
    });
    this.goal.flagPivot.rotation.y = Math.sin(T * 2.6) * 0.3;
    Object.values(this.animals).forEach((a, i) => { a.headPivot.rotation.y = Math.sin(T * 0.9 + i * 2) * 0.4; });
    this.vines.forEach((v, k) => v.leaves.forEach((l, j) => {
      l.rotation.z = Math.sin(T * 1.6 + j + k) * 0.15;
      if (l.userData.glow > 0) { l.userData.glow -= dt * 0.8; l.scale.setScalar(1 + Math.max(0, l.userData.glow) * 0.5); }
    }));
    if (this.dust.visible) {
      const a = this.dust.geometry.attributes.position;
      for (let i = 0; i < a.count; i++) { let y = a.getY(i) + dt * 0.12; if (y > 5) y = 0; a.setY(i, y); a.setX(i, a.getX(i) + Math.sin(T + i) * dt * 0.05); }
      a.needsUpdate = true;
    }
    for (const b of [...this.bursts]) {
      b.life -= dt * 1.2;
      const a = b.p.geometry.attributes.position;
      b.vel.forEach((v, i) => { v.y -= dt * 4; a.setXYZ(i, a.getX(i) + v.x * dt, a.getY(i) + v.y * dt, a.getZ(i) + v.z * dt); });
      a.needsUpdate = true; b.p.material.opacity = Math.max(0, b.life);
      if (b.life <= 0) { this.scene.remove(b.p); b.p.geometry.dispose(); this.bursts.splice(this.bursts.indexOf(b), 1); }
    }
    // 高亮環
    if (this.hilite != null && this.pieces[this.hilite]) {
      const p = this.pieces[this.hilite].root.position;
      this.hiRing.visible = true;
      this.hiRing.position.set(p.x, p.y + 0.02, p.z);
      this.hiRing.scale.setScalar(1 + Math.sin(T * 4) * 0.08);
      this.hiRing.material.color.set(this.players[this.hilite]?.color.hex || '#fff');
    } else this.hiRing.visible = false;
    this.renderer.render(this.scene, this.camera);
    // DOM 標籤：保持原尺寸文字
    const seen = {};
    this.pieces.forEach(pc => {
      const s = this.project(pc.root.position.clone().add(new THREE.Vector3(0, 1.15, 0)));
      const k = seen[pc.cell] = (seen[pc.cell] ?? -1) + 1; // 同格的名牌往上疊，不互相蓋住
      pc.tag.style.transform = `translate(${s.x}px, ${s.y - k * 22}px) translate(-50%, -100%)`;
      pc.tag.style.display = s.vis ? '' : 'none';
    });
    this.onFrame?.();
  }
}

function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
