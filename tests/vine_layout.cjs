// 藤蔓佈局測試：每條藤蔓應從「下面那條路」直接接到「正上方那條路」，不可繞遠、不可跨過中間的路。
// 頁面需提供 window.__layout = { cells:[{n,x,y,z}], path:[{x,y,z}...密集取樣], vines:{起:終}, pathWidth }
// 用法：node tests/vine_layout.cjs [網址]
//   預設網址：http://127.0.0.1:5036/static/mockup/mountain.html?view=front
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const URL = process.argv[2] || 'http://127.0.0.1:5036/static/mockup/mountain.html?view=front';
const EXE = process.env.BROWSER_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

// 門檻（可依實際山的大小調整）
const LIMIT = {
  sameFaceDeg: 25,   // 起終點繞山角度差上限：同一面
  minRise: 1.0,      // 終點至少比起點高這麼多，才算「上面那條路」而不是沿路走
  maxLength: 4.5,    // 藤蔓直線長度上限（場景單位，1 = 一格寬）
  maxHoriz: 3.0,     // 水平偏移上限：應該接近正上方
};

function analyse(L) {
  const P = L.path, C = Object.fromEntries(L.cells.map(c => [c.n, c]));
  const nearestIdx = c => { let b = 0, bd = Infinity; P.forEach((p, i) => { const d = (p.x - c.x) ** 2 + (p.y - c.y) ** 2 + (p.z - c.z) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
  const ang = c => Math.atan2(c.x, c.z);
  // 山路總長換算：每格大約對應多少個取樣點
  const perCell = P.length / 100;
  return Object.entries(L.vines).map(([a, b]) => {
    const A = C[a], B = C[b];
    let dθ = (ang(B) - ang(A)) * 180 / Math.PI; dθ = ((dθ + 540) % 360) - 180;
    const horiz = Math.hypot(B.x - A.x, B.z - A.z), rise = B.y - A.y;
    const length = Math.hypot(horiz, rise);
    // 中間隔了幾條路：沿藤蔓（起→終的直線）取樣，看是否有別段山路從中間經過
    const ia = nearestIdx(A), ib = nearestIdx(B), skip = perCell * 1.2;
    const hits = [];
    for (let k = 1; k < 40; k++) {
      const t = k / 40, x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t, y = A.y + rise * t;
      P.forEach((p, i) => {
        if (Math.abs(i - ia) < skip || Math.abs(i - ib) < skip) return;
        if (p.y <= A.y + 0.4 || p.y >= B.y - 0.4) return;
        if (Math.hypot(p.x - x, p.z - z) < L.pathWidth * 0.6 || (Math.hypot(p.x - x, p.z - z) < 2.5 && Math.abs(p.y - y) < 0.6)) hits.push(i);
      });
    }
    // 連續的取樣索引算同一條路
    hits.sort((m, n) => m - n);
    const layers = []; for (const i of hits) { if (!layers.length || i - layers[layers.length - 1].at(-1) > perCell * 3) layers.push([i]); else layers[layers.length - 1].push(i); }
    const cellOf = i => { const q = P[i]; let b = 1, bd = Infinity; for (const c of L.cells) { const d = (c.x - q.x) ** 2 + (c.y - q.y) ** 2 + (c.z - q.z) ** 2; if (d < bd) { bd = d; b = c.n; } } return b; };
    const between = layers.map(r => cellOf(r[Math.floor(r.length / 2)]));
    const checks = {
      同一面: Math.abs(dθ) <= LIMIT.sameFaceDeg,
      往上一層: rise >= LIMIT.minRise,
      中間沒隔路: layers.length === 0,
      不繞遠: length <= LIMIT.maxLength && horiz <= LIMIT.maxHoriz,
    };
    return { vine: `${a}→${b}`, dθ: +dθ.toFixed(1), horiz: +horiz.toFixed(2), rise: +rise.toFixed(2), length: +length.toFixed(2), between, checks, ok: Object.values(checks).every(Boolean) };
  });
}

// 自我檢查：用手造的佈局確認測試本身會判對
function synthetic(withMiddle) {
  // 一面山坡上的之字形：每排 10 格、排距 2、每排高 1.2；第 3 格正上方是下一排的第 18 格
  const cells = [], path = [];
  for (let n = 1; n <= 100; n++) {
    const row = Math.floor((n - 1) / 10), k = (n - 1) % 10, dir = row % 2 ? -1 : 1;
    cells.push({ n, x: dir > 0 ? k - 4.5 : 4.5 - k, y: row * 1.2, z: 10 - row * 2 });   // 山坡在山中心正前方 z=10 起
  }
  for (let i = 0; i < 99; i++) for (let s = 0; s < 10; s++) { const a = cells[i], b = cells[i + 1], t = s / 10; path.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }); }
  path.push(cells[99]);
  // 好的：3→18（下一排正上方）；壞的：3→38（中間隔一排，第 18 格那排）
  return { cells, path, vines: withMiddle ? { 3: 38 } : { 3: 18 }, pathWidth: 1.5 };
}
if (process.argv.includes('--self-test')) {
  const good = analyse(synthetic(false))[0], bad = analyse(synthetic(true))[0];
  console.log('好佈局 3→18：', good.ok ? 'PASS（正確）' : 'FAIL（測試有誤）', JSON.stringify(good.checks));
  console.log('壞佈局 3→38：', !bad.ok && !bad.checks['中間沒隔路'] ? '判定失敗（正確），中間經過第 ' + bad.between.join('、') + ' 格' : '沒抓到（測試有誤）', JSON.stringify(bad.checks));
  process.exit(good.ok && !bad.ok && !bad.checks['中間沒隔路'] ? 0 : 1);
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  await page.goto(URL);
  await page.waitForFunction(() => window.__layout, null, { timeout: 60000 });
  const L = await page.evaluate(() => window.__layout);
  await browser.close();
  const res = analyse(L);
  console.log(`門檻：同一面 ≤${LIMIT.sameFaceDeg}°、上升 ≥${LIMIT.minRise}、長度 ≤${LIMIT.maxLength}、水平偏移 ≤${LIMIT.maxHoriz}\n`);
  for (const r of res) {
    const bad = Object.entries(r.checks).filter(([, v]) => !v).map(([k]) => k);
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  藤蔓 ${r.vine}  角度差 ${r.dθ}°  水平 ${r.horiz}  上升 ${r.rise}  長度 ${r.length}` +
      (r.between.length ? `  中間經過第 ${r.between.join('、')} 格附近的路` : '') + (bad.length ? `  ✗ ${bad.join('、')}` : ''));
  }
  const pass = res.filter(r => r.ok).length;
  console.log(`\n${pass}/${res.length} 條藤蔓通過`);
  // 格子不重疊：不相鄰的兩格，水平太近時必須有足夠高差（上下層），否則就是疊在一起
  const clashes = [];
  for (const a of L.cells) for (const b of L.cells) {
    if (b.n <= a.n + 1) continue;
    const h = Math.hypot(a.x - b.x, a.z - b.z), v = Math.abs(a.y - b.y);
    if (h < 0.95 && v < 0.9) clashes.push(`${a.n}/${b.n}（水平 ${h.toFixed(2)}、高差 ${v.toFixed(2)}）`);
  }
  console.log(clashes.length ? `FAIL  格子重疊 ${clashes.length} 處：${clashes.slice(0, 12).join('、')}` : 'PASS  100 格沒有任何兩格重疊');
  const out = path.join(__dirname, '..', 'screenshots', 'mountain-mockup', 'vine-layout.json');
  fs.writeFileSync(out, JSON.stringify({ url: URL, limit: LIMIT, results: res, clashes, date: new Date().toISOString() }, null, 2));
  process.exit(pass === res.length && !clashes.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(2); });
