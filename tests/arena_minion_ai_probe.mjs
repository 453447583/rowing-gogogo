// 大乱斗小兵 AI 长跑验收：出兵后必须持续推进，不许「开局/第二波静止」。
// 用法：node tests/arena_minion_ai_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import WebSocket from 'ws';

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve('D:/3dgame-tmp/browser/arena-minion-ai-' + Date.now());
const port = 9595;
const httpPort = 5195;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (m) => { throw new Error(m); };
const ok = (c, label, extra) => {
  if (c) console.log('  ✓ ' + label + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  else fail(label + (extra === undefined ? '' : ' ' + JSON.stringify(extra)));
};
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  stdio: 'ignore', env: { ...process.env, PORT: String(httpPort) },
});
for (let i = 0; i < 100; i++) {
  try { if ((await fetch(`http://127.0.0.1:${httpPort}/`)).ok) break; } catch {}
  await wait(200);
}
const child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=900,560',
  `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let tabs = null;
  for (let i = 0; i < 180 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
  }
  if (!tabs?.length) throw new Error('Edge CDP 未就绪（端口 ' + port + '）');
  ws = new WebSocket((tabs.find((t) => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  let seq = 0;
  const pending = new Map();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) {
      const q = pending.get(m.id); pending.delete(m.id);
      if (m.error) q.rej(new Error(m.error.message)); else q.res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const msg = (d.exception?.description || d.text || '').split('\n')[0];
      if (/texImage2D|getParameter|effekseer|null function|network error|WebGL/i.test(msg)) return;
      errors.push(msg);
    }
  });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  const cdp = (method, params = {}) => {
    const id = ++seq;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => {
      const t = setTimeout(() => { pending.delete(id); rej(new Error('cdp timeout ' + method)); }, 120000);
      pending.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    });
  };
  await cdp('Runtime.enable');
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', {
      expression: `(function(){ try { return (${expr}); } catch (e) { return 'ERR:' + e.message; } })()`,
      returnByValue: true,
    });
    if (r.exceptionDetails) return 'EXC:' + (r.exceptionDetails.exception?.description || '');
    return r.result?.value;
  };
  const waitFor = async (expr, timeout = 60000, label = expr) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < timeout) {
      last = await ev(expr);
      if (last) return last;
      await wait(200);
    }
    throw new Error('timeout ' + label + ' last=' + JSON.stringify(last));
  };

  // ---- 进入大乱斗（0 AI，纯兵线） ----
  await wait(1200);
  try {
    await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', 90000, 'btn-solo');
  } catch (e) {
    console.log('DEBUG url=', await ev('location.href'));
    console.log('DEBUG title=', await ev('document.title'));
    console.log('DEBUG body=', String(await ev('document.body ? document.body.innerText.slice(0,600) : "no-body"')).replace(/\n/g, ' | '));
    console.log('DEBUG scripts=', await ev('[...document.scripts].map(s=>s.src).slice(0,5).join(",")'));
    console.log('DEBUG errors=', errors.slice(0, 5));
    throw e;
  }
  await ev('localStorage.setItem("rr-account-token","probe-token")');
  await ev('document.querySelector("#btn-solo").click()');
  await waitFor('!document.querySelector("#lobby").classList.contains("hidden")', 25000, 'lobby');
  await ev('document.querySelector("#btn-lobby-mode").click()');
  await waitFor('!!document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]")', 20000, '模式抽屉');
  await ev('document.querySelector("#lobby-pick-body [data-mode=\\"arena\\"]").click()');
  await ev('(document.querySelector("#btn-lobby-pick-close")||{}).click?.()');
  await ev('document.querySelector("#btn-start-race").click()');
  await waitFor('!!window.__game && window.__game.mode === "arena" && !!window.__game.bossMode?.lane', 60000, 'game boot');
  await ev('(function(){const g=window.__game;g.renderer.setSize(320,200);return 1})()');
  await waitFor('window.__game.bossMode.phase === "countdown"', 25000, 'countdown');
  await ev(`(() => { const b = window.__game.bossMode; b.intro = 0; b.cinema = 0; b.countdown = 0; b.phase = 'fight'; return 1; })()`);
  await wait(300);

  // 纯兵线：玩家全部移出战场并置死，排除英雄/塔仇恨干扰
  const init = await ev(`(() => {
    const b = window.__game.bossMode, l = b.lane;
    for (const p of b.players.values()) {
      p.alive = false; p.respawn = 99999; p.footPos.x = 400; p.footPos.z = 400;
    }
    l.waveT = 0; l.waveNo = 0; l.elapsed = 0;
    window.__mp = {
      step: 0, idle: new Map(), examples: [], moved: new Map(),
      spawn: new Map(), waves: new Set(), maxWave: 0,
      stuck: new Map(), stuckExamples: [], attacks: 0,
    };
    return JSON.stringify({ minions: l.minions.size, waveT: l.waveT });
  })()`);
  console.log('① 初始化：', init);

  // 每块 600 帧（0.033s → 约 20s 游戏时间），共 15 块 ≈ 300s
  for (let chunk = 0; chunk < 15; chunk += 1) {
    const out = await ev(`(() => {
      const b = window.__game.bossMode, l = b.lane, S = window.__mp, dt = 0.033;
      for (let f = 0; f < 600; f += 1) {
        l.update(dt, 'fight');
        S.step += 1;
        for (const m of l.minions.values()) {
          if (!m.alive) continue;
          S.waves.add(m.waveNo);
          if (!S.spawn.has(m.id)) {
            S.spawn.set(m.id, { x: m.x, z: m.z, waveNo: m.waveNo, team: m.team, subKind: m.subKind });
            S.moved.set(m.id, 0);
          } else {
            const s = S.spawn.get(m.id);
            const moved = Math.hypot(m.x - s.x, m.z - s.z);
            if (moved > (S.moved.get(m.id) || 0)) S.moved.set(m.id, moved);
          }
          const seq = m.animSeq || 0;
          if (seq > (m.__seenSeq || 0)) S.attacks += seq - (m.__seenSeq || 0);
          m.__seenSeq = seq;
          const sp = Math.hypot(m.vel?.x || 0, m.vel?.z || 0);
          const tgt = m.target;
          const tgtDist = tgt ? Math.hypot(
            (tgt.footPos?.x ?? tgt.x) - m.x, (tgt.footPos?.z ?? tgt.z) - m.z) : Infinity;
          // 静止且没有可打目标 = 真正的站桩（有目标但在射程内停下打，是正常行为）
          const idleNow = sp < 0.15 && !tgt && !m.attackGoal;
          m.__idleT = idleNow ? (m.__idleT || 0) + dt : 0;
          // 有目标但够不着、又完全不动 = 卡在队形点「互相瞪眼」
          const range = m.subKind === 'melee' ? 1.8 : m.subKind === 'super' ? 2.0 : m.subKind === 'caster' ? 8 : 10;
          const stuckNow = !!tgt && sp < 0.2 && tgtDist > range + 0.8;
          m.__stuckT = stuckNow ? (m.__stuckT || 0) + dt : 0;
          if (m.__stuckT > (S.stuck.get(m.id) || 0)) {
            S.stuck.set(m.id, m.__stuckT);
            if (m.__stuckT > 3 && S.stuckExamples.length < 6) {
              S.stuckExamples.push({ id: m.id, wave: m.waveNo, team: m.team, sub: m.subKind,
                stuckT: +m.__stuckT.toFixed(1), tgtDist: +tgtDist.toFixed(1), range,
                x: +m.x.toFixed(1), z: +m.z.toFixed(1), formed: !!m.formed,
                targetId: m.targetId || null, tgtKind: tgt?.kind || tgt?.subKind || null,
                tgtTeam: tgt?.team || null, anchorZ: +(m.anchorZ ?? 0).toFixed(1),
                vel: +(Math.hypot(m.vel?.x || 0, m.vel?.z || 0)).toFixed(2) });
            }
          }
          if (m.__idleT > (S.idle.get(m.id) || 0)) {
            S.idle.set(m.id, m.__idleT);
            if (m.__idleT > 3 && S.examples.length < 8) {
              S.examples.push({ id: m.id, wave: m.waveNo, team: m.team, sub: m.subKind,
                idleT: +m.__idleT.toFixed(1), x: +m.x.toFixed(1), z: +m.z.toFixed(1),
                formed: !!m.formed, tgtDist: +tgtDist.toFixed(1),
                targetId: m.targetId || null, spawn: S.spawn.get(m.id) || null });
            }
          }
          S.maxWave = Math.max(S.maxWave, m.waveNo);
        }
      }
      const alive = [...l.minions.values()].filter((m) => m.alive);
      return JSON.stringify({ step: S.step, waveNo: l.waveNo, alive: alive.length,
        maxIdle: Math.max(0, ...[...S.idle.values()]) });
    })()`);
    if (String(out).startsWith('ERR') || String(out).startsWith('EXC')) fail('模拟失败：' + out);
    if (chunk % 3 === 2) console.log('  …模拟', JSON.parse(out));
  }

  const report = JSON.parse(await ev(`(() => {
    const S = window.__mp, l = window.__game.bossMode.lane;
    const spawns = [...S.spawn.values()];
    const byWave = {};
    for (const s of spawns) {
      byWave[s.waveNo] = byWave[s.waveNo] || { blue: 0, red: 0 };
      byWave[s.waveNo][s.team] += 1;
    }
    const movedFar = [];
    for (const [id, s] of S.spawn) {
      const m = l.minions.get(id);
      const rec = { id, wave: s.waveNo, team: s.team, sub: s.subKind, spawnZ: +s.z.toFixed(1) };
      if (m) rec.nowZ = +m.z.toFixed(1);
      rec.moved = +(S.moved.get(id) || 0).toFixed(1);
      movedFar.push(rec);
    }
    movedFar.sort((a, b) => (b.moved ?? -1) - (a.moved ?? -1));
    const firstWave = movedFar.filter((x) => x.wave === 1).slice(0, 8);
    const laterBest = movedFar.filter((x) => x.wave >= 2).slice(0, 8);
    const worst = [...S.idle.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, t]) => ({ id, idleT: +t.toFixed(1), spawn: S.spawn.get(id) || null }));
    const worstStuck = [...S.stuck.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, t]) => ({ id, stuckT: +t.toFixed(1), spawn: S.spawn.get(id) || null }));
    return JSON.stringify({ step: S.step, maxWave: S.maxWave, byWave, attacks: S.attacks,
      worst, worstStuck, stuckExamples: S.stuckExamples, examples: S.examples,
      firstWave, laterBest, movedTop: movedFar.slice(0, 6),
      alive: [...l.minions.values()].filter((m) => m.alive).length });
  })()`));
  console.log('② 长跑结果：', JSON.stringify(report, null, 1));

  const r = report;
  console.log('③ 卡射程样本：', JSON.stringify(r.stuckExamples || []));
  // 第一波必须离开出生点（出生到中线约 80m）
  ok(r.firstWave.length > 0 && r.firstWave.some((x) => x.moved > 20),
    '第一波小兵离开出生点并推进（不是开局站桩）', r.firstWave.slice(0, 3));
  // 第二波及以后也必须推进
  ok(r.laterBest.some((x) => x.moved > 15), '第二波起的小兵同样会推进', r.laterBest.slice(0, 3));
  // 无兵可打时最长静止时间
  ok(r.worst.every((x) => x.idleT < 6), '没有「无目标长时间站桩」的小兵', r.worst);
  ok(r.worstStuck.every((x) => x.stuckT < 5), '没有「有目标却停在射程外」的小兵', r.worstStuck);
  ok(r.maxWave >= 3, '长跑覆盖至少 3 波兵', r.maxWave);
  ok(r.attacks > 20, '小兵确实在挥刀/开火（不是只走不打）', r.attacks);
  ok(errors.length === 0, '无运行时异常', errors);
} finally {
  try { ws?.close(); } catch {}
  try { child.kill(); } catch {}
  try { server.kill(); } catch {}
}
console.log('arena minion AI probe PASS');
