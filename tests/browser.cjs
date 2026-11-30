// 登頂計畫 3D 瀏覽器驗收（Playwright 驅動已安裝的 Chrome / Edge）
// 1) 測試模式啟動：set SUMMIT_TEST=1 & set SUMMIT_PORT=5037 & python app.py
// 2) node tests/browser.cjs            （BROWSER=edge 改用 Edge；PLAYWRIGHT_MODULE 指定 playwright 位置）
const path = require('node:path');
const fs = require('node:fs');
const PW = process.env.PLAYWRIGHT_MODULE || 'playwright';
const { chromium } = require(PW);

const URL = process.env.SUMMIT_URL || 'http://127.0.0.1:5037/';
const BROWSER = (process.env.BROWSER || 'chrome').toLowerCase();
const EXE = process.env.BROWSER_PATH || (BROWSER === 'edge'
  ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  : 'C:/Program Files/Google/Chrome/Application/chrome.exe');
const SHOTS = path.join(__dirname, '..', 'screenshots', BROWSER);
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await context.addInitScript(() => {
    window.__posts = 0;
    const f = window.fetch;
    window.fetch = (u, o = {}) => { if (String(u).includes('/api/action')) window.__posts++; return f(u, o); };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  const shot = async (name, full = true) => { await page.waitForTimeout(150); await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false, ...(full ? {} : { clip: await page.$eval('#stage', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }) }) }); };
  const idle = () => page.waitForFunction(() => window.__summit?.state && __summit.flow === 'idle' && !__summit.busy, null, { timeout: 60000 });
  const api = (p, body) => page.evaluate(async ([p, b]) => { const r = await fetch(p, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {}); return { status: r.status, body: await r.json() }; }, [p, body]);
  const dice = q => api('/api/test/dice', { queue: q });
  const st = () => page.evaluate(() => __summit.state);
  const act = async () => { await idle(); await page.click('#act'); await page.waitForTimeout(80); await idle(); return st(); };
  // 前端畫面與 Flask 一致：棋偶位置、骰子讀數、3D 骰面
  const consistent = async (label) => {
    const r = await page.evaluate(() => {
      const S = __summit, W = S.world, out = { bad: [] };
      S.state.players.forEach((p, i) => {
        const c = W.cells[p.pos], q = W.pieces[i].root.position;
        const d = Math.hypot(c.x - q.x, c.z - q.z);
        if (d > 0.4) out.bad.push(`${p.name} 在 ${p.pos} 但模型偏 ${d.toFixed(2)}`);
        if (W.pieces[i].marker.visible !== p.skip) out.bad.push(`${p.name} 休息標記不一致`);
      });
      const lr = S.state.last_roll;
      if (lr) {
        const box = document.querySelector('#dicebox');
        if (+box.dataset.total !== lr.total) out.bad.push(`骰子讀數 ${box.dataset.total} ≠ ${lr.total}`);
        const ks = lr.dice.length === 1 ? [2] : [0, 1];
        ks.forEach((k, j) => { const v = W.diceTopValue(k); if (v !== lr.dice[j]) out.bad.push(`3D 骰 ${k} 朝上 ${v} ≠ ${lr.dice[j]}`); });
      }
      return out;
    });
    check(`畫面與 Flask 一致：${label}`, r.bad.length === 0, r.bad.join('；'));
  };

  // ---------- 開局 ----------
  await page.goto(URL);
  await page.waitForSelector('#setup[open]');
  await page.selectOption('#count', '4');
  const names = ['小松', '苔苔', '橘標', '溪石'];
  const inputs = await page.$$('#names input');
  for (let i = 0; i < 4; i++) await inputs[i].fill(names[i]);
  await shot('00-setup');
  const t0 = Date.now();
  await page.click('#setupgo');
  await page.waitForTimeout(600);
  await page.keyboard.press('x'); // 跳過開場
  await idle();
  check('開場可跳過（≤3 秒）', Date.now() - t0 < 3500, `${Date.now() - t0} ms`);
  let s = await st();
  check('初始狀態：4 人、全員第 1 格、比大小階段', s.players.length === 4 && s.players.every(p => p.pos === 1) && s.phase === 'order');
  await shot('01-default-view');

  // ---------- 決定順序（含連續平手） ----------
  await dice([3, 4, 5, 2, 6, 6, 1, 1]);      // 7,7,12,2 → 小松、苔苔平手
  for (let i = 0; i < 4; i++) await act();
  s = await st();
  check('平手者加賽：小松、苔苔', JSON.stringify(s.order_pending) === '[0,1]', JSON.stringify(s.order_pending));
  await dice([6, 5, 1, 1]);                   // 小松 11、苔苔 2 → 又與溪石 2 同分
  await act(); await act();
  s = await st();
  check('加賽後與其他人同分也要再重骰（原程式行為）', JSON.stringify(s.order_pending) === '[1,3]', JSON.stringify(s.order_pending));
  await dice([4, 4, 1, 2]);
  await act(); await act();
  s = await st();
  check('出發順序：橘標→小松→苔苔→溪石', JSON.stringify(s.order) === '[2,0,1,3]' && s.phase === 'play', JSON.stringify(s.order));

  // ---------- 連點防重送 ----------
  await dice([2, 2]);
  const posts0 = await page.evaluate(() => window.__posts);
  await page.evaluate(() => { const b = document.querySelector('#act'); for (let i = 0; i < 6; i++) b.click(); });
  await idle();
  const posts1 = await page.evaluate(() => window.__posts);
  s = await st();
  check('快速連點只送出 1 次動作', posts1 - posts0 === 1, `送出 ${posts1 - posts0} 次`);
  check('事件一 雙骰前進：橘標 1→5', s.players[2].pos === 5);
  await consistent('雙骰前進');
  await shot('10-event1-dice-forward');

  // 伺服器端：重送與過時版本
  const dup = await api('/api/action', { type: 'roll', actor: 0, version: s.version, action_id: 'dup-1' });
  const dup2 = await api('/api/action', { type: 'roll', actor: 0, version: dup.body.state.version, action_id: 'dup-1' });
  check('重送同一動作識別碼被拒（409 duplicate）', dup2.status === 409 && dup2.body.error === 'duplicate');
  const stale = await api('/api/action', { type: 'roll', actor: 1, version: 1, action_id: 'stale-1' });
  check('過時版本被拒（409 stale）並附權威狀態', stale.status === 409 && stale.body.error === 'stale' && !!stale.body.state);
  // 剛才 API 直接讓小松走了一步 → 前端畫面已過時；按按鈕應被拒並同步，不播成功演出
  const playedBefore = await page.evaluate(() => __summit.eventsPlayed.length);
  await page.click('#act'); await idle();
  const toastTxt = await page.$eval('#toast', e => e.hidden ? '' : e.textContent);
  const playedAfter = await page.evaluate(() => __summit.eventsPlayed.length);
  check('過時操作：只顯示原因、不播放成功演出', /過時/.test(toastTxt) && playedAfter === playedBefore, toastTxt);
  await consistent('拒絕後同步');

  // ---------- 用測試配置擺位置 ----------
  const setup = async (positions, order = [2, 0, 1, 3]) => { await api('/api/test/setup', { positions, order }); await page.reload(); await idle(); };
  await setup([1, 10, 1, 33]);   // 順序：橘標→小松→苔苔→溪石
  // 橘標 1 → 7 藤蔓 32
  await dice([3, 3]); s = await act();
  check('藤蔓：橘標 7→32', s.players[2].pos === 32);
  await consistent('藤蔓');
  await shot('11-vine');
  // 小松 1 → 13；苔苔 10 → 15 落石
  await dice([6, 6]); await act();
  await dice([2, 3]); s = await act();
  check('事件二 落石：苔苔停在 15 並標記休息', s.players[1].pos === 15 && s.players[1].skip === true);
  await consistent('落石');
  await page.waitForTimeout(300);
  await shot('12-event2-rockfall');
  // 溪石 33 → 38 動物 → 20
  await dice([2, 3]); s = await act();
  check('事件二 動物：溪石 38→退回補給站 20', s.players[3].pos === 20 && s.phase === 'play' && s.current === 2);
  await consistent('動物退格');
  await shot('13-event2-animal');
  // 橘標 32 → 40 補給 → 獎勵 5 → 45 落石
  await dice([4, 4]); s = await act();
  check('補給站：進入獎勵骰階段，仍是橘標', s.phase === 'bonus' && s.current === 2 && s.legal[0].type === 'roll_bonus');
  await shot('14-supply-bonus');
  await dice([5]); s = await act();
  check('獎勵骰 40→45 再觸發落石', s.players[2].pos === 45 && s.players[2].skip);
  await consistent('獎勵骰');
  // 小松 13 → 14
  await dice([1, 1]); s = await act();
  check('小松 13→15 落石；苔苔休息一回合後輪到溪石', s.players[0].pos === 15 && s.current === 3 && s.players[1].skip === false,
    `current=${s.current} 苔苔skip=${s.players[1].skip}`);
  await consistent('休息');
  await dice([1, 2]); s = await act();   // 溪石 20→23；橘標休息 → 小松休息 → 苔苔
  check('連續兩人休息後輪到苔苔', s.current === 1 && !s.players[2].skip && !s.players[0].skip, `current=${s.current}`);
  await dice([1, 2]); s = await act();   // 苔苔 15→18 藤蔓 50（休息後正常恢復）
  check('落石休息一回合後正常恢復（苔苔 15→18→藤蔓 50）', s.players[1].pos === 50);

  // ---------- 跳過動畫 ----------
  await dice([6, 6]);
  await idle();
  await page.click('#act');
  await page.waitForFunction(() => __summit.flow === 'anim');
  const tSkip = Date.now();
  await page.click('#skip');
  await idle();
  check('跳過動畫立即套用最新狀態', Date.now() - tSkip < 1500, `${Date.now() - tSkip} ms`);
  await consistent('跳過動畫後');

  // ---------- 關閉自動運鏡 ----------
  await page.uncheck('#autocam');
  const rig0 = await page.evaluate(() => { const r = __summit.world.rig; return [r.dist, r.pitch, r.target.x, r.target.z]; });
  await dice([1, 1]); await act();
  const rig1 = await page.evaluate(() => { const r = __summit.world.rig; return [r.dist, r.pitch, r.target.x, r.target.z]; });
  check('關閉自動運鏡時鏡頭不移動', rig0.every((v, i) => Math.abs(v - rig1[i]) < 1e-6));
  await page.check('#autocam');

  // ---------- 視角 ----------
  await page.focus('#gl');
  await page.keyboard.press('3'); await page.waitForTimeout(700);
  check('鍵 3 切到俯視', await page.evaluate(() => __summit.world.view === 'top'));
  await shot('02-top-view');
  await page.click('#camctl [data-view=full]'); await page.waitForTimeout(700);
  await shot('03-panorama');
  await page.click('#camctl [data-view=play]'); await page.waitForTimeout(700);

  // ---------- 背景分頁恢復 ----------
  await dice([2, 2]);
  await page.click('#act');
  await page.waitForFunction(() => __summit.flow === 'anim');
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await idle();
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); });
  await consistent('背景分頁恢復');

  // ---------- 事件三 終點反彈 ----------
  await setup([30, 40, 97, 60]);         // 橘標在 97
  await dice([3, 3]);
  await idle(); await page.click('#act');
  await page.waitForFunction(() => __summit.world.goal.boardMat.emissiveIntensity > 0.5, null, { timeout: 15000 });
  await shot('15-event3-goal-lit');
  await idle();
  s = await st();
  check('事件三 終點反彈：97 擲 6 → 100 退 3 → 97', s.players[2].pos === 97);
  await consistent('終點反彈');
  await shot('16-event3-bounce-result');
  // 反彈到特殊格：98 擲 12 → 90 落石
  await setup([30, 40, 98, 60]);
  await dice([6, 6]); s = await act();
  check('反彈落點再判定：98 擲 12 → 90 落石', s.players[2].pos === 90 && s.players[2].skip);

  // ---------- 鍵盤操作與勝利 ----------
  await setup([30, 40, 95, 60]);
  await dice([2, 3]);
  await page.focus('#gl');
  await page.keyboard.press('Space');
  await page.waitForSelector('#result[open]', { timeout: 20000 });
  s = await st();
  check('鍵盤空白鍵可擲骰；剛好 100 獲勝', s.phase === 'over' && s.winner === 2);
  await page.click('#lookboard');
  await page.waitForTimeout(300);
  await shot('20-final-board');
  await page.click('#act');                 // 查看結算
  await page.waitForSelector('#result[open]');
  await shot('21-result');
  const rk = await page.$$eval('#ranking li', l => l.map(x => x.textContent));
  check('結算排行：橘標第一，其餘依格數', /橘標/.test(rk[0]) && /溪石/.test(rk[1]), rk.join(' | '));
  const over = await api('/api/action', { type: 'roll', actor: 0, version: s.version, action_id: 'after-over' });
  check('終局後拒絕動作', over.status === 400 && over.body.error === 'game_over');

  // ---------- 重開 ----------
  await page.click('#again');
  await idle();
  s = await st();
  check('重開後回到初始狀態（同樣 4 位玩家、全員第 1 格、版本 1）',
    s.phase === 'order' && s.version === 1 && s.players.every(p => p.pos === 1 && !p.skip) && s.players.map(p => p.name).join() === names.join());
  await consistent('重開');

  // ---------- 一般隨機整局（不塞骰） ----------
  await api('/api/test/dice', { queue: [] });
  await page.selectOption('#speed', '2.5');
  let guard = 0;
  while ((await st()).phase !== 'over' && guard++ < 400) {
    await idle();
    if (await page.$('#result[open]')) break;
    await page.click('#act');
    await page.waitForFunction(() => __summit.flow !== 'idle' || __summit.state.phase === 'over', null, { timeout: 5000 }).catch(() => {});
    if (guard % 3 === 0) await page.click('#skip').catch(() => {});
  }
  await page.waitForSelector('#result[open]', { timeout: 20000 });
  s = await st();
  check('隨機骰序完整一局可以打到結算', s.phase === 'over' && s.players[s.winner].pos === 100, `${guard} 次操作`);
  await page.click('#lookboard');

  // ---------- 山背面：待機剪影、行動時鏡頭繞過去 ----------
  await page.evaluate(() => document.querySelector('#result').open && document.querySelector('#result').close());
  await page.click('#btn-restart'); await idle();
  await setup([13, 1, 26, 40], [0, 1, 2, 3]);       // 小松在山背面第 13 格，苔苔在正面第 1 格
  await page.waitForTimeout(300);
  const ghosts = await page.evaluate(() => __summit.world.pieces.map(p => p.ghost.visible));
  check('待機時山背面的棋偶顯示剪影、正面的不顯示', ghosts[0] === true && ghosts[1] === false, JSON.stringify(ghosts));
  await shot('17-back-silhouette');
  await dice([1, 1]);
  await page.click('#act');
  const facing = await page.evaluate(async () => {
    let best = -2; const W = __summit.world;
    while (__summit.flow !== 'idle') {
      const p = W.pieces[0].root.position, cy = Math.atan2(W.camera.position.x, W.camera.position.z);
      best = Math.max(best, Math.cos(Math.atan2(p.x, p.z) - cy));
      await new Promise(r => setTimeout(r, 80));
    }
    return best;
  });
  check('行動時鏡頭繞到山背面那一面（自動運鏡）', facing > 0.9, `同向程度 ${facing.toFixed(2)}`);
  await consistent('山背面行動');

  // ---------- 窄視窗 390×844 ----------
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector('#result').open && document.querySelector('#result').close());
  await page.click('#btn-restart');
  if (await page.$('#confirm[open]')) await page.click('#confirmyes');   // 對局進行中重開要先確認
  await idle();
  await shot('30-narrow-top');
  const narrow = await page.evaluate(() => {
    const act = document.querySelector('#act').getBoundingClientRect();
    return { scrollW: document.documentElement.scrollWidth, actW: act.width, actTop: act.top + scrollY };
  });
  check('窄視窗沒有水平捲動', narrow.scrollW <= 392, `scrollWidth=${narrow.scrollW}`);
  await page.evaluate(() => document.querySelector('#act').scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, '31-narrow-panel.png') });
  check('窄視窗主要按鈕可見且夠大', narrow.actW > 300, `寬 ${narrow.actW}px`);
  await page.evaluate(() => scrollTo(0, 0));
  // 窄視窗打一手
  await dice([2, 3]);
  await page.evaluate(() => document.querySelector('#act').scrollIntoView({ block: 'center' }));
  await page.click('#act');
  await idle();
  await page.evaluate(() => scrollTo(0, 0));
  await shot('32-narrow-after-roll');
  await page.setViewportSize({ width: 1280, height: 720 });

  check('沒有 JavaScript 錯誤', errors.length === 0, errors.join(' / '));
  await browser.close();
  const failed = results.filter(r => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通過（${BROWSER}）`);
  fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify({ browser: BROWSER, exe: EXE, date: new Date().toISOString(), results }, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
