// 怪物 / 海克斯左下双血条验收：赛艇耐久主条 + 角色血量副条，船毁互换、回满换回。
//   node tests/dual_hp_probe.mjs     （先起 dev：npx vite --port 5199 --strictPort）
// 输出：shots/verify/dual_hp_normal.jpg / dual_hp_swapped.jpg
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureTestAccount, seedExpr } from './_account.mjs';

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const stamp = `${Date.now()}`;
const profile = path.resolve(`D:/3dgame-tmp/browser/dual-hp-${stamp}`);
const port = 9910 + (Number(stamp.slice(-2)) % 40);
const url = process.env.WB_URL || 'http://127.0.0.1:5199/';
const shots = path.resolve('shots/verify');

const child = spawn(edge, [
  '--headless', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1280,720', 'about:blank',
], { stdio: 'ignore' });

let ws; let seq = 0; const pending = new Map();
const cdp = (m, p = {}, timeout = 90000) => {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method: m, params: p }));
  return new Promise((res, rej) => {
    const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + m)); }, timeout);
    pending.set(id, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  });
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = (expression) => cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
const val = (r) => r?.result?.value ?? r?.exceptionDetails?.exception?.description;
const fails = [];
const ok = (cond, label, extra) => {
  if (cond) console.log('  \u2713 ' + label);
  else { fails.push(label); console.log('  \u2717 ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
};

async function waitJson(u, timeout = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(u); if (r.ok) return r.json(); } catch {}
    await sleep(150);
  }
  throw new Error('timeout ' + u);
}
async function waitFor(expr, timeout = 45000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    last = val(await evaluate(expr));
    if (last) return last;
    await sleep(250);
  }
  throw new Error('timeout ' + expr + ' last=' + JSON.stringify(last));
}

const SNAP = `(() => {
  const rows = [...document.querySelectorAll('#player-list .pl-self, #player-list .pl-row')];
  const host = document.getElementById('player-hud');
  return {
    shown: !!host && !host.classList.contains('hidden'),
    overflow: host ? host.scrollWidth - host.clientWidth : -1,
    height: host ? Math.round(host.getBoundingClientRect().height) : 0,
    rows: rows.map((r) => ({
      self: r.classList.contains('pl-self'),
      bars: [...r.querySelectorAll('.duo-bar')].map((b) => {
        const fill = b.querySelector('.pl-hp i');
        return {
          cls: b.className,
          label: b.querySelector('.duo-label')?.textContent || '',
          width: fill?.style.width || '',
          fill: fill ? getComputedStyle(fill).backgroundImage.slice(0, 52) : '',
          box: (() => { const q = b.getBoundingClientRect(); return { x: Math.round(q.x), y: Math.round(q.y), w: Math.round(q.width), h: Math.round(q.height) }; })(),
        };
      }),
    })),
  };
})()`;

async function setHp(boat, me, ai) {
  await evaluate(`(() => {
    const g = window.__game, bm = g.bossMode;
    const ps = [...bm.players.values()];
    const p0 = ps.find((p) => p.id === bm.myId) || ps[0];
    p0.vehicleHp = ${boat}; p0.hp = ${me}; p0.alive = true;
    const p1 = ps.find((p) => p !== p0);
    if (p1) { p1.vehicleHp = ${ai}; p1.hp = ${me}; p1.alive = true; }
    return 1;
  })()`);
  await sleep(450);
  return val(await evaluate(SNAP));
}

async function shot(name) {
  const box = val(await evaluate(`(() => { const r = document.getElementById('player-hud').getBoundingClientRect();
    return { x: Math.round(r.x) - 6, y: Math.round(r.y) - 6, width: Math.round(r.width) + 12, height: Math.round(r.height) + 12 }; })()`));
  const s = await cdp('Page.captureScreenshot', {
    format: 'jpeg', quality: 94,
    clip: { ...box, scale: 2 },
  }, 60000);
  const buf = Buffer.from(s.data, 'base64');
  await fs.writeFile(path.join(shots, name), buf);
  console.log('  \u2192 shots/verify/' + name + '  ' + buf.length + 'B');
}

