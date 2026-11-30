// 流程、API 與 HUD。所有結果以 Flask 回傳的 state / events 為準。
import { World, anim, finishAll, wait, tween, escapeHtml } from './world.js';

const $ = s => document.querySelector(s);
const FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
const KIND_CLASS = { vine: 'vine', rock: 'rock', animal: 'animal', supply: 'supply', goal: 'goal' };

const S = window.__summit = {
  state: null, board: null, world: null, busy: false, flow: 'boot', lastError: null, eventsPlayed: [],
};

// ---------------- API ----------------
async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let data = {};
  try { data = await r.json(); } catch { data = { ok: false, message: '伺服器沒有回應' }; }
  return { status: r.status, ...data };
}
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

// ---------------- 初始化 ----------------
async function boot() {
  S.board = await (await fetch('/api/board')).json();
  const world = S.world = new World($('#gl'), S.board, $('#overlay'));
  world.onFrame = updateBubbles;
  $('#ver').textContent = `規則版本：${S.board.rules_version}・Three.js r179・Flask 權威`;
  buildRules();
  bindUI();
  const st = await api('/api/state');
  if (st.ok) { S.state = st.state; world.snap(S.state); world.showDice(S.state.last_roll?.dice); S.flow = 'idle'; render(); }
  else openSetup();
}

// ---------------- 開局 ----------------
function openSetup() {
  S.flow = 'setup';
  const prev = S.state?.players?.map(p => p.name) || [];
  const count = $('#count');
  if (prev.length) count.value = String(prev.length);
  const draw = () => {
    const n = +count.value, box = $('#names');
    const old = [...box.querySelectorAll('input')].map(i => i.value);
    box.innerHTML = '';
    for (let i = 0; i < n; i++) {
      const c = S.board.colors[i];
      const v = old[i] ?? prev[i] ?? '';
      box.insertAdjacentHTML('beforeend', `<label><span class="sym sym-${c.flag}" style="--c:${c.hex}"></span>${c.name}・${c.flag_name}
        <input type="text" maxlength="10" placeholder="玩家${i + 1}" value="${escapeHtml(v)}" aria-label="玩家 ${i + 1} 名稱"></label>`);
    }
  };
  count.onchange = draw; draw();
  $('#setup').showModal();
}

async function startGame(names) {
  setBusy(true);
  const r = await api('/api/new', { names });
  setBusy(false);
  if (!r.ok) return toast(r.message);
  await begin(r.state, true);
}

async function begin(state, intro) {
  S.state = state; S.eventsPlayed = [];
  $('#result').open && $('#result').close();
  S.world.setPlayers(state.players);
  S.world.snap(state);
  S.world.showDice([1, 1]);
  clearBubbles();
  render();
  if (intro) {
    S.flow = 'intro';
    setBusy(true);
    const sig = { skipped: false };
    const hint = $('#introskip'); hint.hidden = false;
    const skip = () => { sig.skipped = true; anim.instant = true; finishAll(); };
    const once = () => { skip(); off(); };
    const off = () => { removeEventListener('pointerdown', once, true); removeEventListener('keydown', once, true); };
    addEventListener('pointerdown', once, true); addEventListener('keydown', once, true);
    await S.world.intro(sig);
    off(); anim.instant = false; hint.hidden = true;
    S.world.setView(S.world.view, 0);
    setBusy(false);
  }
  S.flow = 'idle';
  render();
  $('#act').focus();
}

// ---------------- 動作 ----------------
async function doAction() {
  const st = S.state;
  if (S.busy || !st || !st.legal.length || S.flow !== 'idle') return;
  const a = st.legal[0];
  setBusy(true); S.flow = 'request';
  $('#act').textContent = '處理中…';
  const r = await api('/api/action', { type: a.type, actor: a.actor, version: st.version, action_id: uid() });
  if (!r.ok) {
    S.lastError = r;
    toast(r.message || '動作被拒絕');
    if (r.state) { S.state = r.state; S.world.snap(r.state); S.world.showDice(r.state.last_roll?.dice); }
    S.flow = 'idle'; setBusy(false); render();
    return;
  }
  S.flow = 'anim';
  $('#skip').hidden = false;
  try { await playEvents(r.events, r.state); }
  catch (e) { console.error(e); }
  finishAll(); anim.instant = false;
  $('#skip').hidden = true;
  S.state = r.state;
  S.world.snap(r.state);
  S.world.showDice(r.state.last_roll?.dice);
  S.world.followIdx = null;
  if (S.world.autoCam && S.world.view !== 'play-locked') await S.world.resetCam(anim.instant ? 0 : 0.4);
  S.flow = 'idle'; setBusy(false);
  render();
  if (r.state.phase === 'over') showResult(r.state);
}

