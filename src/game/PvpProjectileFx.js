// 大乱斗 NPC 炮弹投射物（three.js 原生，纯视觉层）。
//
// 口径：
// - 塔 / 炮车 / 远程兵开火时 fire() 生成一枚弹道，飞向目标（getTarget 可追踪当前位置），
//   到达时触发 onArrive —— 伤害结算与命中特效都在这里做，
//   做到「弹到 → 炸开 → 掉血」三者同源（和 BossMode 弓箭同一口径）。
//   2026-12-11：伤害从"开火帧即时结算"改为"命中帧结算"，符合因果直觉。
// - 不碰伤害权威：房主在 onArrive 结算，客机只按快照里的 shot 生成同样的弹道视觉。
//   两端 shot 的 from/to/color 完全一致，弹道飞行与爆炸自然同步。
// - 素材只用 three.js 基础几何 + canvas 光晕，不占 Effekseer 资源。
import * as THREE from 'three';

const _dir = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class PvpProjectileFx {
  constructor(scene, fx = null) {
    this.scene = scene;
    this.fx = fx;
    this.items = [];
    this._tex = null;
    // 共享几何体：所有炮弹复用，实例只克隆材质（要独立淡出/染色）。
    this._ballGeo = new THREE.SphereGeometry(1, 10, 8);
    this._ringGeo = new THREE.RingGeometry(0.7, 1, 20);
    // 激光用单位长度圆柱，实例只按长度缩放；几何体共享，避免每次开火 new geometry。
    this._beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    // 弓箭手弹道（竞技场 M2 银凛）：箭杆 + 箭头 + 元素外壳共用几何体，只克隆材质。
    this._arrowShaftGeo = new THREE.CylinderGeometry(0.03, 0.03, 1.0, 6, 1, true);
    this._arrowTipGeo = new THREE.ConeGeometry(0.1, 0.3, 6);
    this._arrowShellGeo = new THREE.CylinderGeometry(0.085, 0.085, 1.15, 8, 1, true);
    // 术士 / 药师普攻弹体（2026-12-13）：环形光轮 + 虚空碎晶 / 圣光羽芒共用几何。
    this._boltRingGeo = new THREE.TorusGeometry(1, 0.055, 6, 24);
    this._shardGeo = new THREE.OctahedronGeometry(1, 0);
    this.MAX = 80;
  }

  tex() {
    if (!this._tex) this._tex = makeGlowTexture();
    return this._tex;
  }

  /**
   * 小兵/炮车的 three.js 激光：白热内芯 + 阵营色外辉。
   * 2026-12-11：不再"瞬时命中"，改成有短暂飞行（沿光束推进一个亮点），
   * 命中那一刻才触发 onArrive 结算伤害——与塔的流星统一口径。
   * 飞行中 getTarget() 可返回目标当前位置，实现追踪。
   */
  #fireBeam({ from, to, color, size, onArrive = null, getTarget = null, speed = 34 }) {
    const a = new THREE.Vector3(from.x, from.y, from.z);
    const b = new THREE.Vector3(to.x, to.y, to.z);
    const dist = a.distanceTo(b);
    if (dist < 0.05) return null;
    const travel = Math.max(0.08, Math.min(0.4, dist / Math.max(8, speed)));

    const outer = new THREE.Mesh(this._beamGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.32, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    const inner = new THREE.Mesh(this._beamGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    // 飞行亮点：沿光束推进，到目标时炸开。
    const head = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.tex(), color: 0xffffff, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    head.scale.setScalar(size * 2.6);
    this.scene.add(outer, inner, head);
    const item = {
      beam: true, meshes: [outer, inner], head,
      baseOpacity: [0.32, 0.5], beamBase: [0.32, 0.5],
      from: { x: from.x, y: from.y, z: from.z },
      to: { x: to.x, y: to.y, z: to.z },
      getTarget, onArrive, travel, life: 0.16, t: 0, size,
      phase: 'travel', hit: false, meteor: false,
    };
    this.items.push(item);
    return item;
  }

  /**
   * 弓箭手弹道（竞技场 M2 银凛）：细箭杆 + 元素箭头 + 半透明元素外壳 + 头部光晕。
   * 走和魔法弹同一条直线插值 + onStep 命中判定链，只是换了外观与朝向，
   * 因此「看到箭 → 箭到 → 掉血」三者同源，普攻与技能箭共用。
   */
  #fireArrow({ from, to, color, size = 0.55, speed = 40, onArrive = null, onStep = null, getTarget = null }) {
    const a = new THREE.Vector3(from.x, from.y, from.z);
    const b = new THREE.Vector3(to.x, to.y, to.z);
    const dist = a.distanceTo(b);
    if (dist < 0.05) return null;
    const life = Math.max(0.06, Math.min(1.0, dist / Math.max(12, speed)));
    const group = new THREE.Group();
    group.position.set(from.x, from.y, from.z);

    const shaft = new THREE.Mesh(this._arrowShaftGeo, new THREE.MeshBasicMaterial({
      color: 0xfff6dc, transparent: true, opacity: 0.95, depthWrite: false,
    }));
    shaft.position.y = -0.08;
    group.add(shaft);

    const tip = new THREE.Mesh(this._arrowTipGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 1, depthWrite: false,
    }));
    tip.position.y = 0.56;
    group.add(tip);

    // 元素外壳：远看是一条发光箭迹，避免俯视角下细箭看不见
    const shell = new THREE.Mesh(this._arrowShellGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.42, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }));
    group.add(shell);

    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.tex(), color, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.position.y = 0.6;
    glow.scale.setScalar(size * 2.6);
    group.add(glow);

    // 箭身默认 +Y，朝向飞行方向（直线弹道只算一次）
    _dir.set(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    group.quaternion.setFromUnitVectors(_up, _dir);
    this.scene.add(group);

    // 箭矢拖尾（2026-12-13 用户口径）：沿弹道反推 5 个历史点，由近到远变淡变小。
    // 与流星尾焰同一套写法，世界坐标逐个摆放，不挂在 group 下（group 有朝向旋转）。
    const trail = [];
    {
      const N = 5;
      for (let i = 0; i < N; i++) {
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.tex(), color,
          transparent: true, opacity: 0, depthWrite: false,
          blending: THREE.AdditiveBlending,
        }));
        spr.scale.setScalar(size * (1.55 - i * 0.22));
        spr.visible = false;
        this.scene.add(spr);
        trail.push(spr);
      }
    }

    const item = {
      arrow: true, group, shaft, tip, shell, glow, trail,
      from: { x: from.x, y: from.y, z: from.z },
      to: { x: to.x, y: to.y, z: to.z },
      arc: 0, life, t: 0, size, color, onArrive, onStep, getTarget, hit: false, meteor: false,
    };
    this.items.push(item);
    return item;
  }

  /**
   * 术士 / 药师普攻弹体（2026-12-13 用户口径：不能像网页小游戏，要精致、两人可区分）：
   * - voidBolt（紫瞳）：白热核心 + 暗紫虚空壳 + 双层旋转光轮 + 3 枚环轨碎晶 + 紫黑渐变拖尾；
   * - holyBolt（玲珑）：白金核心 + 圣光壳 + 倾斜光轮 + 4 枚环绕羽芒 + 暖金渐变拖尾。
   * 与箭矢一样整个 group 朝飞行方向，光轮因此始终垂直于弹道，像「能量弹穿环」。
   */
  #fireBolt({ from, to, color, size = 0.52, speed = 42, kind = 'holyBolt', onArrive = null, onStep = null, getTarget = null }) {
    const a = new THREE.Vector3(from.x, from.y, from.z);
    const b = new THREE.Vector3(to.x, to.y, to.z);
    const dist = a.distanceTo(b);
    if (dist < 0.05) return null;
    const life = Math.max(0.06, Math.min(1.0, dist / Math.max(12, speed)));
    const holy = kind === 'holyBolt';
    const group = new THREE.Group();
    group.position.set(from.x, from.y, from.z);

    _dir.set(b.x - a.x, b.y - a.y, b.z - a.z).normalize();
    group.quaternion.setFromUnitVectors(_up, _dir);

    // 弹头：纯白核心 + 高饱和元素壳；药师更亮，术士更「吞噬光」
    const core = new THREE.Mesh(this._ballGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: holy ? 1 : 0.9, depthWrite: false,
    }));
    core.scale.setScalar(size * (holy ? 0.4 : 0.34));
    group.add(core);

    const shell = new THREE.Mesh(this._ballGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: holy ? 0.7 : 0.78, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    shell.scale.setScalar(size * (holy ? 1.0 : 1.12));
    group.add(shell);

    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.tex(), color, transparent: true, opacity: holy ? 0.95 : 0.8,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(size * (holy ? 4.0 : 4.4));
    group.add(glow);

    // 双层光轮（垂直于弹道）：药师一正一斜、术士两环反向，飞行中持续自转
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: holy ? 0xfff0b8 : 0xc78bff, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const ring1 = new THREE.Mesh(this._boltRingGeo, ringMat1);
    ring1.rotation.x = Math.PI / 2;
    ring1.scale.setScalar(size * (holy ? 1.5 : 1.35));
    group.add(ring1);
    const ring2 = new THREE.Mesh(this._boltRingGeo, new THREE.MeshBasicMaterial({
      color: holy ? 0xffc65c : color, transparent: true, opacity: 0.55,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    ring2.rotation.set(Math.PI / 2, 0, holy ? 0.5 : 0.9);
    ring2.scale.setScalar(size * (holy ? 1.15 : 1.7));
    group.add(ring2);

    // 环绕装饰：药师是 4 枚羽芒（Sprite），术士是 3 枚虚空碎晶（八面体小晶体）
    const orbiters = [];
    if (holy) {
      for (let i = 0; i < 4; i++) {
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.tex(), color: i % 2 ? 0xffffff : 0xffd98a,
          transparent: true, opacity: 0.9, depthWrite: false,
          blending: THREE.AdditiveBlending,
        }));
        spr.scale.setScalar(size * 0.62);
        group.add(spr);
        orbiters.push({ node: spr, a: (i / 4) * Math.PI * 2, r: size * 1.05, speed: 3.2, y: 0 });
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const shard = new THREE.Mesh(this._shardGeo, new THREE.MeshBasicMaterial({
          color: i === 0 ? 0xe4c6ff : 0x7a2bd6, transparent: true, opacity: 0.95,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        shard.scale.setScalar(size * 0.16);
        group.add(shard);
        orbiters.push({ node: shard, a: (i / 3) * Math.PI * 2, r: size * 0.95, speed: -4.4, y: (i - 1) * size * 0.28 });
      }
    }

    this.scene.add(group);

    // 拖尾：8 段世界坐标历史点，颜色三段渐变（白热 → 主色 → 暗色），比箭矢更长更浓。
    const trail = [];
    const N = 8;
    const stops = holy
      ? [0xfffdf2, 0xffe3a3, 0xffb648, 0xff8a2e]
      : [0xf2e2ff, 0xc78bff, 0x8a2be2, 0x3b0a5c];
    for (let i = 0; i < N; i++) {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.tex(), color: stops[Math.min(stops.length - 1, Math.floor((i / N) * stops.length))],
        transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      spr.scale.setScalar(size * (2.05 - i * 0.17));
      spr.visible = false;
      this.scene.add(spr);
      trail.push(spr);
    }

    const item = {
      bolt: true, group, core, shell, glow, ring1, ring2, orbiters, trail,
      from: { x: from.x, y: from.y, z: from.z },
      to: { x: to.x, y: to.y, z: to.z },
      arc: 0, life, t: 0, size, color, spin: Math.random() * Math.PI * 2,
      onArrive, onStep, getTarget, hit: false, meteor: false, holy,
    };
    this.items.push(item);
    return item;
  }

  /**
   * E1 雪球（Mark/Dash）：白蓝雪球体 + 冰蓝外壳 + 柔光晕 + 6 段雪雾拖尾。
   * 纯视觉；命中判定仍走 ArenaPvpMode#spawnArenaBolt 的 onStep。
   */
  #fireSnowball({ from, to, color = 0x9fe8ff, size = 0.62, speed = 26, onStep = null, getTarget = null }) {
    const a = new THREE.Vector3(from.x, from.y, from.z);
    const b = new THREE.Vector3(to.x, to.y, to.z);
    const dist = a.distanceTo(b);
    if (dist < 0.05) return null;
    const life = Math.max(0.08, Math.min(1.2, dist / Math.max(10, speed)));
    const group = new THREE.Group();
    group.position.set(from.x, from.y, from.z);
    const core = new THREE.Mesh(this._ballGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.98, depthWrite: false,
    }));
    core.scale.setScalar(size * 0.52);
    group.add(core);
    const shell = new THREE.Mesh(this._ballGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.68, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    shell.scale.setScalar(size * 0.98);
    group.add(shell);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.tex(), color, transparent: true, opacity: 0.92,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(size * 4.2);
    group.add(glow);
    this.scene.add(group);
    const trail = [];
    for (let i = 0; i < 6; i++) {
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.tex(), color: i % 2 ? 0xffffff : color,
        transparent: true, opacity: 0, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      spr.scale.setScalar(size * (1.45 - i * 0.15));
      spr.visible = false;
      this.scene.add(spr);
      trail.push(spr);
    }
    const item = {
      snowball: true, group, core, shell, glow, trail,
      from: { x: from.x, y: from.y, z: from.z },
      to: { x: to.x, y: to.y, z: to.z },
      arc: 0, life, t: 0, size, color, onStep, getTarget, hit: false, meteor: false,
    };
    this.items.push(item);
    return item;
  }

  /**
   * @param from {x,y,z} 炮口世界坐标
   * @param to   {x,y,z} 命中点世界坐标
   * @param color 炮弹颜色
   * @param size  炮弹半径
   * @param arc   抛物线高度（0 = 直线光束）
   * @param speed 飞行速度 m/s
   * @param kind  'meteor' = 橙红流星（塔）；'beam' = three.js 激光束（小兵/炮车）；
   *              默认 = 蓝白魔法弹。两端按同一 kind 重放，视觉一致。
   * @param onArrive 到达时回调（伤害 + 命中特效）
   * @param onStep 每帧回调弹体当前位置（英雄技能做飞行中命中判定用；纯表现层不传）
   * @param getTarget 可选：返回目标当前 {x,y,z} 的函数，飞行中追踪目标；返回 null 表示目标没了
   */
  fire({ from, to, color = 0xffd166, size = 0.42, arc = 2.2, speed = 30, kind = '', onArrive = null, onStep = null, getTarget = null }) {
    if (!from || !to) return null;
    // 上限保护：连续大乱斗时炮弹绝不无限堆积。
    if (this.items.length >= this.MAX) {
      const old = this.items.shift();
      this._disposeItem(old);
    }
    if (kind === 'beam') return this.#fireBeam({ from, to, color, size, onArrive, getTarget, speed });
    if (kind === 'arrow') {
      return this.#fireArrow({ from, to, color, size, speed, onArrive, onStep, getTarget });
    }
    if (kind === 'voidBolt' || kind === 'holyBolt') {
      return this.#fireBolt({ from, to, color, size, speed, kind, onArrive, onStep, getTarget });
    }
    if (kind === 'snowball') {
      return this.#fireSnowball({ from, to, color, size, speed, onStep, getTarget });
    }
    const meteor = kind === 'meteor';
    const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1;
    const life = Math.max(0.08, Math.min(1.1, dist / Math.max(6, speed)));
    const group = new THREE.Group();
    group.position.set(from.x, from.y, from.z);

    // 弹头：亮白核心 + 染色发光外壳 + 柔光晕（两种弹共用，只是流星更亮更橙）。
    const core = new THREE.Mesh(this._ballGeo, new THREE.MeshBasicMaterial({
      color: meteor ? 0xfff3c4 : 0xffffff, transparent: true, opacity: 1, depthWrite: false,
    }));
    core.scale.setScalar(size * (meteor ? 0.42 : 0.5));
    group.add(core);

    const shell = new THREE.Mesh(this._ballGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: meteor ? 0.78 : 0.55, depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    shell.scale.setScalar(size * (meteor ? 0.9 : 1));
    group.add(shell);

    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.tex(), color, transparent: true, opacity: meteor ? 1 : 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(size * (meteor ? 4.4 : 3.6));
    group.add(glow);

    this.scene.add(group);

    // 流星专属：一串沿弹道反推历史点的渐隐尾焰（世界坐标，逐个摆放，不挂在 group 下）。
    // 尾焰只做视觉，不参与伤害；命中时随弹头一起销毁。
    const trail = [];
    if (meteor) {
      const N = 9;
      for (let i = 0; i < N; i++) {
        const spr = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.tex(),
          color: i < 3 ? 0xffd56b : (i < 6 ? 0xff8a3a : color),
          transparent: true, opacity: 0, depthWrite: false,
          blending: THREE.AdditiveBlending,
        }));
        spr.scale.setScalar(size * (2.8 - i * 0.24));
        spr.visible = false;
        this.scene.add(spr);
        trail.push(spr);
      }
    }

    const item = {
      group, core, shell, glow, trail,
      from: { x: from.x, y: from.y, z: from.z },
      to: { x: to.x, y: to.y, z: to.z },
      arc, life, t: 0,
      size, color, onArrive, onStep, getTarget, hit: false, meteor,
    };
    this.items.push(item);
    return item;
  }

  _disposeItem(it) {
    if (!it) return;
    if (it.beam) {
      for (const m of (it.meshes || [])) {
        this.scene.remove(m);
        m.material?.dispose?.();
      }
      if (it.head) {
        this.scene.remove(it.head);
        it.head.material?.dispose?.();
      }
      return;
    }
    this.scene.remove(it.group);
    it.group.traverse((o) => {
      if (o.material) o.material.dispose();
    });
    for (const s of (it.trail || [])) {
      this.scene.remove(s);
      s.material.dispose();
    }
  }

  /** 命中环：贴目标点炸开一圈（three.js 原生，不占 Effekseer）。 */
  _burst(pos, color, size) {
    const mesh = new THREE.Mesh(this._ringGeo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.9, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    mesh.position.set(pos.x, pos.y, pos.z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.setScalar(size);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    if (!this.bursts) this.bursts = [];
    this.bursts.push({ mesh, t: 0, life: 0.36, size });
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.beam) {
        // 追踪目标当前位置（目标移动时激光跟着拐）。
        if (it.getTarget) {
          const tgt = it.getTarget();
          if (tgt) { it.to.x = tgt.x; it.to.z = tgt.z; }
        }
        if (it.phase === 'travel') {
          it.t += dt;
          const k = Math.min(1, it.t / it.travel);
          // 光束本体从发射点向亮点末端延伸
          const ex = it.from.x + (it.to.x - it.from.x) * k;
          const ey = it.from.y + (it.to.y - it.from.y) * k;
          const ez = it.from.z + (it.to.z - it.from.z) * k;
          _dir.set(ex - it.from.x, ey - it.from.y, ez - it.from.z);
          const blen = Math.max(0.05, _dir.length());
          _dir.normalize();
          _quat.setFromUnitVectors(_up, _dir);
          _tmp.set((it.from.x + ex) / 2, (it.from.y + ey) / 2, (it.from.z + ez) / 2);
          for (const m of it.meshes) {
            m.position.copy(_tmp);
            m.quaternion.copy(_quat);
          }
          const w = it.size ? it.size : 0.4;
          it.meshes[0].scale.set(w * 0.16, blen, w * 0.16);
          it.meshes[1].scale.set(w * 0.055, blen, w * 0.055);
          it.head.position.set(ex, ey, ez);
          if (k >= 1) {
            it.hit = true;
            if (it.onArrive) {
              try { it.onArrive(); } catch (e) { console.warn('[pvpFx] onArrive:', e); }
            }
            it.phase = 'fade';
            it.t = 0;
          }
          continue;
        }
        // fade：命中后光束整体淡出
        it.t += dt;
        const q = Math.min(1, it.t / it.life);
        const flicker = 1 + Math.sin(it.t * 70) * 0.06;
        for (let j = 0; j < it.meshes.length; j++) {
          it.meshes[j].material.opacity = it.beamBase[j] * (1 - q) * flicker;
        }
        if (it.head) it.head.material.opacity = 0.95 * (1 - q);
        if (q >= 1) {
          this._disposeItem(it);
          this.items.splice(i, 1);
        }
        continue;
      }
      it.t += dt;
      // 流星/魔法弹飞行中追踪目标当前位置（塔弹"打到哪算哪"）。
      if (it.getTarget) {
        const tgt = it.getTarget();
        if (tgt) { it.to.x = tgt.x; it.to.y = tgt.y ?? it.to.y; it.to.z = tgt.z; }
      }
      const k = Math.min(1, it.t / it.life);
      const x = it.from.x + (it.to.x - it.from.x) * k;
      const z = it.from.z + (it.to.z - it.from.z) * k;
      const y = it.from.y + (it.to.y - it.from.y) * k + Math.sin(k * Math.PI) * it.arc;
      it.group.position.set(x, y, z);
      // 每帧把弹体位置交给上层（英雄技能飞行中命中判定）；视觉层默认不传，零开销
      if (it.onStep) {
        try { it.onStep(it.group.position, it); } catch (e) { console.warn('[pvpFx] onStep:', e); }
      }
      if (it.meteor) {
        // 流星：白热核心 + 橙红火壳 + 长尾焰。尾点按 k 反推历史位置，
        // 颜色由亮黄→橙→暗红、尺寸递减，命中时整串一起收束到落点。
        const pulse = 1 + Math.sin(it.t * 24) * 0.16;
        it.core.scale.setScalar(it.size * 0.42 * pulse);
        it.shell.scale.setScalar(it.size * 0.9 * pulse);
        it.glow.scale.setScalar(it.size * 4.4 * pulse);
        const step = 0.03; // 每个尾点相隔的归一化时间
        for (let j = 0; j < it.trail.length; j++) {
          const spr = it.trail[j];
          const kk = k - (j + 1) * step;
          if (kk <= 0 || k >= 1) { spr.visible = false; continue; }
          spr.visible = true;
          spr.position.set(
            it.from.x + (it.to.x - it.from.x) * kk,
            it.from.y + (it.to.y - it.from.y) * kk + Math.sin(kk * Math.PI) * it.arc,
            it.from.z + (it.to.z - it.from.z) * kk,
          );
          spr.material.opacity = (1 - (j + 1) / (it.trail.length + 1)) * 0.78;
        }
      } else if (it.snowball) {
        // 雪球：核心/外壳呼吸 + 贴地柔光 + 沿弹道反推的雪雾拖尾
        const pulse = 1 + Math.sin(it.t * 22) * 0.1;
        it.core.scale.setScalar(it.size * 0.52 * pulse);
        it.shell.scale.setScalar(it.size * 0.98 * pulse);
        it.glow.scale.setScalar(it.size * 4.2 * pulse);
        const step = 0.05;
        for (let j = 0; j < it.trail.length; j++) {
          const spr = it.trail[j];
          const kk = k - (j + 1) * step;
          if (kk <= 0 || k >= 1) { spr.visible = false; continue; }
          spr.visible = true;
          spr.position.set(
            it.from.x + (it.to.x - it.from.x) * kk,
            it.from.y + (it.to.y - it.from.y) * kk,
            it.from.z + (it.to.z - it.from.z) * kk,
          );
          spr.material.opacity = (1 - (j + 1) / (it.trail.length + 1)) * 0.62;
        }
      } else if (it.bolt) {
        // 术士 / 药师普攻：核心呼吸 + 双层光轮反向自转 + 环绕物旋转 + 8 段渐变拖尾
        it.spin += dt;
        const pulse = 1 + Math.sin(it.t * 20) * 0.1;
        it.core.scale.setScalar(it.size * (it.holy ? 0.4 : 0.34) * pulse);
        it.shell.scale.setScalar(it.size * (it.holy ? 1.0 : 1.12) * (1 + Math.sin(it.t * 14) * 0.08));
        it.glow.scale.setScalar(it.size * (it.holy ? 4.0 : 4.4) * pulse);
        it.ring1.rotation.z += dt * (it.holy ? 2.6 : -3.4);
        it.ring2.rotation.z -= dt * (it.holy ? 1.8 : 2.4);
        for (const o of it.orbiters) {
          const a = o.a + it.spin * o.speed;
          o.node.position.set(Math.cos(a) * o.r, o.y + Math.sin(a * 2) * it.size * 0.1, Math.sin(a) * o.r);
          if (o.node.material) o.node.material.opacity = 0.65 + 0.3 * Math.sin(a * 2);
        }
        const step = 0.045;
        for (let j = 0; j < it.trail.length; j++) {
          const spr = it.trail[j];
          const kk = k - (j + 1) * step;
          if (kk <= 0 || k >= 1) { spr.visible = false; continue; }
          spr.visible = true;
          spr.position.set(
            it.from.x + (it.to.x - it.from.x) * kk,
            it.from.y + (it.to.y - it.from.y) * kk,
            it.from.z + (it.to.z - it.from.z) * kk,
          );
          spr.material.opacity = (1 - (j + 1) / (it.trail.length + 1)) * (it.holy ? 0.72 : 0.66);
          spr.scale.setScalar(it.size * (2.05 - j * 0.17) * (1 - kk * 0.35));
        }
      } else if (it.arrow) {
        // 箭矢：只有头部光晕呼吸，箭体本身固定朝向，不做缩放（避免看起来在眨眼）
        const pulse = 1 + Math.sin(it.t * 30) * 0.12;
        it.glow.scale.setScalar(it.size * 2.6 * pulse);
        it.shell.material.opacity = 0.3 + 0.14 * pulse;
        // 拖尾：沿弹道反推历史点，越远越淡越小；起点之前/命中帧直接隐藏
        const step = 0.055;
        for (let j = 0; j < it.trail.length; j++) {
          const spr = it.trail[j];
          const kk = k - (j + 1) * step;
          if (kk <= 0 || k >= 1) { spr.visible = false; continue; }
          spr.visible = true;
          spr.position.set(
            it.from.x + (it.to.x - it.from.x) * kk,
            it.from.y + (it.to.y - it.from.y) * kk,
            it.from.z + (it.to.z - it.from.z) * kk,
          );
          spr.material.opacity = (1 - (j + 1) / (it.trail.length + 1)) * 0.6;
        }
      } else {
        // 魔法弹脉动：核心/外壳随飞行轻微缩放，光晕呼吸。
        const pulse = 1 + Math.sin(it.t * 16) * 0.12;
        it.core.scale.setScalar(it.size * 0.5 * pulse);
        it.shell.scale.setScalar(it.size * pulse);
        it.glow.scale.setScalar(it.size * 3.6 * pulse);
      }
      if (k >= 1 && !it.hit) {
        it.hit = true;
        // 2026-12-10：受击圆圈/冲击环/白光全部删除，只保留飞行中的攻击特效。
        // 伤害结算仍走 onArrive（权威不变），只是命中点不再画圈。
        if (it.onArrive) {
          try { it.onArrive(); } catch (e) { console.warn('[pvpFx] onArrive:', e); }
        }
        this._disposeItem(it);
        this.items.splice(i, 1);
      }
    }
    // 命中白光快速收缩淡出。
    if (this.flashes) {
      for (let i = this.flashes.length - 1; i >= 0; i--) {
        const f = this.flashes[i];
        f.t += dt;
        const q = Math.min(1, f.t / f.life);
        f.spr.scale.setScalar(f.size * (1 + q * 1.4));
        f.spr.material.opacity = 1 - q;
        if (q >= 1) {
          this.scene.remove(f.spr);
          f.spr.material.dispose();
          this.flashes.splice(i, 1);
        }
      }
    }
    // 命中环扩散淡出。
    if (this.bursts) {
      for (let i = this.bursts.length - 1; i >= 0; i--) {
        const b = this.bursts[i];
        b.t += dt;
        const q = Math.min(1, b.t / b.life);
        b.mesh.scale.setScalar(b.size * (1 + q * 2.2));
        b.mesh.material.opacity = 0.9 * (1 - q);
        if (q >= 1) {
          this.scene.remove(b.mesh);
          b.mesh.material.dispose();
          this.bursts.splice(i, 1);
        }
      }
    }
  }

  clear() {
    for (const it of this.items) this._disposeItem(it);
    this.items.length = 0;
    if (this.bursts) {
      for (const b of this.bursts) {
        this.scene.remove(b.mesh);
        b.mesh.material.dispose();
      }
      this.bursts.length = 0;
    }
    if (this.flashes) {
      for (const f of this.flashes) {
        this.scene.remove(f.spr);
        f.spr.material.dispose();
      }
      this.flashes.length = 0;
    }
  }

  dispose() {
    this.clear();
    this._ballGeo?.dispose?.();
    this._ringGeo?.dispose?.();
    this._beamGeo?.dispose?.();
    this._boltRingGeo?.dispose?.();
    this._shardGeo?.dispose?.();
    this._tex?.dispose?.();
  }
}