async function main() {
  await fs.mkdir(shots, { recursive: true });
  const info = await waitJson(`http://127.0.0.1:${port}/json/version`);
  const target = (await waitJson(`http://127.0.0.1:${port}/json/list`)).find((t) => t.type === 'page');
  ws = new (await import('ws')).default(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p.resolve(m.result || m); }
  });
  await cdp('Runtime.enable');

  console.log('[1/3] 进入怪物模式');
  const token = await ensureTestAccount('http://127.0.0.1:3000', '双血条探针');
  if (!token) throw new Error('拿不到测试账号 token（需要 server :3000）');
  await cdp('Page.navigate', { url });
  await sleep(900);
  await evaluate(seedExpr({ name: '双血条探针', token }));
  await cdp('Page.reload');
  await sleep(1800);
  await waitFor(`typeof document.querySelector('#btn-solo')?.onclick === 'function'`, 25000);
  // /auth/session 异步校验偶尔会清掉刚种的 token，点入口前再补一次
  await evaluate(seedExpr({ name: '双血条探针', token }));
  await evaluate(`document.querySelector('#btn-solo').click(); 1`);
  await waitFor(`!document.querySelector('#lobby')?.classList.contains('hidden')`, 25000);
  const variant = process.env.HEX === '1' ? '[data-variant="hex"]' : '';
  await evaluate(`document.querySelector('#btn-lobby-mode').click(); 1`);
  await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="boss"]${variant}')`, 20000);
  await evaluate(`document.querySelector('#lobby-pick-body [data-mode="boss"]${variant}').click(); 1`);
  await evaluate(`document.querySelector('#btn-lobby-pick-close')?.click(); 1`);
  await evaluate(`(() => { const s=document.querySelector('#sel-ai'); if (s) { s.value='1'; if (s.onchange) s.onchange(); } return 1; })()`);
  await evaluate(`document.querySelector('#btn-start-race').click(); 1`);
  await waitFor(`!!window.__game?.bossMode`, 50000);
  await evaluate(`(() => { const g=window.__game; g.phase='racing'; g.countdownLeft=0;
    for (let i=0;i<120;i++) g.bossMode.update(0.2,i*0.2); return 1; })()`);
  await sleep(900);

  console.log('[2/3] 检查两条 / 船毁互换 / 回满换回');
  const a = await setHp(55, 100, 55);
  ok(a.shown, '玩家面板可见');
  ok(a.rows.length >= 2, '本人 + 队友共两行', a.rows.length);
  ok(a.rows.every((r) => r.bars.length === 2), '每行都是双血条', a.rows.map((r) => r.bars.length));
  ok(a.rows[0].bars[0].cls.includes('kind-boat') && a.rows[0].bars[1].cls.includes('kind-char'),
    '常态：赛艇主条在上、角色副条在下', a.rows[0].bars.map((b) => b.cls));
  ok(a.rows[0].bars[0].cls.includes('duo-main') && a.rows[0].bars[1].cls.includes('duo-sub'),
    '主条宽、副条缩进右下', a.rows[0].bars.map((b) => b.box));
  ok(a.rows[0].bars[1].box.x > a.rows[0].bars[0].box.x && a.rows[0].bars[1].box.y > a.rows[0].bars[0].box.y,
    '副条确实在主条右下方', a.rows[0].bars.map((b) => b.box));
  ok(a.rows[0].bars[0].width === '100%' && a.rows[0].bars[1].width === '100%', '初始两条都是满血');
  ok(a.overflow <= 1, '面板没有横向溢出', a.overflow);
  await shot('dual_hp_normal.jpg');

  const b = await setHp(0, 50, 0);
  ok(b.rows[0].bars[0].cls.includes('kind-char') && b.rows[0].bars[1].cls.includes('kind-boat'),
    '船毁：角色血条换到主位、赛艇条换到副位', b.rows[0].bars.map((b) => b.cls));
  ok(b.rows[0].bars[0].width === '50%', '角色血条显示 50%', b.rows[0].bars[0].width);
  ok(b.rows[0].bars[1].width === '0%', '赛艇耐久显示 0%', b.rows[0].bars[1].width);
  ok(b.rows[1].bars[0].cls.includes('kind-char'), '队友同样各自互换', b.rows[1].bars.map((b) => b.cls));
  await shot('dual_hp_swapped.jpg');

  const c = await setHp(55, 100, 55);
  ok(c.rows[0].bars[0].cls.includes('kind-boat'), '耐久回满后自动换回原位置', c.rows[0].bars.map((b) => b.cls));

  console.log('[3/3] 结果');
  if (fails.length) { console.log('FAIL\n - ' + fails.join('\n - ')); process.exitCode = 1; }
  else console.log('PASS 双血条布局 / 互换 / 恢复全部通过');
}

main().catch((e) => { console.error('FAIL', e.message); process.exitCode = 1; }).finally(async () => {
  try { ws?.close(); } catch {}
  if (child.pid) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
});