function skipAnim() {
  if (S.flow === 'anim' || S.flow === 'intro') { anim.instant = true; finishAll(); }
}

async function playEvents(events, final) {
  const W = S.world, P = final.players;
  const name = i => P[i].name;
  for (const ev of events) {
    S.eventsPlayed.push(ev.type);
    switch (ev.type) {
      case 'order_roll': {
        W.hilite = ev.player;
        await W.focusDice();
        await W.rollDice(ev.dice);
        showReadout(ev.dice, `${name(ev.player)} 比大小`, false);
        bubbleAt('dice', `${name(ev.player)}：${ev.total} 點`, '', 1.6);
        await wait(0.35);
        break;
      }
      case 'order_tie':
        toast(`平手！${ev.players.map(name).join('、')} 加賽重骰`, 'info');
        await wait(0.7); break;
      case 'order_set':
        toast(`出發順序：${ev.order.map(name).join(' → ')}`, 'info');
        await wait(0.6); break;
      case 'turn':
        W.hilite = ev.player; break;
      case 'dice':
      case 'bonus_dice': {
        W.hilite = ev.player;                               // 突顯作用對象
        await W.focusDice();
        await W.rollDice(ev.dice);                          // 雙骰在木樁盤公開停定
        showReadout(ev.dice, `${name(ev.player)}${ev.type === 'bonus_dice' ? '・補給獎勵骰' : ''}`, ev.type === 'bonus_dice');
        await wait(0.3);
        break;
      }
      case 'move': {
        const pc = W.pieces[ev.player];
        const startCell = W.cells[ev.from];
        void startCell;
        W.markTile(ev.to, true);
        await W.focusCell(ev.from);
        W.follow(ev.player);
        const per = Math.max(0.11, Math.min(0.2, 1.6 / ev.path.length));
        if (ev.bounced) {
          const fwd = ev.path.slice(0, ev.path.indexOf(100) + 1);
          const back = ev.path.slice(fwd.length);
          await W.hop(ev.player, fwd, { per });
          await W.goalFlash();                              // 終點牌亮起
          bubbleAt(100, `🚩 超過終點 ${ev.overshoot} 步，反彈！`, 'goal', 1.8);
          await wait(0.35);
          await W.hop(ev.player, back, { per: per * 1.1, back: true });   // 分段折返
          W.goalGlow(0);
        } else {
          await W.hop(ev.player, ev.path, { per });
        }
        W.markTile(ev.to, false);
        bubbleAt(ev.to, `第 ${ev.to} 格（${ev.bounced ? '反彈 ' : '+'}${ev.bounced ? '−' + ev.overshoot : ev.steps}）`, '', 1.4);
        void pc;
        break;
      }
      case 'vine':
        bubbleAt(ev.from, `🌿 藤蔓！${ev.from} → ${ev.to}（+${ev.to - ev.from}）`, 'vine', 2.2);
        await W.climbVine(ev.player, ev.from);
        break;
      case 'rock':
        bubbleAt(ev.cell, `🪨 落石！下回合休息`, 'rock', 2.2);
        await W.rockFall(ev.player, ev.cell);
        await wait(0.3);
        break;
      case 'animal': {
        bubbleAt(ev.from, `🐾 野生動物！退回補給站 ${ev.to}（−${ev.from - ev.to}）`, 'animal', 2.4);
        const release = await W.animalCharge(ev.from);
        W.follow(ev.player);
        await W.hop(ev.player, ev.path, { per: Math.max(0.06, Math.min(0.12, 1.2 / ev.path.length)), back: true }); // 沿已走路線倒回
        await release?.();
        bubbleAt(ev.to, `⛺ 退到第 ${ev.to} 格`, 'supply', 1.4);
        break;
      }
      case 'supply':
        bubbleAt(ev.cell, `⛺ 補給站！再擲 1 顆骰子`, 'supply', 2);
        await tween(0.4, t => S.world.tents[ev.cell].scale.setScalar(1 + Math.sin(t * Math.PI) * 0.35));
        break;
      case 'rest': {
        const pos = final.players[ev.player].pos;
        bubbleAt(pos, `⏸ ${name(ev.player)} 因落石休息一回合`, 'rock', 2);
        W.hilite = ev.player;
        await W.focusCell(pos);
        const mk = W.pieces[ev.player].marker;
        await wait(0.5);
        await tween(0.3, t => mk.scale.setScalar(1 - t));
        mk.visible = false; mk.scale.setScalar(1);
        break;
      }
      case 'win':
        await W.goalFlash();
        W.confetti(ev.player);
        bubbleAt(100, `🏆 ${name(ev.player)} 登頂！`, 'goal', 3);
        await wait(0.9);
        break;
    }
  }
  W.followIdx = null;
  await W.settle(final);
}

