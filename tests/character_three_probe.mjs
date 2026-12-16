// 三角色验收：女剑 / 男弓 / 玲珑法杖，竞速坐姿 + BOSS 下车技能。
//   CHAR=yaoshi01|boy01|girl01 MODE=boss|race node tests/character_three_probe.mjs
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { seedExpr } from './_account.mjs';

const CHAR = process.env.CHAR || 'yaoshi01';
const MODE = process.env.MODE || 'boss';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = path.resolve(`D:/3dgame-tmp/browser/three-${CHAR}-${Date.now()}`);
const cdpPort = 9490 + Math.floor(Math.random() * 9);
const httpPort = 5200 + Math.floor(Math.random() * 40);
const shots = path.resolve('shots/verify');
fs.mkdirSync(shots, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const server = spawn(process.execPath, [path.resolve('tests/serve-dist.mjs')], {
  env: { ...process.env, PORT: String(httpPort) }, stdio: 'ignore',
});
let child, ws, failures = 0, step = 'init';
const errors = [];
const ok = (cond, label, extra) => {
  if (cond) console.log('  PASS ' + label);
  else { failures++; console.error('  FAIL ' + label, extra ?? ''); }
};
try {
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    try { ready = (await fetch(`http://127.0.0.1:${httpPort}/`)).ok; } catch {}
    if (!ready) await wait(200);
  }
  if (!ready) throw new Error('静态服务未就绪');
  child = spawn(edge, ['--headless=new', '--use-angle=d3d11', '--no-sandbox',
    `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
    '--window-size=1280,760', `http://127.0.0.1:${httpPort}/`], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 150 && !tabs; i++) {
    try { const r = await fetch(`http://127.0.0.1:${cdpPort}/json`); if (r.ok) tabs = await r.json(); } catch {}
    if (!tabs) await wait(200);
  }
  if (!tabs) throw new Error('CDP 未就绪');
  ws = new WebSocket((tabs.find(t => t.type === 'page') || tabs[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  let seq = 0; const pending = new Map();
  ws.on('message', raw => {
    const m = JSON.parse(raw.toString());
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); m.error ? q.rej(new Error(m.error.message)) : q.res(m.result); return; }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text || '';
      if (/texImage2D|Overload resolution failed|null function or function signature mismatch/.test(d)) return;
      errors.push(d.split('\n').slice(0, 3).join(' | '));
    }
  });
  const cdp = (method, params = {}) => { const id = ++seq; ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => pending.set(id, { res, rej })); };
  await cdp('Runtime.enable');
  const ev = async expr => {
    const r = await cdp('Runtime.evaluate', { expression: `(()=>{try{return (${expr})}catch(e){return 'ERR:'+e.message}})()`, returnByValue: true });
    return r.result?.value;
  };
  const nap = ms => cdp('Runtime.evaluate', { expression: `new Promise(r=>setTimeout(r,${ms}))`, awaitPromise: true });
  const waitFor = async (expr, label, ms = 30000) => {
    const t0 = Date.now(); let last;
    while (Date.now() - t0 < ms) { last = await ev(expr); if (last === true || last === 'true') return true; await nap(250); }
    throw new Error(`timeout ${label}: ${JSON.stringify(last)}`);
  };
  // 用真实键盘事件走完整 Input 管线，避免直接改 Set 被清空/采样错过。
  const press = async (key, hold = 500) => {
    const code = 'Digit' + key, vk = 48 + Number(key);
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await nap(80);
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await nap(hold);
  };
  const shot = async name => {
    const r = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64'));
  };

  step = 'boot';
  await waitFor('typeof document.querySelector("#btn-solo")?.onclick === "function"', '主菜单', 60000);
  // 单人练习不走服务器鉴权；serve-dist 对 /auth/session 返回 404 不会清 token。
  const token = process.env.TOKEN || 'three-role-probe-token';
  await cdp('Runtime.evaluate', { expression: seedExpr({ name: '三角色探针', token }) });
  await ev('document.querySelector("#btn-entry-solo")?.click() || "clicked"');
  await waitFor('!document.querySelector("#lobby")?.classList.contains("hidden")', '大厅', 20000);

  step = 'choose';
  if (MODE === 'boss' || MODE === 'hex') {
    await ev('document.querySelector("#btn-lobby-mode")?.click() || "clicked"');
    await waitFor(`!!document.querySelector('#lobby-pick-body [data-mode="boss"]')`, '模式抽屉', 12000);
    const card = MODE === 'hex'
      ? `#lobby-pick-body [data-mode="boss"][data-variant="hex"]`
      : `#lobby-pick-body [data-mode="boss"]:not([data-variant])`;
    await waitFor(`!!document.querySelector('${card}')`, '模式卡片', 12000);
    await ev(`document.querySelector('${card}')?.click() || "clicked"`);
    await ev('document.querySelector("#btn-lobby-pick-close")?.click() || "clicked"');
  }
  await ev('document.querySelector("#btn-lobby-boat")?.click() || "clicked"');
  await waitFor('!!document.querySelector("[data-pick-tab=\\"char\\"]")', '选角页签', 12000);
  await ev('document.querySelector("[data-pick-tab=\\"char\\"]")?.click() || "clicked"');
  await waitFor(`!!document.querySelector('[data-char-id="${CHAR}"]')`, '角色卡片', 12000);
  await nap(800);
  await shot(`preview_${CHAR}.png`);
  ok(true, `大厅有角色卡 ${CHAR}`);
  await ev(`document.querySelector('[data-char-id="${CHAR}"]')?.click() || "clicked"`);
  await ev('document.querySelector("#btn-lobby-pick-close")?.click() || "clicked"');

  step = 'start';
  await ev('document.querySelector("#btn-start-race")?.click() || "clicked"');
  await waitFor('!!window.__game', '游戏实例', 40000);
  await waitFor(`window.__game?.characterRigs?.get(window.__game.myId)?.loaded`, '角色 GLB 加载', 40000);
  const rigInfo = await ev(`(()=>{const g=window.__game,r=g.characterRigs.get(g.myId);return {id:r?.def?.id,clips:r?.actions?.size,mode:g.mode}})()`);
  ok(rigInfo.id === CHAR, `角色模型 id = ${CHAR}`, rigInfo);
  ok(rigInfo.clips >= 10, `动作段数充足 (${rigInfo.clips})`, rigInfo);
  if (MODE === 'boss' || MODE === 'hex') ok(rigInfo.mode === 'boss', 'BOSS 模式已选中', rigInfo);
  else {
    // 竞速场景没有艇毁爆闪，最适合肉眼看法杖握持。
    if (CHAR === 'yaoshi01') {
      await ev('window.__game.characterRigs.get(window.__game.myId).attachStaff?.(); 1');
      await nap(1200);
    }
    await shot(`three_${CHAR}_race.png`);
  }

  step = 'boss';
  if (MODE === 'boss' || MODE === 'hex') {
    await waitFor('!!window.__game.bossMode', 'BOSS 控制器', 30000);
    if (MODE === 'hex') ok(await ev('window.__game.bossMode.variant') === 'hex', '海克斯变体已启用');
    await ev('window.__game.bossMode.introT=99; 1');
    // 快速机器上 countdown 可能一闪而过，别只等固定状态。
    await waitFor('["countdown","fight"].includes(window.__game.bossMode.phase)', '倒计时/开打', 40000);
    if (await ev('window.__game.bossMode.phase') === 'countdown') {
      await ev('window.__game.bossMode.countdown=0.02; 1');
    }
    await waitFor('window.__game.bossMode.phase === "fight"', '开打', 20000);
    await ev('(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);m.invuln=0;m.vehicleHp=3;return 1})()');
    await waitFor('window.__game.bossMode.players.get(window.__game.bossMode.myId)?.onFoot === true', '艇毁下车', 45000);
    // 武器是异步 GLB 加载，固定 sleep 在负载高时会抢跑，必须按状态等。
    await waitFor(`(()=>{const g=window.__game,r=g.characterRigs.get(g.myId);return !!(r?.bow||r?.sword||r?.staff)})()`, '武器挂载', 20000);
    await nap(300);
    const weapon = await ev(`(()=>{const g=window.__game,b=g.bossMode,r=g.characterRigs.get(b.myId);return {id:r?.def?.id,staff:!!r?.staff,bow:!!r?.bow,sword:!!r?.sword,clips:r?.actions?.size,skills:b.heroSkills.map(s=>s.id)}})()`);
    ok(weapon.staff || weapon.bow || weapon.sword, '下车武器已挂', weapon);
    ok(weapon.skills.length === 6, '六键技能表', weapon.skills);
    if (CHAR === 'girl01') {
      // 刚艇毁下车会播一次 hit 一次性动作，剑还没回正；等它结束再量
      await nap(1600);
      const grip = await ev(`(()=>{const r=window.__game.characterRigs.get(window.__game.bossMode.myId);
        r.root.updateWorldMatrix(true,true);
        const h=r.root.getObjectByName('R_Hand').getWorldPosition(new (r.root.position.constructor)());
        const g=r.getSwordGrip(new (r.root.position.constructor)());
        const d=r.getSwordDirection(new (r.root.position.constructor)());
        return {dist:h.distanceTo(g),dir:[d.x,d.y,d.z]}})()`);
      ok(grip.dist < 0.05, `剑柄精准落在右手 (误差 ${grip.dist?.toFixed?.(4)}m)`, grip);
      // 2026-12-05 按参考图7 改为斜向下垂剑：世界 y 必须显著为负，
      // x 的正负随角色 facing 变，只看绝对值确保是「斜」而不是竖直。
      ok(grip.dir[1] < -0.6 && Math.abs(grip.dir[0]) > 0.2,
        `静止时剑身斜向身体反方向向下 (${JSON.stringify(grip.dir)})`, grip);
    }
    if (CHAR === 'yaoshi01') {
      await shot(`three_${CHAR}_staff.png`);
      await nap(6000);
      await shot(`three_${CHAR}_staff_clean.png`);
      const grip = await ev(`(()=>{const g=window.__game,r=g.characterRigs.get(g.myId);r.root.updateWorldMatrix(true,true);const h=r.root.getObjectByName('R_Hand').getWorldPosition(new (r.root.position.constructor)());const c=r.getStaffGrip(new (r.root.position.constructor)());return {dist:h.distanceTo(c),hand:[h.x,h.y,h.z],center:[c.x,c.y,c.z]}})()`);
      ok(grip.dist < 0.02, `手心握杖身中点 (误差 ${grip.dist?.toFixed?.(4)}m)`, grip);
      const staffAura = await ev(`(()=>{const a=window.__game.bossMode.arrowFx?.staffAuras?.[0];return {
        on:!!a, spirals:a?.spirals?.length||0, trail:!!a?.trail, particles:a?.particles?.meta?.length||0}})()`);
      ok(staffAura.on && staffAura.spirals === 2 && staffAura.trail && staffAura.particles === 30,
        `药师绿色螺旋光束 + 跟随杖影已挂 (${staffAura.spirals} 束螺旋)`, staffAura);
    }

    if (CHAR === 'yaoshi01') {
      ok(weapon.staff, '玲珑挂法杖');
      ok(weapon.skills[0] === 'selfHeal' && weapon.skills[5] === 'judgmentBeam', '治疗+光束技能表', weapon.skills);
      await ev('(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);m.hp=40;m.invuln=99;for(const s of b.heroSkills)s.cdLeft=0;m.castLockT=0;m.cast=null;return 1})()');
      await press('1', 600);
      const healed = await ev('window.__game.bossMode.players.get(window.__game.bossMode.myId).hp');
      ok(healed > 40, `自疗生效 (40→${healed})`);
      await shot(`three_${CHAR}_heal_fx.png`);
      if (process.env.HEALNET === '1') {
        // 群疗的房主权威链路：bossHeal(src=heroHeal) 必须给名单里每一位加血，
        // 并给每人挂一套绿色 Effekseer（法阵 + 光环 + 水环）。
        const netHeal = await ev(`(()=>{const b=window.__game.bossMode;
          // 单人局里塞一个假的远端真人条目，只为同步验证房主权威加血逻辑；
          // 整段 eval 同步执行，主循环不会看到这个临时对象。
          b.players.set('fake_peer',{id:'fake_peer',ai:false,alive:true,hp:40,maxHp:100,
            boat:{pos:{x:2,y:0,z:2}},footPos:{x:2,y:0.28,z:2},footY:0.28});
          const ids=[...b.players.keys()];for(const p of b.players.values())p.hp=40;
          const before=b.healFxSeq;
          b.handleNet({t:'bossHeal',src:'heroHeal',id:b.myId,hp:40,heal:50,ids});
          const out={ids,hp:[...b.players.values()].map(p=>p.hp),fx:b.healFxSeq-before};
          b.players.delete('fake_peer');
          return out;})()`);
        ok(netHeal.hp.every((h) => h >= 90), `群疗全队生效 (${JSON.stringify(netHeal.hp)})`, netHeal);
        ok(netHeal.fx >= netHeal.ids.length, `每位队友一套 Effekseer 法阵 (${netHeal.fx})`, netHeal);
        // fxOnly 演出包不许再改血（否则远端会 double heal）
        const fxOnly = await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);
          m.hp=100;const before=b.healFxSeq;
          b.handleNet({t:'bossBeacon',src:'healer',fxOnly:1,by:'remote',heal:50,revive:0,ids:[b.myId]});
          return {hp:m.hp,fx:b.healFxSeq-before};})()`);
        ok(fxOnly.hp === 100 && fxOnly.fx === 1, '远端 fxOnly 只补演出不重复回血', fxOnly);
      }
      if (process.env.HEALCLOSE === '1') {
        // 近景验收：重新放一次自疗并把镜头钉在角色身前，核对脚底法阵 + 身上绿环
        await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);
          m.hp=40;for(const s of b.heroSkills)s.cdLeft=0;m.castLockT=0;m.cast=null;return 1})()`);
        await press('1', 220);
        await ev(`(()=>{const g=window.__game,b=g.bossMode,m=b.players.get(b.myId);
          const p=m.footPos;
          g.cameraRig.follow=()=>{};g.cameraRig.followLookAt=()=>{};g.cameraRig.snapTo=()=>{};
          b.updateCamera=()=>false;
          g.camera.position.set(p.x+2.0,p.y+2.2,p.z+3.2);
          g.camera.lookAt(p.x,p.y+0.85,p.z);g.camera.updateMatrixWorld();return 1})()`);
        await nap(260);
        await shot(`heal_aura_${CHAR}.png`);
      }
      const hpBefore = await ev('window.__game.bossMode.boss.hp');
      // 上一条治疗刚播完可能还压着 castLock；清掉再按 6，否则大招会被吞（偶发 FAIL）。
      await ev('(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);for(const s of b.heroSkills)s.cdLeft=0;m.castLockT=0;m.cast=null;return 1})()');
      await press('6', 1800);
      const beam = await ev(`(()=>{const b=window.__game.bossMode;return {hp:b.boss.hp,fx:b.lastHeroFx?.id,staff:!!b.lastHeroFx?.staffAtCast}})()`);
      ok(beam.hp < hpBefore, `光束大招掉血 (${hpBefore}→${beam.hp})`, beam);
      ok(beam.fx === 'judgmentBeam' && beam.staff, '光束起点为杖尖', beam);
    } else if (CHAR === 'boy01') {
      ok(weapon.bow, '男角色挂白羽金弓');
      ok(weapon.skills[0] === 'swiftShot', '弓箭技能表', weapon.skills);
      let hpBefore = await ev('window.__game.bossMode.boss.hp');
      let hpAfter = hpBefore;
      for (let attempt = 0; attempt < 4 && hpAfter >= hpBefore; attempt++) {
        await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId),o=b.boss.pos;m.footPos.x=o.x-10;m.footPos.z=o.z;m.footHeading=Math.atan2(o.x-m.footPos.x,o.z-m.footPos.z);b.charRigs.get(b.myId).follow(m.footPos.x,m.footY,m.footPos.z,m.footHeading);return 1})()`);
        hpBefore = await ev('window.__game.bossMode.boss.hp');
        await press('1', 1800);
        hpAfter = await ev('window.__game.bossMode.boss.hp');
      }
      ok(hpAfter < hpBefore, `弓箭技能掉血 (${hpBefore}→${hpAfter})`);
      const bowOrigin = await ev(`(()=>{const g=window.__game,f=g.bossMode.lastHeroFx,r=g.characterRigs.get(g.myId),T=r.root.position.constructor;
        const h=r.bow?.parent?.getWorldPosition(new T()) || null;
        return {bow:f?.bowAtCast,hand:h?{x:h.x,y:h.y,z:h.z}:f?.handAtCast,origin:f?.origin,
          anchorLocal:r.bowString?{x:r.bowString.position.x,y:r.bowString.position.y,z:r.bowString.position.z}:null}})()`);
      const bowHandDist = bowOrigin.bow && bowOrigin.hand
        ? Math.hypot(bowOrigin.bow.x - bowOrigin.hand.x, bowOrigin.bow.y - bowOrigin.hand.y, bowOrigin.bow.z - bowOrigin.hand.z) : Infinity;
      console.log('  BOWORIGIN', JSON.stringify(bowOrigin), 'dist', bowHandDist.toFixed(3));
      ok(bowHandDist < 1.2, `箭矢起点贴弓 (手↔弓弦 ${bowHandDist.toFixed(3)}m)`, bowOrigin);
      const bowAura = await ev(`(()=>{const a=window.__game.bossMode.arrowFx?.auras?.[0];return {
        on:!!a, flames:a?.billboards?.length||0,
        span:a?.worldBase&&a?.worldTip?Math.hypot(a.worldBase.x-a.worldTip.x,a.worldBase.y-a.worldTip.y,a.worldBase.z-a.worldTip.z):0,
        scaleX:a?.billboards?.[0]?.mesh?.scale?.x||0}})()`);
      ok(bowAura.on && bowAura.flames === 2 && bowAura.span > 1.2 && bowAura.scaleX > 0.3,
        `弓身白色火焰已挂 (${bowAura.flames} 层焰片 / 跨距 ${bowAura.span?.toFixed?.(2)}m)`, bowAura);
      if (process.env.FXSHOT === '1') {
        await ev('(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);for(const s of b.heroSkills)s.cdLeft=0;m.castLockT=0;m.cast=null;m.footY=0.28;m.footVy=0;return 1})()');
        if (process.env.FXSIDE === '1') {
          // 侧向定机位：离 BOSS 24m，镜头盯弹道中点。BOSS 正面的火焰攻击不再糊住箭身。
          await ev(`(()=>{const g=window.__game,b=g.bossMode,m=b.players.get(b.myId),o=b.boss.pos;
            // 只为了看箭：停掉 BOSS 后续施法并临时隐藏巨兽本体，避免翅膀盖住弹道。
            for(const c of b.boss.combos)c.cd=999;
            for(const k of Object.keys(b.boss.cooldowns))b.boss.cooldowns[k]=999;
            if(b.boss.telegraph){b.boss.telegraph.timer=999;b.boss.telegraph.total=999;}
            b.boss.group.visible=false;g.fx.ctx?.stopAll?.();
            m.footPos.x=o.x+14;m.footPos.z=o.z+14;m.footY=0.28;m.footVy=0;
            m.footHeading=Math.atan2(o.x-m.footPos.x,o.z-m.footPos.z);
            b.charRigs.get(b.myId).follow(m.footPos.x,m.footY,m.footPos.z,m.footHeading);
            const p=m.footPos,dir={x:(o.x-p.x)/14,z:(o.z-p.z)/14};
            g.cameraRig.follow=()=>{};g.cameraRig.followLookAt=()=>{};g.cameraRig.snapTo=()=>{};
            b.updateCamera=()=>false;
            g.camera.position.set(p.x-dir.x*6,4.2,p.z-dir.z*6);
            g.camera.lookAt(p.x+dir.x*8,2.2,p.z+dir.z*8);
            g.camera.updateMatrixWorld();return 1})()`);
          await nap(350);
        }
        await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: '3', code: 'Digit3', windowsVirtualKeyCode: 51, nativeVirtualKeyCode: 51 });
        await nap(process.env.FXSIDE === '1' ? 260 : 180);
        await shot(process.env.FXSIDE === '1' ? `arrow_fx_side_${CHAR}.png` : `arrow_fx_${CHAR}.png`);
        await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '3', code: 'Digit3', windowsVirtualKeyCode: 51, nativeVirtualKeyCode: 51 });
      }
      if (process.env.SKILLMAP === '1') {
        const rec = [];
        for (const key of ['1', '2', '3', '4', '5', '6']) {
          await ev('(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId);for(const s of b.heroSkills)s.cdLeft=0;m.footY=0.28;m.footVy=0;m.castLockT=0;m.cast=null;return 1})()');
          await press(key, 1200);
          rec.push(await ev(`(()=>{const f=window.__game.bossMode.lastHeroFx;return f?{id:f.id,clip:f.clip,jump:!!f.jump}:null})()`));
        }
        console.log('  SKILLMAP', JSON.stringify(rec));
        const clips = rec.map((r) => r?.clip);
        ok(new Set(clips).size >= 5, `六招动作足够区分 (${new Set(clips).size})`, clips);
        ok(rec.filter((r) => r?.jump).length === 1 && rec[4]?.jump, '仅第5招跳跃', rec.map((r) => r?.jump));
      }
    } else if (CHAR === 'shushi01') {
      ok(weapon.staff, '术士挂紫焰法杖');
      ok(weapon.skills[0] === 'shadowBolt', '术士技能表', weapon.skills);
      const aura = await ev(`(()=>{const a=window.__game.bossMode.arrowFx?.staffAuras?.[0];return {
        on:!!a, flames:a?.billboards?.length||0, core:!!a?.coreMesh, halo:!!a?.halo,
        embers:a?.embers?.meta?.length||0, trail:!!a?.trail}})()`);
      ok(aura.on && aura.flames === 2 && aura.core && aura.halo && aura.trail && aura.embers === 36,
        `术士紫色外焰 + 跟随杖影已挂 (${aura.flames} 层焰片 / ${aura.embers} 火星)`, aura);
      await shot(`three_${CHAR}_staff.png`);
      await nap(800);
      await shot(`three_${CHAR}_staff_clean.png`);
    } else {
      ok(weapon.sword, '女角色挂黑曜石剑');
      ok(weapon.skills[0] === 'moonSlash', '近战技能表', weapon.skills);
      // 近战射程 10m：把角色挪到 BOSS 面前并面向它，避免 probe 随机站位导致扇形放空。
      await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId),o=b.boss.pos;m.footPos.x=o.x-3;m.footPos.z=o.z;m.footHeading=Math.atan2(o.x-m.footPos.x,o.z-m.footPos.z);b.charRigs.get(b.myId).follow(m.footPos.x,m.footY,m.footPos.z,m.footHeading);return 1})()`);
      let hpBefore = await ev('window.__game.bossMode.boss.hp');
      let hpAfter = hpBefore;
      for (let attempt = 0; attempt < 4 && hpAfter >= hpBefore; attempt++) {
        await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId),o=b.boss.pos;m.footPos.x=o.x-3;m.footPos.z=o.z;m.footHeading=Math.atan2(o.x-m.footPos.x,o.z-m.footPos.z);b.charRigs.get(b.myId).follow(m.footPos.x,m.footY,m.footPos.z,m.footHeading);return 1})()`);
        hpBefore = await ev('window.__game.bossMode.boss.hp');
        await press('1', 1600);
        hpAfter = await ev('window.__game.bossMode.boss.hp');
      }
      ok(hpAfter < hpBefore, `近战技能掉血 (${hpBefore}→${hpAfter})`);
      if (process.env.GIRLFX === '1') {
        await ev(`(()=>{const b=window.__game.bossMode,m=b.players.get(b.myId),o=b.boss.pos;
          for(const s of b.heroSkills)s.cdLeft=0;m.castLockT=0;m.cast=null;m.invuln=99;
          b.lastHeroBeat=null;
          m.footPos.x=o.x-3;m.footPos.z=o.z;m.footHeading=Math.atan2(o.x-m.footPos.x,o.z-m.footPos.z);
          b.charRigs.get(b.myId).follow(m.footPos.x,m.footY,m.footPos.z,m.footHeading);return 1})()`);
        if (process.env.FXSIDE === '1') {
          // 侧向定机位：停 BOSS 后续施法并临时隐藏巨兽本体，专看蓝紫包剑与剑气。
          await ev(`(()=>{const g=window.__game,b=g.bossMode,m=b.players.get(b.myId),o=b.boss.pos;
            for(const c of b.boss.combos)c.cd=999;
            for(const k of Object.keys(b.boss.cooldowns))b.boss.cooldowns[k]=999;
            if(b.boss.telegraph){b.boss.telegraph.timer=999;b.boss.telegraph.total=999;}
            b.boss.group.visible=false;
            m.footPos.x=o.x-14;m.footPos.z=o.z;m.footHeading=Math.atan2(o.x-m.footPos.x,o.z-m.footPos.z);
            b.charRigs.get(b.myId).follow(m.footPos.x,m.footY,m.footPos.z,m.footHeading);
            g.cameraRig.follow=()=>{};g.cameraRig.followLookAt=()=>{};g.cameraRig.snapTo=()=>{};
            b.updateCamera=()=>false;
            g.camera.position.set(m.footPos.x-5,4.2,m.footPos.z-3);
            g.camera.lookAt(m.footPos.x+2,1.8,m.footPos.z);
            g.camera.updateMatrixWorld();return 1})()`);
          await nap(300);
        }
        await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: '6', code: 'Digit6', windowsVirtualKeyCode: 54, nativeVirtualKeyCode: 54 });
        const seen = [], metrics = { stop: 0, recoil: 0, shake: 0, qi: 0 };
        for (let i = 0; i < 48; i++) {
          await nap(50);
          const s = await ev(`(()=>{const b=window.__game.bossMode,a=b.arrowFx;return {
            clip:b.lastHeroBeat?.clip||null, stop:b.hitStop||0, recoil:b.bossRecoil?.dist||0,
            shake:b.shake||0, qi:a?.swordQiKeys?.size||0}})()`);
          if (s.clip && !seen.includes(s.clip)) seen.push(s.clip);
          for (const k of ['stop', 'recoil', 'shake', 'qi']) metrics[k] = Math.max(metrics[k], s[k] || 0);
          if (i === 18) await shot(`girl_combo_fx_${CHAR}.png`);
        }
        await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: '6', code: 'Digit6', windowsVirtualKeyCode: 54, nativeVirtualKeyCode: 54 });
        console.log('  COMBOCLIPS', JSON.stringify(seen), 'METRICS', JSON.stringify(metrics));
        ok(seen.length === 4, `四象四段骨骼动作不同 (${seen.length})`, seen);
        const aura = await ev(`(()=>{const a=window.__game.bossMode.arrowFx;const au=a?.swordAuras?.[0];return {
          on:!!au, flames:au?.billboards?.length||0, halo:!!au?.halo,
          embers:au?.embers?.meta?.length||0, trail:!!au?.trail}})()`);
        ok(aura.on && aura.flames === 2 && aura.halo && aura.trail && aura.embers === 34,
          `刀身橙金火焰外圈已挂 (${aura.flames} 层焰片 / ${aura.embers} 火星 / 剑影保留)`, aura);
        ok(metrics.qi > 0, `跟随剑气已挂 (${metrics.qi})`, metrics);
        ok(metrics.stop >= 0.03 && metrics.recoil >= 0.1 && metrics.shake >= 0.3,
          `命中顿帧/后退/震屏生效`, metrics);
      }
    }
    await shot(`three_${CHAR}_boss.png`);
    // CLOSEUP=1：保留主循环（它每帧复位 viewport，绕开会得到纯黑画布），
    // 只把跟随相机的几个入口置空，然后把镜头钉在角色身前/侧面。
    // 放在所有断言之后，避免影响技能与伤害检查。
    if (process.env.CLOSEUP === '1') {
      // 保留主循环（它每帧复位 viewport，绕开会得到纯黑画布），
      // 只把跟随相机的几个入口置空，再把镜头钉在角色身前/侧面。
      if (process.env.GIRLFX !== '1') await ev('(()=>{const g=window.__game;g.fx.ctx?.stopAll?.();return 1})()');
      if (process.env.CLEANBOSS === '1') {
        // 近景验收专用：停掉 BOSS 后续施法并隐藏本体，避免火龙横扫/火焰糊住角色。
        await ev(`(()=>{const b=window.__game.bossMode;
          for(const c of b.boss.combos)c.cd=999;
          for(const k of Object.keys(b.boss.cooldowns))b.boss.cooldowns[k]=999;
          if(b.boss.telegraph){b.boss.telegraph.timer=999;b.boss.telegraph.total=999;}
          b.boss.group.visible=false;return 1})()`);
      }
      await ev(`(()=>{const g=window.__game,r=g.characterRigs.get(g.myId),T=g.camera.position.constructor;
        const b=g.bossMode,m=b.players.get(b.myId),o=b.boss.pos;
        // 挪到离 BOSS 26m 的空地，否则巨兽本体/粒子会直接糊住近景镜头。
        m.footPos.x=o.x+26;m.footPos.z=o.z+26;m.footPos.y=m.footY;m.footHeading=0;m.invuln=99;
        r.follow(m.footPos.x,m.footY,m.footPos.z,0);
        const p=r.root.getWorldPosition(new T());
        g.cameraRig.follow=()=>{};g.cameraRig.followLookAt=()=>{};g.cameraRig.snapTo=()=>{};
        g.bossMode.updateCamera=()=>false;
        window.__closeupAt=p;
        g.camera.position.copy(p).add(new T(0.9,1.5,3.0));
        g.camera.lookAt(p.x,p.y+0.9,p.z);g.camera.updateMatrixWorld();return 1})()`);
      await nap(500);
      if (process.env.CLEANBOSS === '1') {
        for (let i = 0; i < 10; i++) { await ev('window.__game.fx.ctx?.stopAll?.(); 1'); await nap(90); }
      }
      if (process.env.NOFLAME === '1') {
        // 诊断用：关掉剑身焰片/光晕，和正常截图对比确认外焰到底有没有画出来。
        await ev(`(()=>{const a=window.__game.bossMode.arrowFx;for(const au of a.swordAuras||[]){for(const b of au.billboards||[])b.mesh.visible=false;if(au.halo)au.halo.visible=false}return 1})()`);
      }
      await shot(`closeup_${CHAR}_front.png`);
      await ev(`(()=>{const g=window.__game,p=window.__closeupAt,T=g.camera.position.constructor;
        g.camera.position.copy(p).add(new T(-3.0,1.6,0.8));
        g.camera.lookAt(p.x,p.y+0.9,p.z);g.camera.updateMatrixWorld();return 1})()`);
      await nap(500);
      if (process.env.CLEANBOSS === '1') {
        for (let i = 0; i < 10; i++) { await ev('window.__game.fx.ctx?.stopAll?.(); 1'); await nap(90); }
      }
      await shot(`closeup_${CHAR}_side.png`);
      console.log('  CLOSEUP saved 2');
    }
  }
  ok(errors.length === 0, '无未捕获异常', errors);
  console.log(`RESULT ${CHAR}/${MODE}: ${failures ? 'FAIL ' + failures : 'ALL PASS'}`);
} catch (e) {
  console.error('PROBE ERROR @' + step, e.message);
  console.error('page errors:', errors.slice(0, 3));
  failures++;
} finally {
  ws?.close(); child?.kill(); server.kill();
}
process.exit(failures ? 1 : 0);
