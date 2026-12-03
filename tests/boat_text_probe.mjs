// 头顶飘字探针（道具反馈）
//
//   node tests/boat_text_probe.mjs
//   TONES=gold,green,red node tests/boat_text_probe.mjs
//
// 干什么：
//   ① 进一局单人竞速（有 localBoat 就能投影锚点），把 5 个色调各推一条，
//      量出 DOM 的真实位置/字号/颜色，并逐条截图到 shots/boat-text/；
//   ② 验证两条堆叠：旧的往上让 30px，最新的贴船头；
//   ③ 验证寿命到期后 DOM 会被清干净（模式退出不能留节点）。
//
// 为什么不直接调 Items：这条通道只管「画」，逻辑侧（谁该看到哪句话）
// 由 Items 的 #float 过滤，探针只验证渲染层，避免进道具赛还要凑对手。
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import WebSocket from 'ws';
import { ensureTestAccount } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = `D:/3dgame-tmp/browser/bt-${stamp}`;
const port = 9870 + (Number(stamp.slice(-3)) % 25);
const base = process.env.WB_URL || 'http://127.0.0.1:5199/';
const url = `${base}?raceIntro=0`;
const MAP = process.env.MAP || 'strait';
const BOAT = process.env.BOAT || 'rower';
// 道具赛才有 Items（护盾/飞鱼…），链路测试需要它；设 MODE=race 可跳回竞速
const MODE = process.env.MODE || 'item';
const TONES = (process.env.TONES || 'gold,green,red,purple,blue').split(',');

const CASES = {
  gold: { main: '咬中 4 人', sub: '飞鱼群' },
  green: { main: '挡下了', sub: '深水炸弹' },
  red: { main: '未命中', sub: '目标护盾' },
  purple: { main: '被关进异世界', sub: '泡泡蜻蜓' },
  blue: { main: '已发射', sub: '追踪导弹' },
};

const child = spawn(edge, ['--headless=new', '--no-sandbox', '--use-angle=d3d11',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,760', 'about:blank'], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map();
const cdp = (m, p = {}, t = 180000) => {
  const id = ++seq; ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const to = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + m)); }, t);
    pending.set(id, { resolve: (v) => { clearTimeout(to); res(v); }, reject: (e) => { clearTimeout(to); rej(e); } });
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = (e) => cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
const val = (r) => r?.result?.value ?? r?.exceptionDetails?.exception?.description;

async function waitFor(expr, timeout = 90000, label = expr) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr));
    if (last) return last;
    await sleep(250);
  }
  throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
}

let failed = 0;
const report = (ok, msg) => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
};