// ---------------- HUD ----------------
function render() {
  const st = S.state;
  if (!st) return;
  const cur = st.current;
  const P = st.players;
  const curP = cur != null ? P[cur] : null;
  let phase = '';
  if (st.phase === 'order') phase = `決定順序${st.order_round > 1 ? `・加賽第 ${st.order_round - 1} 輪` : ''}`;
  else if (st.phase === 'play') phase = `第 ${st.round} 回合`;
  else if (st.phase === 'bonus') phase = `第 ${st.round} 回合・補給獎勵`;
  else phase = '本局結束';
  $('#phase').textContent = phase;
  $('#turnchip').innerHTML = curP ? `<span class="dot" style="--c:${curP.color.hex}"></span>輪到 ${escapeHtml(curP.name)}` :
    (st.winner != null ? `🏆 ${escapeHtml(P[st.winner].name)} 獲勝` : '');
  const a = st.legal[0];
  $('#nexttext').innerHTML = a ? `<span class="dot" style="--c:${curP.color.hex}"></span> ${escapeHtml(curP.name)}：${a.label}` : '本局已結束，可重新開局。';
  const btn = $('#act');
  btn.textContent = a ? `🎲 ${a.label}` : '查看結算';
  btn.disabled = S.busy || S.flow !== 'idle' || (!a && st.phase !== 'over');
  $('#effect').textContent = st.last_effect;
  const order = st.order.length ? st.order : P.map((_, i) => i);
  $('#players').innerHTML = order.map(i => {
    const p = P[i];
    const status = [];
    if (st.phase === 'order') status.push(p.order_roll ? `比大小 ${p.order_roll[0]}+${p.order_roll[1]}=${p.order_roll[0] + p.order_roll[1]}` : (st.order_pending.includes(i) ? '待擲比大小' : ''));
    else status.push(`${p.color.name}・${p.color.flag_name}`);
    const badge = p.skip ? '<span class="badge">落石・下回合休息</span>' : (st.winner === i ? '<span class="badge win">登頂</span>' : '');
    return `<li class="${i === cur ? 'cur' : ''}" style="--c:${p.color.hex}" data-player="${i}">
      <span class="sym sym-${p.color.flag}"></span>
      <span><span class="nm">${escapeHtml(p.name)}</span>${badge}<br><span class="st">${status.join(' ')}</span></span>
      <span class="pos" aria-label="位置">第 ${p.pos} 格</span></li>`;
  }).join('');
  $('#log').innerHTML = st.log.slice().reverse().map(t => `<li>${escapeHtml(t)}</li>`).join('');
  if (st.last_roll && S.flow === 'idle') showReadout(st.last_roll.dice, P[st.last_roll.player].name + (st.last_roll.bonus ? '・補給獎勵骰' : st.last_roll.order ? ' 比大小' : ''), st.last_roll.bonus);
  else if (!st.last_roll) $('#dicebox').innerHTML = '';
  S.world.hilite = cur;
}

function showReadout(dice, who, bonus) {
  const sum = dice.reduce((a, b) => a + b, 0);
  const faces = dice.map(d => `<span class="die ${bonus ? 'bonus' : ''}" aria-hidden="true">${FACES[d]}</span><b class="dv">${d}</b>`).join(' + ');
  $('#dicebox').innerHTML = `<small>${escapeHtml(who)}</small> ${faces} = <b>${sum}</b> 步`;
  $('#dicebox').setAttribute('aria-label', `${who} 擲出 ${dice.join(' 加 ')}，共 ${sum} 步`);
  $('#dicebox').dataset.total = sum;
  $('#dicebox').dataset.dice = dice.join(',');
}

function setBusy(b) {
  S.busy = b;
  $('#act').disabled = b || S.flow !== 'idle';
  for (const id of ['#btn-restart', '#btn-setup']) $(id).disabled = b;
}

let toastTimer;
function toast(msg, kind = 'error') {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  t.style.background = kind === 'info' ? '#2f5a34' : '#8f2a1d';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), kind === 'info' ? 2200 : 3200);
}

// 浮出效果文字：DOM 元素黏在 3D 格子上（文字維持原尺寸）
const bubbles = [];
function bubbleAt(cell, text, kind, sec = 1.6) {
  const el = document.createElement('div');
  el.className = 'bubble ' + (KIND_CLASS[kind] || '');
  el.textContent = text;
  $('#overlay').appendChild(el);
  const b = { el, cell, until: performance.now() + (sec * 1000) / anim.speed + 400 };
  bubbles.push(b);
  updateBubbles();
}
function updateBubbles() {
  const now = performance.now();
  for (const b of [...bubbles]) {
    if (now > b.until) { b.el.remove(); bubbles.splice(bubbles.indexOf(b), 1); continue; }
    const s = b.cell === 'dice' ? S.world.project(S.world.diceHome[0].clone().setX(0).setY(0.9)) : S.world.cellScreen(b.cell, 1.5);
    b.el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
    b.el.style.opacity = now > b.until - 400 ? '0' : '1';
  }
}
function clearBubbles() { bubbles.splice(0).forEach(b => b.el.remove()); }

function showResult(st) {
  setTimeout(() => {              // 先讓玩家看到最終棋面，再展示排行
    if (S.state !== st) return;
    $('#resulttitle').textContent = `🏆 ${st.players[st.winner].name} 率先登頂！`;
    $('#ranking').innerHTML = st.ranking.map((i, k) => {
      const p = st.players[i];
      return `<li><span class="sym sym-${p.color.flag}" style="--c:${p.color.hex}"></span> <b>${escapeHtml(p.name)}</b>　第 ${p.pos} 格${k === 0 ? '　🚩 登頂' : `　距山頂 ${100 - p.pos} 格`}</li>`;
    }).join('');
    $('#result').showModal();
    S.flow = 'result';
    setTimeout(() => (S.flow = S.flow === 'result' ? 'idle' : S.flow), 50);
  }, anim.instant ? 200 : 1300);
}

function confirmBox(text) {
  return new Promise(res => {
    const d = $('#confirm');
    $('#confirmtext').textContent = text;
    d.showModal();
    $('#confirmyes').onclick = () => { d.close(); res(true); };
    $('#confirmno').onclick = () => { d.close(); res(false); };
  });
}

async function restart() {
  if (S.busy) return;
  if (S.state && S.state.phase !== 'over' && !(await confirmBox('確定要放棄目前這局並重新開局嗎？'))) return;
  setBusy(true);
  const r = await api('/api/restart', {});
  setBusy(false);
  if (!r.ok) { toast(r.message); return openSetup(); }
  await begin(r.state, false);
  toast('已重新開局：所有人回到第 1 格', 'info');
}