async function startSolo() {
  await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 90000);
  await evaluate(`document.querySelector('#btn-solo').click(); 1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 60000);
  await evaluate(`document.querySelector('#btn-lobby-boat')?.click(); 1`);
  try {
    await waitFor(`!!document.querySelector('.lp-card[data-boat="${BOAT}"]')`, 20000);
  } catch (e) {
    const dump = val(await evaluate(`(() => {
      const q = (s) => document.querySelector(s);
      return {
        lobbyHidden: q('#lobby')?.classList.contains('hidden'),
        lobbyDisp: q('#lobby') ? getComputedStyle(q('#lobby')).display : 'no',
        boatBtn: !!q('#btn-lobby-boat'),
        boatBtnDisabled: !!q('#btn-lobby-boat')?.disabled,
        boatBtnCls: q('#btn-lobby-boat')?.className,
        drawerCls: q('#lobby-pick-drawer')?.className,
        bodyKids: q('#lobby-pick-body')?.children.length,
        cards: document.querySelectorAll('.lp-card').length,
        pickCards: document.querySelectorAll('.lp-card[data-boat]').length,
        text: (q('#lobby-pick-body')?.textContent || '').slice(0, 100),
      };
    })()`));
    console.error('大厅诊断:', JSON.stringify(dump));
    throw e;
  }
  await evaluate(`document.querySelector('.lp-card[data-boat="${BOAT}"]').click(); 1`);
  await sleep(250);
  await evaluate(`document.querySelector('#btn-lobby-map').click(); 1`);
  await waitFor(`!!document.querySelector('.lp-card[data-map="${MAP}"]')`, 60000);
  await evaluate(`document.querySelector('.lp-card[data-map="${MAP}"]').click(); 1`);
  await sleep(300);
  // 模式：道具赛（Items 才有意义）。找不到卡片就留在竞速，链路测试自动 skip
  await evaluate(`document.querySelector('#btn-lobby-mode')?.click(); 1`);
  await sleep(300);
  const modeOk = val(await evaluate(`(() => {
    const c = document.querySelector('.lp-pill[data-mode="${MODE}"], .lp-boss-card[data-mode="${MODE}"]');
    if (!c) return false;
    c.click();
    return true;
  })()`));
  if (modeOk) await sleep(350);
  else console.log(`  · 没找到模式卡 ${MODE}，留在竞速模式`);
  await evaluate(`(() => { const s = document.querySelector('#sel-ai'); if (s) { s.value = '0'; s.dispatchEvent(new Event('change', { bubbles: true })); } return 1; })()`);
  await evaluate(`document.querySelector('#btn-start-race').click(); 1`);
  await waitFor(`!!window.__game?.localBoat`, 120000);
  await waitFor(`window.__game?.phase === 'racing'`, 240000);
  await sleep(500);
}

/** 直接往 Game 的队列里塞一条（绕过 Items 的可见性过滤，只测渲染层） */
const pushText = (main, sub, tone, life = 4) => evaluate(`(() => {
  const g = window.__game;
  const now = performance.now() / 1000;
  g.boatTexts.length = 0;
  g.boatTextSeq += 1;
  g.boatTexts.push({ key: 'probe' + g.boatTextSeq, main: ${JSON.stringify(main)}, sub: ${JSON.stringify(sub)}, tone: '${tone}', born: now, life: ${life} });
  g.boatTextAnchor = null;
  return 1;
})()`);

try {
  let info;
  for (let i = 0; i < 160; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/list`); if (r.ok) { info = await r.json(); break; } } catch { /* */ }
    await sleep(150);
  }
  ws = new WebSocket(info.find((t) => t.type === 'page').webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  });
  await cdp('Runtime.enable'); await cdp('Page.enable');
  await cdp('Page.navigate', { url });
  await sleep(1800);
  // 入口有账号门（withAccount）：没有真 token 时点 #btn-solo 只会弹登录框，
  // 大厅永远进不去。先拿一个真账号写进 localStorage，再刷新一次。
  const token = await ensureTestAccount('http://127.0.0.1:3000', '飘字探针');
  if (!token) throw new Error('拿不到测试账号 token（server.js 没起？）');
  await evaluate(`localStorage.setItem('rr-account-token', ${JSON.stringify(token)}); localStorage.setItem('rr-name', '飘字探针'); 1`);
  await cdp('Page.reload');
  await sleep(2600);
  await startSolo();

  await fs.mkdir('shots/boat-text', { recursive: true });

  for (const tone of TONES) {
    const c = CASES[tone] || CASES.blue;
    await pushText(c.main, c.sub, tone);
    await sleep(420);

    const geo = val(await evaluate(`(() => {
      const root = document.querySelector('#boat-text');
      const el = root?.querySelector('.bt-item');
      if (!el) return null;
      const main = el.querySelector('.bt-main');
      const sub = el.querySelector('.bt-sub');
      const r = el.getBoundingClientRect();
      const mr = main.getBoundingClientRect();
      const sr = sub.getBoundingClientRect();
      const cs = getComputedStyle(main);
      return {
        count: root.querySelectorAll('.bt-item').length,
        tone: el.dataset.tone,
        op: parseFloat(el.style.opacity || '0'),
        x: +r.left.toFixed(1), y: +r.top.toFixed(1),
        w: +r.width.toFixed(1), h: +r.height.toFixed(1),
        cx: +(r.left + r.width / 2).toFixed(1),
        cy: +(r.top + r.height / 2).toFixed(1),
        mainSize: cs.fontSize,
        subSize: getComputedStyle(sub).fontSize,
        stroke: cs.webkitTextStrokeWidth,
        bgClip: cs.webkitBackgroundClip || cs.backgroundClip,
        mainInside: mr.left >= r.left - 1 && mr.right <= r.right + 1,
        subText: sub.textContent,
        vw: innerWidth, vh: innerHeight,
      };
    })()`));

    const checks = {
      '只画一条': geo && geo.count === 1,
      '色调正确': geo && geo.tone === tone,
      '可见': geo && geo.op > 0.5,
      '裁字生效': /text/.test(geo?.bgClip || ''),
      '主字 19~23px': geo && parseFloat(geo.mainSize) >= 19 && parseFloat(geo.mainSize) <= 23,
      '副字 10~13px': geo && parseFloat(geo.subSize) >= 10 && parseFloat(geo.subSize) <= 13,
      '描边 0.8~1.6px': geo && parseFloat(geo.stroke) >= 0.8 && parseFloat(geo.stroke) <= 1.6,
      '在主字框内': geo && geo.mainInside,
      '水平居中': geo && Math.abs(geo.cx - geo.vw / 2) < 40,
      '纵向在船位区域': geo && geo.cy > geo.vh * 0.35 && geo.cy < geo.vh * 0.85,
      '副字是技能名': geo && geo.subText === c.sub,
    };
    const bad = Object.entries(checks).filter(([, v]) => !v).map(([k]) => k);
    report(bad.length === 0, `[${tone}] ${geo?.w}×${geo?.h} @ (${geo?.x},${geo?.y}) `
      + `主字 ${geo?.mainSize} 副字 ${geo?.subSize}` + (bad.length ? ` ✗ ${bad.join('/')}` : ''));

    try {
      const clip = {
        x: Math.max(0, geo.x - 40), y: Math.max(0, geo.y - 40),
        width: geo.w + 80, height: geo.h + 80, scale: 2,
      };
      const shot = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 92, clip });
      await fs.writeFile(`shots/boat-text/bt-${tone}.jpg`, Buffer.from(shot.data, 'base64'));
      console.log(`  shot → shots/boat-text/bt-${tone}.jpg`);
    } catch (e) {
      console.log(`  shot skipped (${tone}): ${e.message}`);
    }
  }

  // ---- 堆叠：两条时旧的必须在上方 30px 左右 ----
  await evaluate(`(() => {
    const g = window.__game;
    const now = performance.now() / 1000;
    g.boatTexts.length = 0;
    g.boatTextAnchor = null;
    g.boatTextSeq += 1;
    g.boatTexts.push({ key: 'p-old', main: '命中', sub: '追踪导弹', tone: 'gold', born: now, life: 4 });
    g.boatTextSeq += 1;
    g.boatTexts.push({ key: 'p-new', main: '咬中 4 人', sub: '飞鱼群', tone: 'blue', born: now, life: 4 });
    return 1;
  })()`);
  await sleep(380);
  const stack = val(await evaluate(`(() => {
    const items = [...document.querySelectorAll('#boat-text .bt-item')];
    if (items.length !== 2) return { count: items.length };
    const a = items[0].getBoundingClientRect();
    const b = items[1].getBoundingClientRect();
    return { count: 2, gap: +(b.top - a.top).toFixed(1), a: items[0].textContent, b: items[1].textContent };
  })()`));
  report(stack?.count === 2 && stack.gap > 24 && stack.gap < 40,
    `堆叠 2 条 gap=${stack?.gap}px（期望 ≈30）`);
  try {
    const rs = await cdp('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    await fs.writeFile('shots/boat-text/bt-stack-full.jpg', Buffer.from(rs.data, 'base64'));
    console.log('  shot → shots/boat-text/bt-stack-full.jpg');
  } catch { /* 整屏截图失败不影响判定 */ }

  // ---- 到期清理 ----
  await sleep(4200);
  const left = val(await evaluate(`document.querySelectorAll('#boat-text .bt-item').length`));
  report(left === 0, `到期后 DOM 清零（剩 ${left} 个）`);

  // ---- 链路：Items.useItem → onFloat → Game 队列 → DOM ----
  // 放一个护盾（自我道具，不需要对手），断言三件事：主字、副字、颜色。
  const hasItems = val(await evaluate(`!!window.__game?.items`));
  if (hasItems) {
    const dbg = val(await evaluate(`(() => {
      const g = window.__game;
      g.boatTexts.length = 0;
      g.boatTextAnchor = null;
      const r = g.items.useItem(g.myId, 'shield', 0);
      return {
        ret: r, queue: g.boatTexts.length, myId: g.myId,
        isBoss: g.isBoss, mode: g.mode,
        shield: g.localBoat?.shieldTimer,
        hasFloat: typeof g.items.onFloat,
      };
    })()`));
    await sleep(420);
    const chain = val(await evaluate(`(() => {
      const el = document.querySelector('#boat-text .bt-item');
      if (!el) return null;
      return {
        main: el.querySelector('.bt-main')?.textContent,
        sub: el.querySelector('.bt-sub')?.textContent,
        tone: el.dataset.tone,
      };
    })()`));
    report(chain?.main === '护盾展开' && chain?.sub === '免疫 3s' && chain?.tone === 'blue',
      `链路 护盾展开 → 「${chain?.main} / ${chain?.sub}」tone=${chain?.tone}`
      + (chain ? '' : ` debug=${JSON.stringify(dbg)}`));
  } else {
    console.log('  · skip 链路测试：当前模式没有 Items');
  }

  // ---- 中央提示条不受影响：道具文案不再挤占该槽 ----
  const noticeClean = val(await evaluate(`(() => {
    const g = window.__game;
    return !(g.notice && /护盾抵挡了攻击/.test(g.notice.main || ''));
  })()`));
  report(noticeClean, '中央提示条不再出现「护盾抵挡了攻击」旧文案');
} catch (e) {
  failed += 1;
  console.error('PROBE FAILED:', e.message);
} finally {
  try { ws?.close(); } catch { /* */ }
  try { child.kill(); } catch { /* */ }
  console.log(failed ? `\n${failed} 项失败` : '\n全部通过');
  process.exit(failed ? 1 : 0);
}