// ---------------- 規則 ----------------
function buildRules() {
  const B = S.board;
  const codex = B.codex.map(c => `<tr><td>${c.icon} ${c.name}</td><td>${c.cells.join('、')}</td><td>${c.effect}</td></tr>`).join('');
  $('#rulesbody').innerHTML = `
  <p class="small">規則版本：<b>${B.rules_version}</b>。依據：期中報告第 2～5 頁、第一週程式 <code>第B組-第一週.py</code>。</p>
  <h3>玩法</h3>
  <ul>
    <li>2～4 人，所有人從第 1 格出發；最先「剛好」走到第 100 格的人獲勝。</li>
    <li>開局每人擲 2 顆骰子比大小，點數大者先走；同分的人加賽重骰，直到沒有同分。</li>
    <li>輪到你時擲 2 顆骰子，兩骰點數相加就是前進步數。</li>
    <li>超過第 100 格：多出的步數往回退（例：97 擲 6 → 100 後退 3 → 97）。</li>
    <li>只在「停下來的格子」判定特殊效果；中途經過不算。</li>
  </ul>
  <h3>圖鑑</h3>
  <table><tr><th>格子</th><th>格號</th><th>效果</th></tr>${codex}</table>
  <h3>連鎖規則（依原程式）</h3>
  <ul>
    <li>藤蔓爬上去後，若終點也是特殊格會繼續判定（目前地圖的藤蔓終點都是一般格）。</li>
    <li>補給站的獎勵骰在同一回合立刻擲；走完後的格子可以再觸發藤蔓、落石、動物或另一個補給站。</li>
    <li>被動物趕回補給站「不」再觸發補給站獎勵骰。</li>
    <li>反彈後停下的格子同樣會判定特殊效果（例：98 擲 12 → 反彈到 90 落石）。</li>
  </ul>
  <h3>暫行假設（待組員確認）</h3>
  <ul>
    <li>報告只寫「退回最近的補給站」；本版依程式採「後方」最近補給站（38→20、52→40、69→60、85→80）。</li>
    <li>報告未說明補給站獎勵骰何時擲；本版依程式在同一回合立刻擲。</li>
    <li>報告未說明額外移動能否再觸發；本版依程式允許連鎖（動物退回除外）。</li>
    <li>報告寫「依順時針順序」；同機輪流沒有座位，本版依程式以比大小點數由大到小排序。</li>
  </ul>
  <h3>操作</h3>
  <ul><li>按「下一步」按鈕、空白鍵或 Enter 執行；1 全景、2 遊玩、3 俯視；C 切換自動運鏡；S 或 Esc 跳過動畫。</li>
  <li>本遊戲沒有隱藏資訊，同一台電腦輪流操作即可。</li></ul>`;
}

// ---------------- 綁定 ----------------
function bindUI() {
  $('#act').onclick = () => (S.state?.phase === 'over' && !S.busy ? showResult(S.state) : doAction());
  $('#skip').onclick = skipAnim;
  $('#setupform').addEventListener('submit', e => {
    e.preventDefault();
    const names = [...$('#names').querySelectorAll('input')].map((i, k) => i.value.trim() || `玩家${k + 1}`);
    $('#setup').close();
    startGame(names);
  });
  $('#setup').addEventListener('cancel', e => { if (!S.state) e.preventDefault(); });
  $('#btn-rules').onclick = () => $('#rules').showModal();
  $('#rulesclose').onclick = () => $('#rules').close();
  $('#btn-restart').onclick = restart;
  $('#btn-setup').onclick = () => !S.busy && openSetup();
  $('#again').onclick = async () => { $('#result').close(); await restart(); };
  $('#again-setup').onclick = () => { $('#result').close(); openSetup(); };
  $('#lookboard').onclick = () => $('#result').close();
  document.querySelectorAll('#camctl [data-view]').forEach(b => (b.onclick = () => setView(b.dataset.view)));
  $('#autocam').onchange = e => { S.world.autoCam = e.target.checked; if (!e.target.checked) S.world.followIdx = null; };
  $('#speed').onchange = e => (anim.speed = +e.target.value);
  $('#lowpower').onchange = e => S.world.setLowPower(e.target.checked);
  addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    const tag = e.target.tagName;
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(tag)) return;
    if ((e.key === ' ' || e.key === 'Enter') && tag !== 'BUTTON') { e.preventDefault(); doAction(); }
    else if (e.key === 'Escape' || e.key === 's' || e.key === 'S') skipAnim();
    else if (e.key === '1') setView('full');
    else if (e.key === '2') setView('play');
    else if (e.key === '3') setView('top');
    else if (e.key === 'c' || e.key === 'C') { const c = $('#autocam'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); }
  });
  // 背景分頁：立刻對齊權威狀態
  document.addEventListener('visibilitychange', () => { if (document.hidden) skipAnim(); });
}

function setView(v) {
  document.querySelectorAll('#camctl [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  S.world.setView(v, 0.4);
}

boot().catch(e => { console.error(e); toast('載入失敗：' + e.message); });
