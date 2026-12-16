// 男角色弓箭飞行体（three.js）：真正「箭矢造型」的投射物，从弓弦飞到 BOSS。
//
// 设计口径：
// - 发射瞬间锁定起点 = 弓弦世界坐标（CharacterRig#getBowString），终点 = BOSS 世界坐标，
//   每帧按 progress 沿直线插值，箭身永远朝向飞行方向 —— 物理弹道准确，不飘、不偏。
// - 命中（progress>=1）时调用 onHit 回调，BossMode 在该回调里结算伤害与命中特效，
//   保证「箭到、特效炸、血掉」三者同源，不会出现血先掉箭后到的视觉 bug。
// - 白/紫/金用 setColor 染色（箭身+拖尾），同一套几何体复用。
// - 变体：single 单箭 / triple 三连 / boomerang 回旋 / spear 投枪。
// - 只负责画面与命中时机，不参与伤害数值计算。
import * as THREE from 'three';

const ARROW_COLORS = {
  white: { shaft: 0xffffff, glow: 0xdff3ff, trail: 0xeaf8ff },
  purple: { shaft: 0x9b5cff, glow: 0xd0a0ff, trail: 0x7b3fd0 },
  gold: { shaft: 0xffd166, glow: 0xfff3c4, trail: 0xffb43a },
  cyan: { shaft: 0x5fe0d8, glow: 0xc8fff8, trail: 0x2fb8b0 },
  orange: { shaft: 0xff8a3a, glow: 0xffd0a0, trail: 0xff6a1a },
  rainbow: { shaft: 0xff7ab8, glow: 0xfff0a0, trail: 0x9ad8ff },
};

// 共享几何体：箭身（沿 +Y 的细长锥）+ 箭头 + 尾羽，全部在模块加载时建一次。
function buildArrowGeometry() {
  const g = new THREE.Group();
  // 箭杆：细长圆柱，默认沿 Y
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.055, 1.0, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false }),
  );
  g.add(shaft);
  // 箭头：圆锥，朝 +Y
  const head = new THREE.Mesh(
    new THREE.ConeGeometry(0.14, 0.34, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1, depthWrite: false }),
  );
  head.position.y = 0.66;
  g.add(head);
  // 尾羽：两片薄片
  const featherMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.85,
    side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  for (const sign of [-1, 1]) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.42), featherMat);
    f.position.set(sign * 0.13, -0.42, 0);
    f.rotation.y = Math.PI / 2;
    g.add(f);
  }
  return g;
}

// 拖尾精灵贴图：snow 六角雪花 / bubble 毒泡 / star 四角星火 / glow 通用柔光。
// 全部用白色画、再由 SpriteMaterial.color 按箭色染色，一套纹理复用三色箭。
function makeTrailTexture(kind = 'glow') {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const R = size / 2;
  if (kind === 'snow') {
    // 六角雪花：三条过中心的主轴 + 每端小分叉
    ctx.translate(R, R);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -R * 0.82); ctx.stroke();
      for (const y of [-R * 0.42, -R * 0.68]) {
        ctx.beginPath(); ctx.moveTo(0, y);
        ctx.lineTo(-R * 0.18, y - R * 0.14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, y);
        ctx.lineTo(R * 0.18, y - R * 0.14); ctx.stroke();
      }
      ctx.restore();
    }
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 0.35);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R * 0.35, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 'bubble') {
    // 毒泡：柔光核心 + 亮边环，叠色后像半透明毒液气泡
    const g = ctx.createRadialGradient(R, R, 0, R, R, R);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
    g.addColorStop(0.82, 'rgba(255,255,255,0.12)');
    g.addColorStop(0.92, 'rgba(255,255,255,0.65)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
  } else if (kind === 'star') {
    // 四角星火：十字光芒 + 柔光核心
    const g = ctx.createRadialGradient(R, R, 0, R, R, R * 0.5);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(R, R, R * 0.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3; ctx.lineCap = 'round';
    for (const [x1, y1, x2, y2] of [
      [R, R * 0.06, R, R * 1.94], [R * 0.06, R, R * 1.94, R],
      [R * 0.25, R * 0.25, R * 1.75, R * 1.75], [R * 0.25, R * 1.75, R * 1.75, R * 0.25],
    ]) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
  } else {
    const grad = ctx.createRadialGradient(R, R, 0, R, R, R);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 常驻底光条纹理：横向柔边 + 上下淡出，贴在武器上永不归零。
// Effekseer 的 P2 系列素材本身是爆闪型，实例一直活着但画面会闪；
// 这层 three.js 底光保证「光效一直存在」，Effekseer 只当上的高光点缀。
function makeAuraStreakTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  const side = g.createLinearGradient(0, 0, 64, 0);
  side.addColorStop(0, 'rgba(255,255,255,0)');
  side.addColorStop(0.5, 'rgba(255,255,255,0.9)');
  side.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = side;
  g.fillRect(0, 0, 64, 256);
  g.globalCompositeOperation = 'destination-in';
  const ends = g.createLinearGradient(0, 0, 0, 256);
  ends.addColorStop(0, 'rgba(255,255,255,0)');
  ends.addColorStop(0.16, 'rgba(255,255,255,1)');
  ends.addColorStop(0.84, 'rgba(255,255,255,1)');
  ends.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = ends;
  g.fillRect(0, 0, 64, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ArrowFx {
  constructor(scene, fx = null) {
    this.scene = scene;
    this.fx = fx;              // Effects：把 Effekseer 火焰实例挂到飞行箭上
    this.arrowSeq = 0;
    this.arrows = [];
    this.beams = [];
    this.pools = [];
    this.trails = [];     // 箭矢拖尾精灵
    this.bursts = [];     // 命中环形冲击
    this.auras = [];      // 弓身常驻火焰（Effekseer fxFireBand）+ 弓外围白色光圈
    this.swordAuras = []; // 剑身常驻橙金火焰外圈（镜头焰片 + 热芯 + 光晕 + 火星）
    this.staffAuras = []; // 法杖常驻光效：药师绿色螺旋 / 术士紫色外焰 + 对应颜色杖影
    this.weaponTrails = []; // 攻击时沿剑尖/杖尖撒出的短命轨迹粒子
    this.swordQiKeys = new Set();
    this.tex = {};        // snow / bubble / star / glow 纹理缓存
  }

  #tex(kind) {
    if (!this.tex[kind]) {
      this.tex[kind] = kind === 'auraStreak' ? makeAuraStreakTexture() : makeTrailTexture(kind);
    }
    return this.tex[kind];
  }

  /**
   * 武器网格的**本地**包围盒：世界盒只用来取 8 个角点，再乘逆矩阵换回武器本地空间。
   * 直接 setFromObject 拿到的是世界尺寸，写进 localToWorld 会二次缩放（法杖就会飘出杖外）。
   * 顶点数过滤与 CharacterRig.bladeAnchors 同口径：排除 Sparks 之类只有几个顶点的特效面片。
   */
  #localBoundsOf(obj, minVerts = 12, mainMeshOnly = false) {
    obj.updateWorldMatrix(true, true);
    const invM = new THREE.Matrix4().copy(obj.matrixWorld).invert();
    const localBox = new THREE.Box3();
    const meshBox = new THREE.Box3();
    const corner = new THREE.Vector3();
    const expand = (box) => {
      for (let i = 0; i < 8; i++) {
        corner.set(
          i & 1 ? box.max.x : box.min.x,
          i & 2 ? box.max.y : box.min.y,
          i & 4 ? box.max.z : box.min.z,
        ).applyMatrix4(invM);
        localBox.expandByPoint(corner);
      }
    };
    // mainMeshOnly：只量顶点数最多的那块主网格。金弓模型上挂着 3.8m 的白色羽翼装饰，
    // 按整组包围盒取端点的话，白焰会被拉成包住角色的一大团。
    let mainBox = null;
    let mainCount = -1;
    obj.traverse((o) => {
      if (!o.isMesh || o.visible === false || !o.geometry) return;
      const posAttr = o.geometry.getAttribute('position');
      if (!posAttr || posAttr.count < minVerts) return;
      meshBox.setFromObject(o);
      if (meshBox.isEmpty()) return;
      if (mainMeshOnly) {
        if (posAttr.count > mainCount) {
          mainCount = posAttr.count;
          mainBox = meshBox.clone();
        }
      } else {
        expand(meshBox);
      }
    });
    if (mainMeshOnly && mainBox) expand(mainBox);
    if (localBox.isEmpty()) expand(new THREE.Box3().setFromObject(obj));
    return localBox;
  }

  /**
   * 从本地包围盒取「柄端 / 尖端 / 中点」：主轴 = 跨度最大的轴，法杖模型是 Y 轴竖立，
   * 换同类素材也能自适应。radius 用第二长的边推，并被武器长度封顶，避免大杖头把半径撑爆。
   */
  #axisEnds(localBox) {
    const size = localBox.getSize(new THREE.Vector3());
    const center = localBox.getCenter(new THREE.Vector3());
    const axes = ['x', 'y', 'z'];
    let axis = axes[0];
    for (const k of axes) if (size[k] > size[axis]) axis = k;
    const len = Math.max(0.2, size[axis]);
    const baseLocal = center.clone();
    baseLocal[axis] = localBox.min[axis];
    const tipLocal = center.clone();
    tipLocal[axis] = localBox.max[axis];
    const dirVec = tipLocal.clone().sub(baseLocal).normalize();
    const dims = [size.x, size.y, size.z].sort((a, b) => a - b);
    const width = Math.max(0.02, dims[1]);
    const radius = Math.max(0.015, Math.min(width * 0.62, len * 0.14, 0.30));
    return { baseLocal, tipLocal, centerLocal: center, dirVec, len, width, radius };
  }

  /** 本地端点 → 世界端点（柄/尖共用一套实测值，火光、光晕、拖影都吃它）。 */
  #worldEndsOf(obj, baseLocal, tipLocal, baseOut, tipOut) {
    obj.updateWorldMatrix(true, false);
    baseOut.copy(baseLocal);
    obj.localToWorld(baseOut);
    tipOut.copy(tipLocal);
    obj.localToWorld(tipOut);
  }

  /**
   * 把 Sprite 的长轴对齐到「武器端点在屏幕上的投影」，并按投影长度收缩：
   * 武器几乎指向镜头时投影几乎为 0，不收缩的话大光斑会糊满屏。
   * 光晕 / 光圈共用，尺寸单位沿用武器世界长度。
   */
  #bindAxisSprite(sprite, aura, { width, height, mid = 0.54, minK = 0.22, breathe = 0.035, breatheSpeed = 5.3 }) {
    const projA = new THREE.Vector3();
    const projB = new THREE.Vector3();
    const axisV = new THREE.Vector3();
    const midV = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    sprite.onBeforeRender = (renderer, scene, camera) => {
      if (!camera) return;
      projA.copy(aura.worldBase).project(camera);
      projB.copy(aura.worldTip).project(camera);
      const aspect = camera.aspect || 1;
      const dx = (projB.x - projA.x) * aspect;
      const dy = projB.y - projA.y;
      if (dx * dx + dy * dy > 1e-8) sprite.material.rotation = Math.atan2(-dx, dy);
      axisV.copy(aura.worldTip).sub(aura.worldBase);
      const span = axisV.length() || 1;
      axisV.multiplyScalar(1 / span);
      midV.copy(aura.worldBase).lerp(aura.worldTip, mid);
      toCam.copy(camera.position).sub(midV).normalize();
      const k = Math.max(minK, Math.sqrt(Math.max(0, 1 - axisV.dot(toCam) ** 2)));
      const pulse = 1 + breathe * Math.sin((aura.time || 0) * breatheSpeed);
      sprite.scale.set(span * width * pulse * k, span * height * k, 1);
    };
  }

  /** 武器光效的轻粒子层：复用 glow 纹理，不额外建纹理，也不参与伤害判定。 */
  #makeAuraParticles({ name, count, centerLocal, span, spread, colors, size, opacity, seed = 1, streakColor = 0xffffff, streakOpacity = 0.14, rotation = 0, axis = 'y', dirLocal = null }) {
    let s = seed >>> 0;
    const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const meta = [];
    for (let i = 0; i < count; i++) {
      // 沿武器长轴铺开；剑/杖不一定是 Y 轴，否则粒子会全挤在柄端
      const along = (rand() - 0.5) * span * 0.78;
      const dx = (rand() * 2 - 1) * spread;
      const dz = (rand() * 2 - 1) * spread;
      let x = centerLocal.x;
      let y = centerLocal.y;
      let z = centerLocal.z;
      if (dirLocal) {
        x += dirLocal.x * along + dx;
        y += dirLocal.y * along + dz;
        z += dirLocal.z * along + dx * 0.5;
      } else if (axis === 'x') { x += along; y += dz; z += dx; }
      else if (axis === 'z') { z += along; x += dx; y += dz; }
      else { y += along; x += dx; z += dz * 0.55; }
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      const c = new THREE.Color(colors[i % colors.length]);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      meta.push({
        x, y, z,
        phase: rand() * Math.PI * 2,
        speed: 0.6 + rand() * 0.9,
        amp: span * (0.008 + rand() * 0.010),
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const material = new THREE.PointsMaterial({
      map: this.#tex('glow'),
      size,
      vertexColors: true,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: 0.02,
    });
    const points = new THREE.Points(geo, material);
    points.name = name;
    points.frustumCulled = false;

    // 常驻底光条：不随 Effekseer 生命周期归零，保证「光效一直存在」。
    const streakMaterial = new THREE.SpriteMaterial({
      map: this.#tex('auraStreak'),
      color: streakColor,
      transparent: true,
      opacity: streakOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    });
    streakMaterial.rotation = rotation;
    const streak = new THREE.Sprite(streakMaterial);
    streak.name = `${name}_steadyStreak`;
    streak.position.set(centerLocal.x, centerLocal.y, centerLocal.z);
    streak.scale.set(span * 0.26, span * 0.92, 1);
    streak.frustumCulled = false;
    // 剑身特效不用这条辉光带：Sprite 永远面向镜头，看起来会像竖直光柱、和剑对不上
    streak.visible = streakOpacity > 0;
    return { points, geo, material, meta, streak, streakMaterial };
  }

  /** Effekseer 实例的局部 Z 偏角：跟随手骨朝向，再叠预览里确认的倾角。 */
  #rotWith(anchor, addZ) {
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    return () => {
      anchor.getWorldQuaternion(q);
      e.setFromQuaternion(q, 'XYZ');
      return { x: e.x, y: e.y, z: e.z + addZ };
    };
  }

  #animateAuraParticles(aura, dt) {
    const p = aura?.particles;
    if (!p) return;
    aura.time = (aura.time || 0) + dt;
    const arr = p.geo.attributes.position.array;
    for (let i = 0; i < p.meta.length; i++) {
      const m = p.meta[i];
      const a = aura.time * m.speed + m.phase;
      arr[i * 3] = m.x + Math.cos(a) * m.amp;
      arr[i * 3 + 1] = m.y + Math.sin(a) * m.amp;
      arr[i * 3 + 2] = m.z + Math.sin(a * 0.7 + m.phase) * m.amp * 0.35;
    }
    p.geo.attributes.position.needsUpdate = true;
  }

  #disposeAuraParticles(aura) {
    const p = aura?.particles;
    if (!p) return;
    p.points.removeFromParent();
    p.geo.dispose();
    p.material.dispose();
    p.streak?.removeFromParent();
    p.streakMaterial?.dispose();
    aura.particles = null;
  }

  #updateWeaponTrails(dt) {
    for (let i = this.weaponTrails.length - 1; i >= 0; i--) {
      const w = this.weaponTrails[i];
      w.t += dt;
      w.acc += dt;
      while (w.acc >= w.every) {
        w.acc -= w.every;
        const tip = w.tmp;
        if (w.tipKind === 'staff') w.rig.getStaffTip?.(tip);
        else w.rig.getSwordTip?.(tip);
        if (!Number.isFinite(tip.x) || !Number.isFinite(tip.y) || !Number.isFinite(tip.z)) continue;
        this.#spawnTrail(tip, w.color, 'glow', w.size, 0.38, {
          x: (Math.random() - 0.5) * 0.28,
          y: 0.3 + Math.random() * 0.3,
          z: (Math.random() - 0.5) * 0.28,
        });
      }
      if (w.t >= w.life) this.weaponTrails.splice(i, 1);
    }
  }

  /** 生成一枚拖尾精灵：位置严格取箭当帧世界坐标，只做视觉装饰不参与弹道。 */
  #spawnTrail(pos, color, kind, scale, life, drift = {}, alpha = 0.9) {
    const mat = new THREE.SpriteMaterial({
      map: this.#tex(kind), color, transparent: true, opacity: alpha,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(pos.x, pos.y, pos.z);
    sp.scale.setScalar(scale);
    sp.frustumCulled = false;
    this.scene.add(sp);
    this.trails.push({
      sp, t: 0, life, base: scale, alpha,
      vx: drift.x || 0, vy: drift.y || 0, vz: drift.z || 0,
      spin: drift.spin || 0,
    });
    if (this.trails.length > 220) { // 上限保护：连发时不无限堆积
      const old = this.trails.shift();
      this.scene.remove(old.sp);
      old.sp.material.dispose();
    }
  }

  /** 命中处的环形冲击波（贴 BOSS，正对镜头方向由 three.js Sprite 自动处理）。 */
  #spawnBurst(pos, color, size = 3.2) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.#tex('glow'), color, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    sp.position.set(pos.x, pos.y, pos.z);
    sp.scale.setScalar(0.2);
    sp.frustumCulled = false;
    this.scene.add(sp);
    this.bursts.push({ sp, t: 0, life: 0.42, size });
  }

  /**
   * 图4：弓身常驻火焰（Effekseer）。旧的 6 颗 Sprite 只是粒子点，近距离看
   * 像挂了几颗星星；这里改成现有 fxFireBand 火带，沿弓臂上/中/下挂三段，
   * 循环叠发后就是一层真正包住弓身的火焰。
   */
  attachBowAura(bow) {
    // 调用方在 Promise 链里拿到的是 attachBow 的布尔返回值，不一定是弓本体；
    // 没有 userData 就直接当作「拿不到武器」退出，避免读 flameAura 抛异常。
    if (!bow || !bow.userData) return null;
    if (bow.userData.flameAura) return bow.userData.flameAura;
    bow.updateWorldMatrix(true, true);
    const box = new THREE.Box3().setFromObject(bow);
    const size = box.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.y, size.z) || 1;
    const c = box.getCenter(new THREE.Vector3());
    const localC = bow.worldToLocal(c.clone());
    const group = new THREE.Group();
    group.name = 'bowFlameAura';
    bow.add(group);
    const keys = [], anchors = [];
    for (let i = 0; i < 5; i++) {
      const t = (i / 4 - 0.5) * span * 0.68;
      const a = new THREE.Object3D();
      a.name = `bowFlameAt_${i}`;
      a.position.set(localC.x, localC.y + t, localC.z);
      group.add(a);
      anchors.push(a);
      const tmp = new THREE.Vector3();
      const key = `bowFireBand_${++this.arrowSeq}_${i}`;
      // 火带素材原生体量是 BOSS 级的：0.14 会直接烧满整屏，必须压到 0.04 左右
      // 才是贴着弓臂的一层火，而不是一根火柱。
      this.fx?.playAttached(key, 'fxFireBand', () => a.getWorldPosition(tmp), {
        life: 0, scale: i === 2 ? 0.03 : 0.022, loopEvery: 0.18, pool: 2,
      });
      keys.push(key);
    }
    // 弓身外围白色火焰（2026-12-13 用户口径：不要套在角色身上的光圈，
    // 要像女剑士剑身那样贴着武器烧的白色火焰；Effekseer 火带/粒子全部不动）。
    // 焰片整体退到弓背后，弓模本身不会被白焰糊掉。
    const ends = this.#axisEnds(this.#localBoundsOf(bow, 50, true));
    const flameMat = this.#makeBladeFlameMaterial({
      hot: 0xffffff, mid: 0xe6f3ff, edge: 0x7c9cc4, core: 0xffffff, opacity: 0.34,
    });
    const aura = {
      bow, group, anchors, keys, flameMat, time: 0,
      baseLocal: ends.baseLocal, tipLocal: ends.tipLocal,
      worldBase: new THREE.Vector3(), worldTip: new THREE.Vector3(),
    };
    this.#worldEndsOf(bow, aura.baseLocal, aura.tipLocal, aura.worldBase, aura.worldTip);
    aura.billboards = this.#makeAxisFlameBillboards(aura, flameMat, [
      { width: 0.42, height: 1.10, phase: 0.5, back: -0.02 },
      { width: 0.28, height: 1.18, phase: 2.6, back: -0.04 },
    ]);
    this.auras.push(aura);
    bow.userData.flameAura = aura;
    return aura;
  }

  #updateAuras(dt) {
    for (let i = this.auras.length - 1; i >= 0; i--) {
      const a = this.auras[i];
      if (a.bow?.parent) {
        if (a.flameMat) {
          a.time = (a.time || 0) + (dt || 0);
          this.#worldEndsOf(a.bow, a.baseLocal, a.tipLocal, a.worldBase, a.worldTip);
          a.flameMat.uniforms.uTime.value = a.time;
        }
        continue;
      }
      for (const k of a.keys) this.fx?.stopAttached(k);
      a.group.removeFromParent();
      a.flameMat?.dispose();
      for (const b of a.billboards || []) {
        b.mesh.removeFromParent();
        b.mesh.onBeforeRender = null;
        b.geo.dispose();
      }
      a.billboards = null;
      delete a.bow.userData.flameAura;
      this.auras.splice(i, 1);
    }
  }

  /**
   * 武器火焰材质（剑 / 弓共用）：镜头焰片用的 fbm 脊线噪声火焰。
   * 颜色、热芯色都走参数，白色火焰只要换一组颜色，形状逻辑不动。
   */
  #makeBladeFlameMaterial({ hot, mid, edge, core, opacity, hollow = 0 }) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHot: { value: new THREE.Color(hot) },
        uMid: { value: new THREE.Color(mid) },
        uEdge: { value: new THREE.Color(edge) },
        uCore: { value: new THREE.Color(core) },
        uOpacity: { value: opacity },
        uHollow: { value: hollow },
      },
      vertexShader: `
        attribute float aPhase;
        varying vec2 vUv;
        varying float vPhase;
        void main(){
          vUv = uv;
          vPhase = aPhase;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uHot;
        uniform vec3 uMid;
        uniform vec3 uEdge;
        uniform vec3 uCore;
        uniform float uOpacity;
        uniform float uHollow;
        varying vec2 vUv;
        varying float vPhase;

        float hash(vec2 p){
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float vnoise(vec2 p){
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash(i);
          float b = hash(i + vec2(1.0, 0.0));
          float c = hash(i + vec2(0.0, 1.0));
          float d = hash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p){
          float v = 0.0;
          float amp = 0.55;
          for (int i = 0; i < 4; i++){
            v += amp * vnoise(p);
            p *= 2.03;
            amp *= 0.5;
          }
          return v;
        }
        void main(){
          float y = vUv.y;
          float x = (vUv.x - 0.5) * 2.0;
          float ax = abs(x);
          // 纵向收口：握柄端收窄，尖端收成尖焰；横向再收一道，
          // 保证焰面几何体边缘永远淡到 0，不会露出直边。
          float taper = mix(0.50, 1.0, smoothstep(0.0, 0.16, y))
                      * mix(1.0, 0.22, smoothstep(0.74, 1.0, y));
          float anx = ax / max(taper, 0.06);
          float envelope = smoothstep(0.0, 0.07, y) * (1.0 - smoothstep(0.94, 1.0, y));
          // 火舌噪声：沿「柄→尖」流动，两套频率叠出撕裂感
          float ph = vPhase * 1.7;
          float n = fbm(vec2(x * 2.3 + ph, y * 4.4 - uTime * 1.85));
          float n2 = fbm(vec2(x * 5.4 - ph * 1.2, y * 8.6 - uTime * 3.1));
          // 脊线噪声：把平滑的雾状光改成一条条可辨认的火舌
          float ridge = 1.0 - abs(n * 2.0 - 1.0);
          float edge = 0.30 + ridge * 0.62 + n2 * 0.18;
          float body = (1.0 - smoothstep(edge - 0.08, edge + 0.14, anx))
                     * (1.0 - smoothstep(0.84, 1.0, anx));
          // 中空区：把正对武器本体的那一段火焰挖掉（大剑贴图不再被加色火焰糊白），
          // 只保留武器轮廓外舔出的外焰。uHollow=0 时对形状没有任何影响（弓用）。
          float holeK = smoothstep(uHollow * 0.85, uHollow * 1.25 + 0.001, anx);
          body *= mix(1.0, holeK, step(0.0005, uHollow));
          // 贴武器的一条热芯（收窄，避免整把武器糊成白棒）
          float core = 1.0 - smoothstep(0.0, 0.09, anx);
          float heat = clamp(1.0 - anx / max(edge, 0.06), 0.0, 1.0);
          float flick = 0.82 + 0.18 * sin(uTime * 12.0 + y * 19.0 + vPhase * 3.1)
                             * sin(uTime * 8.3 + y * 9.0 + vPhase);
          vec3 col = mix(uEdge, uMid, smoothstep(0.0, 0.5, heat));
          col = mix(col, uHot, smoothstep(0.72, 1.0, heat));
          col += uCore * core * 0.5;
          float alpha = body * envelope * flick * uOpacity * (0.55 + core * 0.45);
          // 中空武器只在外圈提亮：中心挖掉后，若外焰还和以前同亮度，
          // 落在亮地面/天空上几乎看不见；这里把 uHollow 之外的火焰再加一档。
          float outer = smoothstep(uHollow * 1.1, uHollow * 1.7 + 0.001, anx) * step(0.0005, uHollow);
          alpha *= 1.0 + outer * 1.3;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col * (1.0 + core * 0.5), alpha);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });
  }

  /**
   * 剑身外圈火焰（2026-12-13 二次重构，用户口径：保留剑影，外圈用 three.js 重做）：
   * - 参考图是「白金色热芯 + 橙红火舌 + 大范围柔光晕」的燃烧巨剑，不再用贴面的焰壳网格；
   * - ① 两层镜头朝向焰片（不同相位/宽度）：任何视角都能看到完整火舌，
   *      片元噪声生成向外舔出的火舌，并沿「柄→尖」流动；剑尖指向镜头时自动收缩防白爆；
   *      正对剑身的中段由 uHollow 挖空，剑模贴图不会被加色火焰糊掉；
   * - ② 外圈光晕：一个大号 Sprite（始终面向镜头，按剑的屏幕投影角度旋转），
   *      负责参考图里那圈最大的橙色柔光；同样后移到剑背后，只露在轮廓外；
   * - ③ 上升火星：34 颗 three.js Points，沿剑身随机迸出后向世界 +Y 飘散；
   * - 剑影（#makeSwordTrail / #updateSwordTrail）完全保留，不改。
   * 全部只做视觉，不参与伤害判定；低配总共只增加 4 个 draw call。
   */
  attachSwordAura(sword, opts = {}) {
    if (!sword || sword.userData.swordAura) return sword?.userData?.swordAura || null;
    // 两套剑焰皮肤：
    //  · ember（默认）：樱桃用的白热芯 + 橙红火舌 + 大柔光晕；
    //  · holyGold（2026-12-15 磐盾新剑专用）：白金芯 + 暖金外焰，焰片更窄、中空更大、
    //    只沿刃口和剑尖舔火，不压住新剑的 PBR 贴图。
    const STYLES = {
      ember: {
        hot: 0xfff0b0, mid: 0xff6408, edge: 0xc40000, core: 0xffc65a,
        opacity: 0.36, hollow: 0.28,
        billboards: [[1.0, 0.4], [0.66, 2.1]],
        tipFlare: 0,
        halo: 0xff4400, haloOpacity: 0.18, haloW: 0.36, haloH: 1.44,
        embers: [0xffd27a, 0xff9a2e, 0xff5a12], emberName: 'swordFlameEmbers',
      },
      holyGold: {
        hot: 0xfffdf0, mid: 0xffc23c, edge: 0xb8720c, core: 0xfff0b8,
        opacity: 0.34, hollow: 0.46,
        // 用户口径「只包刃口 + 剑尖」：焰片比樱桃那套窄一半，光晕也压小，
        // 避免整把剑被一团金色柔光罩住（首轮实拍发现光晕 0.7×3.5m 太抢）。
        billboards: [[0.46, 0.35], [0.32, 1.8]],
        // 剑尖火苗：锚点往外挪、高度收短，保证整团火苗落在地面之上
        tipFlare: 0.5,
        halo: 0xffb020, haloOpacity: 0.10, haloW: 0.16, haloH: 1.02,
        embers: [0xfff6d0, 0xffd76a, 0xffa11f], emberName: 'holyGoldEmbers',
      },
    };
    const style = STYLES[opts.style] || STYLES.ember;
    sword.updateWorldMatrix(true, true);
    // 只用「刀身级」网格测局部包围盒：Sparks 面片只有 4 个顶点，会把盒撑大，
    // 导致半径判断失真。过滤规则与 CharacterRig.bladeAnchors 保持一致。
    const invM = new THREE.Matrix4().copy(sword.matrixWorld).invert();
    const localBox = new THREE.Box3();
    const meshBox = new THREE.Box3();
    const corner = new THREE.Vector3();
    sword.traverse((o) => {
      if (!o.isMesh || o.visible === false || !o.geometry) return;
      const posAttr = o.geometry.getAttribute('position');
      if (!posAttr || posAttr.count < 50) return;
      meshBox.setFromObject(o);
      for (let i = 0; i < 8; i++) {
        corner.set(
          i & 1 ? meshBox.max.x : meshBox.min.x,
          i & 2 ? meshBox.max.y : meshBox.min.y,
          i & 4 ? meshBox.max.z : meshBox.min.z,
        ).applyMatrix4(invM);
        localBox.expandByPoint(corner);
      }
    });
    if (localBox.isEmpty()) localBox.setFromObject(sword);
    const lsize = localBox.getSize(new THREE.Vector3());
    const span = Math.max(lsize.x, lsize.y, lsize.z) || 1;
    // 握点/剑尖优先用 CharacterRig 实测值（按两端顶点密度分柄和尖，方向可靠）；
    // 拿不到再退回「最长边 + 包围盒两端」的猜测。
    const uGrip = sword.userData?.gripLocal;
    const uTip = sword.userData?.tipLocal;
    let baseLocal;
    let tipLocal;
    let centerLocal;
    if (uGrip && uTip) {
      baseLocal = new THREE.Vector3().copy(uGrip);
      tipLocal = new THREE.Vector3().copy(uTip);
      centerLocal = baseLocal.clone().add(tipLocal).multiplyScalar(0.5);
    } else {
      const c = localBox.getCenter(new THREE.Vector3());
      const axis = lsize.x >= lsize.y && lsize.x >= lsize.z ? 'x' : (lsize.y >= lsize.z ? 'y' : 'z');
      baseLocal = c.clone();
      baseLocal[axis] = localBox.min[axis];
      tipLocal = c.clone();
      tipLocal[axis] = localBox.max[axis];
      centerLocal = c;
    }
    const bladeVec = tipLocal.clone().sub(baseLocal);
    const len = Math.max(0.5, bladeVec.length());
    const dirVec = bladeVec.clone().normalize();
    // 尺寸用「刃宽」推导，但必须用剑长封顶：
    // 之前包围盒被 Sparks 面片/预缩放污染时半径会算到 2m 级，形成包住人物的大伞。
    const dims = [lsize.x, lsize.y, lsize.z].sort((a, b) => a - b);
    const bladeWidth = Math.max(0.06, dims[1]);
    const radius = Math.max(0.02, Math.min(bladeWidth * 0.62, len * 0.14, 0.30));

    const yAxis = new THREE.Vector3(0, 1, 0);

    const group = new THREE.Group();
    group.name = 'swordFlameAura';
    sword.add(group);

    // 火焰着色器：焰片改用镜头朝向广告牌（见下），固定交叉面片在纯侧视角
    // 会露出 X 形平面直边，是上一版实机翻车点，这里直接不再生成交叉片。
    // 2026-12-13 用户口径：焰色加亮加深，且焰片整体退到剑身背后，不再压住剑模贴图。
    const flameMat = this.#makeBladeFlameMaterial({
      hot: style.hot, mid: style.mid, edge: style.edge, core: style.core,
      opacity: style.opacity, hollow: style.hollow,
    });

    // ① 镜头朝向焰片：两层不同相位、不同宽度，任何角度都能看到完整火舌；
    //     剑尖几乎指向镜头时按投影长度收缩，避免叠成一屏白爆。
    const billboards = [];
    const mkBillboard = (widthMul, phase, tipFlare = 0) => {
      const geo = new THREE.PlaneGeometry(1, 1);
      const ph = new Float32Array(geo.attributes.position.count).fill(phase);
      geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      const mesh = new THREE.Mesh(geo, flameMat);
      mesh.name = 'swordFlameBillboard';
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      const mid = new THREE.Vector3();
      const normal = new THREE.Vector3();
      const axis = new THREE.Vector3();
      const yA = new THREE.Vector3();
      const xA = new THREE.Vector3();
      const basis = new THREE.Matrix4();
      mesh.onBeforeRender = (renderer, scene, camera) => {
        if (!camera) return;
        const base = aura.worldBase;
        const tip = aura.worldTip;
        const span = base.distanceTo(tip) || 1;
        axis.copy(tip).sub(base).multiplyScalar(1 / span);
        // 剑尖火舌：锚点压到剑尖外侧，只往外舔一小段，不盖住刃身
        if (tipFlare > 0) mid.copy(tip).addScaledVector(axis, span * tipFlare * 0.26);
        else mid.copy(base).lerp(tip, 0.54);
        normal.copy(camera.position).sub(mid).normalize();
        yA.copy(axis).addScaledVector(normal, -axis.dot(normal));
        if (yA.lengthSq() < 1e-6) yA.set(0, 1, 0); else yA.normalize();
        xA.crossVectors(yA, normal).normalize();
        basis.makeBasis(xA, yA, normal);
        mesh.quaternion.setFromRotationMatrix(basis);
        // 焰片正对镜头、略高于剑身平面；剑身那一块由着色器 uHollow 挖空，
        // 所以火舌在剑刃外围，剑模贴图本身保持可见。
        mesh.position.copy(mid).addScaledVector(normal, span * 0.02);
        // 剑尖几乎指向镜头时，焰片在屏幕上会缩成一团；按投影长度缩尺寸，
        // 否则两层广告牌叠在一起会成一整屏白爆（实机侧视已经验证过）。
        const k = Math.max(0.18, Math.sqrt(Math.max(0, 1 - axis.dot(normal) ** 2)));
        if (tipFlare > 0) {
          // 剑尖火舌是一小团脉动的火苗：短、窄、随呼吸抖动
          const pulse = 1 + 0.12 * Math.sin(aura.time * 9.0 + phase);
          mesh.scale.set(span * widthMul * 0.8 * k * pulse, span * tipFlare * 0.6 * k * pulse, 1);
        } else {
          mesh.scale.set(span * widthMul * k, span * 1.1 * k, 1);
        }
        // onBeforeRender 在提交渲染前执行，手动刷新矩阵，否则本帧还是旧变换
        mesh.updateMatrixWorld(true);
      };
      billboards.push({ mesh, geo });
    };
    for (const [w, p] of style.billboards) mkBillboard(w, p);
    if (style.tipFlare > 0) mkBillboard(style.billboards[0][0], 3.3, style.tipFlare);

    // ② 外圈光晕：scene 级 Sprite，始终面向镜头；长轴按剑的屏幕投影旋转。
    // 2026-12-13：光晕也退到剑身背后（onBeforeRender 里沿镜头方向后移），
    // 避免整把剑被这层橙色柔光洗白，剑模贴图能正常看见。
    const haloMat = new THREE.SpriteMaterial({
      map: this.#tex('glow'),
      color: style.halo,
      transparent: true,
      opacity: style.haloOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.name = 'swordFlameHalo';
    halo.frustumCulled = false;
    halo.renderOrder = 2;
    this.scene.add(halo);

    // ④ 上升火星
    const embers = this.#makeSwordEmbers({
      count: 34, radius, len, palette: style.embers, name: style.emberName,
    });

    const trail = this.#makeSwordTrail();
    this.scene.add(trail.mesh);

    const aura = {
      sword, group, keys: [],
      flameMat, billboards,
      halo, haloMat,
      embers, particles: embers, trail,
      baseLocal, tipLocal,
      worldBase: new THREE.Vector3(), worldTip: new THREE.Vector3(),
      lastTip: null, time: 0, trailAcc: 0,
    };
    this.#swordWorldEnds(aura, aura.worldBase, aura.worldTip);
    // 光晕朝向与尺寸：把剑轴投影到屏幕，Sprite 长轴对齐这条投影线；
    // 剑尖指向镜头时按投影长度收缩，避免大光斑糊屏。
    const projA = new THREE.Vector3();
    const projB = new THREE.Vector3();
    const haloAxis = new THREE.Vector3();
    const haloMid = new THREE.Vector3();
    const haloToCam = new THREE.Vector3();
    halo.onBeforeRender = (renderer, scene, camera) => {
      if (!camera) return;
      projA.copy(aura.worldBase).project(camera);
      projB.copy(aura.worldTip).project(camera);
      const aspect = camera.aspect || 1;
      const dx = (projB.x - projA.x) * aspect;
      const dy = projB.y - projA.y;
      if (dx * dx + dy * dy > 1e-8) haloMat.rotation = Math.atan2(-dx, dy);
      haloAxis.copy(aura.worldTip).sub(aura.worldBase);
      const span = haloAxis.length() || 1;
      haloAxis.multiplyScalar(1 / span);
      haloMid.copy(aura.worldBase).lerp(aura.worldTip, 0.54);
      haloToCam.copy(camera.position).sub(haloMid).normalize();
      // 光晕后移 0.22m：剑模不透明，挡掉正对剑身的柔光，只在剑轮廓外发光。
      halo.position.copy(haloMid).addScaledVector(haloToCam, -0.22);
      const k = Math.max(0.22, Math.sqrt(Math.max(0, 1 - haloAxis.dot(haloToCam) ** 2)));
      const breathe = 1 + 0.035 * Math.sin(aura.time * 5.3);
      halo.scale.set(span * style.haloW * breathe * k, span * style.haloH * k, 1);
    };
    this.swordAuras.push(aura);
    sword.userData.swordAura = aura;
    return aura;
  }

  /** 剑影用的动态 ribbon：8 段四边形，逐段淡出（只 1 个 draw call）。 */
  #makeSwordTrail() {
    const MAX = 8;
    const verts = MAX * 2 * 3 * 3; // 每段 2 三角形 × 3 顶点 × 3 分量
    const pos = new Float32Array(verts);
    const alpha = new Float32Array(MAX * 2 * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color(0x8b5cf6) },
        uColorB: { value: new THREE.Color(0xdbeafe) },
      },
      vertexShader: `
        attribute float aAlpha;
        varying float vA;
        void main(){ vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying float vA;
        void main(){ gl_FragColor = vec4(mix(uColorA, uColorB, clamp(vA, 0.0, 1.0)) * vA, vA * 0.55); }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = 'swordAfterimage';
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    return { mesh, geo, mat, samples: [], MAX };
  }

  /** 每帧采样剑柄/剑尖世界坐标，速度越快剑影越亮；停下 0.15s 内自然淡出。 */
  #updateSwordTrail(a, dt) {
    const t = a.trail;
    if (!t) return;
    const base = a.baseLocal.clone();
    const tip = a.tipLocal.clone();
    a.sword.localToWorld(base);
    a.sword.localToWorld(tip);
    if (!a.lastTip) a.lastTip = tip.clone();
    const speed = tip.distanceTo(a.lastTip) / Math.max(dt, 1e-4);
    a.lastTip.copy(tip);
    a.trailAcc += dt;
    if (a.trailAcc >= 1 / 60) {
      a.trailAcc = 0;
      // 只取剑尖附近 45% 的刃段，避免整把剑扫过时叠成一张大扇面（实机的大伞主因）
      const tail = tip.clone().lerp(base, 0.55);
      t.samples.push({ base: tail, tip, speed });
      if (t.samples.length > t.MAX) t.samples.shift();
    }
    const pos = t.geo.attributes.position.array;
    const al = t.geo.attributes.aAlpha.array;
    const n = t.samples.length;
    let o = 0;
    let ai = 0;
    for (let i = 0; i < t.MAX; i++) {
      if (i >= n - 1) {
        // 空段：收成一个点，不产生可见三角形
        for (let k = 0; k < 18; k++) pos[o + k] = 0;
        for (let k = 0; k < 6; k++) al[ai + k] = 0;
        o += 18; ai += 6;
        continue;
      }
      const s0 = t.samples[i];
      const s1 = t.samples[i + 1];
      const fade = (i + 1) / Math.max(1, n - 1);
      const k = Math.min(1, Math.max(0, (s0.speed - 1.2) / 6)) * fade;
      const quad = [
        s0.base, s0.tip, s1.base,
        s1.base, s0.tip, s1.tip,
      ];
      for (const p of quad) {
        pos[o++] = p.x; pos[o++] = p.y; pos[o++] = p.z;
        al[ai++] = k;
      }
    }
    t.geo.attributes.position.needsUpdate = true;
    t.geo.attributes.aAlpha.needsUpdate = true;
  }

  /** 剑柄/剑尖的当前世界坐标：火光、火星、光晕共用同一套实测端点。 */
  #swordWorldEnds(a, baseOut, tipOut) {
    a.sword.updateWorldMatrix(true, false);
    baseOut.copy(a.baseLocal);
    a.sword.localToWorld(baseOut);
    tipOut.copy(a.tipLocal);
    a.sword.localToWorld(tipOut);
  }

  /** 剑身火星：34 颗世界空间 Points，1 个 draw call，顶点色负责淡入淡出。 */
  #makeSwordEmbers({ count, radius, len, palette = [0xffd27a, 0xff9a2e, 0xff5a12], name = 'swordFlameEmbers' }) {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const meta = [];
    const cols = palette.map((c) => new THREE.Color(c));
    for (let i = 0; i < count; i++) {
      meta.push({
        age: 0,
        life: 0, // 首帧全部重新迸出，避免先在原点堆成一团
        t: 0,
        lateral: 0,
        rise: 0,
        drift: 0,
        sway: 0,
        color: cols[i % cols.length],
        start: new THREE.Vector3(),
      });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const material = new THREE.PointsMaterial({
      map: this.#tex('glow'),
      size: Math.max(0.03, len * 0.019),
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
      alphaTest: 0.02,
    });
    const points = new THREE.Points(geo, material);
    points.name = name;
    points.frustumCulled = false;
    points.renderOrder = 4;
    this.scene.add(points);
    return { points, geo, material, meta, radius, len };
  }

  #updateSwordEmbers(a, dt) {
    const e = a.embers;
    if (!e) return;
    const base = a.worldBase;
    const tip = a.worldTip;
    const span = base.distanceTo(tip) || 1;
    const dir = a._emberDir || (a._emberDir = new THREE.Vector3());
    dir.copy(tip).sub(base).multiplyScalar(1 / span);
    const side = a._emberSide || (a._emberSide = new THREE.Vector3());
    side.crossVectors(dir, new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0); else side.normalize();
    const side2 = a._emberSide2 || (a._emberSide2 = new THREE.Vector3());
    side2.crossVectors(dir, side).normalize();
    e.material.size = Math.max(0.022, span * 0.019);
    const pos = e.geo.attributes.position.array;
    const col = e.geo.attributes.color.array;
    for (let i = 0; i < e.meta.length; i++) {
      const m = e.meta[i];
      m.age += dt;
      if (m.age >= m.life) {
        // 在剑身随机位置重新迸出，向世界 +Y 上升并侧向飘散
        m.age = Math.random() * 0.08;
        m.life = 0.55 + Math.random() * 0.85;
        m.t = 0.08 + Math.random() * 0.98;
        m.lateral = (Math.random() * 2 - 1) * e.radius * 1.9;
        m.rise = span * (0.35 + Math.random() * 0.55);
        m.drift = span * (Math.random() * 2 - 1) * 0.10;
        m.sway = Math.random() * Math.PI * 2;
        m.start.copy(base).addScaledVector(dir, span * m.t).addScaledVector(side, m.lateral);
        if (Math.random() < 0.35) m.start.addScaledVector(side2, (Math.random() * 2 - 1) * e.radius * 1.2);
      }
      const k = Math.min(1, m.age / m.life);
      const sway = Math.sin(m.sway + m.age * 7.0) * span * 0.06 * k;
      pos[i * 3] = m.start.x + side.x * (m.drift * m.age + sway);
      pos[i * 3 + 1] = m.start.y + m.rise * m.age * (1.15 - k * 0.4);
      pos[i * 3 + 2] = m.start.z + side.z * (m.drift * m.age + sway);
      // 顶点色做淡入淡出（加色混合下颜色归零即不可见）
      const fade = Math.pow(Math.sin(Math.PI * k), 0.7) * (0.9 + k * 0.5);
      col[i * 3] = m.color.r * fade;
      col[i * 3 + 1] = m.color.g * fade;
      col[i * 3 + 2] = m.color.b * fade;
    }
    e.geo.attributes.position.needsUpdate = true;
    e.geo.attributes.color.needsUpdate = true;
  }

  /**
   * 法杖光效的通用零件（2026-12-13）：
   * 药师 = 绿色螺旋光束，术士 = 紫色不规则外焰，两者都靠这套端点/拖影/回收复用，
   * 保证「特效包裹方式不同」但半径、长度始终自动贴合法杖，不再靠手调方向和尺寸。
   */
  #makeAuraTrail(colorA, colorB, name) {
    const trail = this.#makeSwordTrail();
    trail.mesh.name = name;
    trail.mat.uniforms.uColorA.value.setHex(colorA);
    trail.mat.uniforms.uColorB.value.setHex(colorB);
    this.scene.add(trail.mesh);
    return trail;
  }

  /** 法杖拖影：与剑影同一套 8 段 ribbon，取杖尖附近 50% 段，速度不够时不显形。 */
  #updateStaffTrail(a, dt) {
    const t = a.trail;
    if (!t) return;
    const base = a.worldBase;
    const tip = a.worldTip;
    if (!a.lastTip) a.lastTip = tip.clone();
    const speed = tip.distanceTo(a.lastTip) / Math.max(dt, 1e-4);
    a.lastTip.copy(tip);
    a.trailAcc = (a.trailAcc || 0) + dt;
    if (a.trailAcc >= 1 / 60) {
      a.trailAcc = 0;
      const tail = tip.clone().lerp(base, 0.5);
      t.samples.push({ base: tail, tip: tip.clone(), speed });
      if (t.samples.length > t.MAX) t.samples.shift();
    }
    const pos = t.geo.attributes.position.array;
    const al = t.geo.attributes.aAlpha.array;
    const n = t.samples.length;
    let o = 0;
    let ai = 0;
    for (let i = 0; i < t.MAX; i++) {
      if (i >= n - 1) {
        for (let k = 0; k < 18; k++) pos[o + k] = 0;
        for (let k = 0; k < 6; k++) al[ai + k] = 0;
        o += 18; ai += 6;
        continue;
      }
      const s0 = t.samples[i];
      const s1 = t.samples[i + 1];
      const fade = (i + 1) / Math.max(1, n - 1);
      const k = Math.min(1, Math.max(0, (s0.speed - 0.9) / 5)) * fade;
      const quad = [
        s0.base, s0.tip, s1.base,
        s1.base, s0.tip, s1.tip,
      ];
      for (const p of quad) {
        pos[o++] = p.x; pos[o++] = p.y; pos[o++] = p.z;
        al[ai++] = k;
      }
    }
    t.geo.attributes.position.needsUpdate = true;
    t.geo.attributes.aAlpha.needsUpdate = true;
  }

  /**
   * 药师螺旋光束：开口圆柱 + 片元螺旋条纹，两束反向旋转交叠。
   * 半径/长度全部来自法杖本地包围盒，自动贴轴；条纹在柱面上绕行，
   * 所以从任何角度看都是「绕着杖身转的光带」，不会像贴面片那样侧视变薄片。
   */
  #makeStaffSpiral(radius, len, turns, dir, opacity, colorA, colorB) {
    const geo = new THREE.CylinderGeometry(radius, radius, len, 20, 28, true);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColorA: { value: new THREE.Color(colorA) },
        uColorB: { value: new THREE.Color(colorB) },
        uTurns: { value: turns },
        uDir: { value: dir },
        uOpacity: { value: opacity },
      },
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main(){
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        uniform float uTurns;
        uniform float uDir;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vN;
        varying vec3 vView;
        void main(){
          float ang = vUv.x * 6.2831853;
          // 两束错开 120° 的螺旋条纹，绕杖轴一边转一边往上走
          float phase = ang * 2.0 + vUv.y * uTurns * 6.2831853 * uDir - uTime * 4.2;
          float s1 = sin(phase);
          float s2 = sin(phase + 2.0944);
          float band = pow(max(s1, 0.0), 20.0) + 0.50 * pow(max(s2, 0.0), 30.0);
          // 两端淡出，避免柱面切口露出直边
          float env = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.90, 1.0, vUv.y));
          // 柱面侧缘提亮，让光束有体积感
          float rim = pow(1.0 - abs(dot(vN, vView)), 1.8);
          float a = (band * 0.9 + rim * 0.08) * env * uOpacity;
          if (a < 0.004) discard;
          vec3 col = mix(uColorA, uColorB, clamp(band, 0.0, 1.0));
          gl_FragColor = vec4(col * (0.70 + band * 0.70), a);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    return { mesh, geo, mat };
  }

  /**
   * 术士紫焰材质：与女近战橙金焰同源（fbm 脊线噪声），但轮廓刻意做得更毛躁：
   * 杖头附近鼓出一圈大火、外缘靠 ridge 噪声来回舔、整体亮度更低更「暗紫」，
   * 一眼睛就能和女近战「贴剑身的白金色火焰」区分开。
   */
  #makeWarlockFlameMaterial() {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHot: { value: new THREE.Color(0xcf9bff) },
        uMid: { value: new THREE.Color(0x8a2be2) },
        uEdge: { value: new THREE.Color(0x2b0050) },
        uOpacity: { value: 0.20 },
      },
      vertexShader: `
        attribute float aPhase;
        varying vec2 vUv;
        varying float vPhase;
        void main(){
          vUv = uv;
          vPhase = aPhase;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uHot;
        uniform vec3 uMid;
        uniform vec3 uEdge;
        uniform float uOpacity;
        varying vec2 vUv;
        varying float vPhase;

        float hash(vec2 p){
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float vnoise(vec2 p){
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash(i);
          float b = hash(i + vec2(1.0, 0.0));
          float c = hash(i + vec2(0.0, 1.0));
          float d = hash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float fbm(vec2 p){
          float v = 0.0;
          float amp = 0.55;
          for (int i = 0; i < 4; i++){
            v += amp * vnoise(p);
            p *= 2.03;
            amp *= 0.5;
          }
          return v;
        }
        void main(){
          float y = vUv.y;
          float x = (vUv.x - 0.5) * 2.0;
          float ax = abs(x);
          // 轮廓：握柄段细、杖头段鼓出一圈大火、顶端再收成乱窜的火舌
          float profile = mix(0.34, 0.78, smoothstep(0.02, 0.30, y));
          profile *= 0.80 + 0.40 * smoothstep(0.60, 0.84, y);
          profile *= mix(1.0, 0.14, smoothstep(0.90, 1.0, y));
          float anx = ax / max(profile, 0.05);
          float env = smoothstep(0.0, 0.06, y) * (1.0 - smoothstep(0.95, 1.0, y));
          // 外焰撕裂：低频大团 + 高频毛刺，噪声边缘随 uTime 上下游走
          float ph = vPhase * 2.3;
          float n = fbm(vec2(x * 2.1 + ph, y * 2.9 - uTime * 1.5));
          float n2 = fbm(vec2(x * 5.2 - ph, y * 6.8 - uTime * 3.2));
          float ridge = 1.0 - abs(n * 2.0 - 1.0);
          float edge = 0.14 + ridge * 0.68 + n2 * 0.12;
          float body = (1.0 - smoothstep(edge - 0.06, edge + 0.10, anx))
                     * (1.0 - smoothstep(0.88, 1.0, anx));
          // 火舌之间的空隙：把外焰拆成一条条舌头，避免整片糊成一堵光墙
          float gaps = smoothstep(0.30, 0.58, fbm(vec2(x * 3.4 + ph, y * 7.8 - uTime * 2.6)));
          body *= mix(0.42, 1.0, gaps);
          float core = 1.0 - smoothstep(0.0, 0.09, anx);
          float heat = clamp(1.0 - anx / max(edge, 0.06), 0.0, 1.0);
          float flick = 0.74 + 0.26 * sin(uTime * 11.0 + y * 23.0 + vPhase * 4.0)
                             * sin(uTime * 7.3 + y * 11.0 + vPhase);
          vec3 col = mix(uEdge, uMid, smoothstep(0.0, 0.62, heat));
          col = mix(col, uHot, smoothstep(0.88, 1.0, heat));
          col += vec3(0.52, 0.26, 1.0) * core * 0.18;
          float alpha = body * env * flick * uOpacity * (0.45 + core * 0.35);
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(col * (1.0 + core * 0.2), alpha);
        }`,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });
  }

  /** 武器焰片（术士法杖 / 男弓共用）：镜头朝向广告牌，侧视不露直边、尖端防白爆。 */
  #makeAxisFlameBillboards(aura, mat, specs) {
    const billboards = [];
    for (const spec of specs) {
      const geo = new THREE.PlaneGeometry(1, 1);
      const ph = new Float32Array(geo.attributes.position.count).fill(spec.phase);
      geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'axisFlameBillboard';
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.scene.add(mesh);
      const mid = new THREE.Vector3();
      const normal = new THREE.Vector3();
      const axis = new THREE.Vector3();
      const yA = new THREE.Vector3();
      const xA = new THREE.Vector3();
      const basis = new THREE.Matrix4();
      const back = spec.back ?? 0.05;
      mesh.onBeforeRender = (renderer, scene, camera) => {
        if (!camera) return;
        const base = aura.worldBase;
        const tip = aura.worldTip;
        const span = base.distanceTo(tip) || 1;
        mid.copy(base).lerp(tip, 0.5);
        normal.copy(camera.position).sub(mid).normalize();
        axis.copy(tip).sub(base).multiplyScalar(1 / span);
        yA.copy(axis).addScaledVector(normal, -axis.dot(normal));
        if (yA.lengthSq() < 1e-6) yA.set(0, 1, 0); else yA.normalize();
        xA.crossVectors(yA, normal).normalize();
        basis.makeBasis(xA, yA, normal);
        mesh.quaternion.setFromRotationMatrix(basis);
        mesh.position.copy(mid).addScaledVector(normal, span * back);
        const k = Math.max(0.18, Math.sqrt(Math.max(0, 1 - axis.dot(normal) ** 2)));
        mesh.scale.set(span * spec.width * k, span * spec.height * k, 1);
        mesh.updateMatrixWorld(true);
      };
      billboards.push({ mesh, geo });
    }
    return billboards;
  }

  /** 法杖光效资源回收：焰片 / 热芯 / 光晕 / 螺旋 / 火星 / 拖影 / 粒子。 */
  #disposeStaffAura(a) {
    this.#disposeAuraParticles(a);
    for (const b of a.billboards || []) {
      b.mesh.removeFromParent();
      b.mesh.onBeforeRender = null;
      b.geo.dispose();
    }
    a.billboards = null;
    a.flameMat?.dispose();
    a.coreMesh?.removeFromParent();
    a.coreGeo?.dispose();
    a.coreMat?.dispose();
    if (a.halo) {
      a.halo.removeFromParent();
      a.halo.onBeforeRender = null;
    }
    a.haloMat?.dispose();
    for (const s of a.spirals || []) {
      s.mesh.removeFromParent();
      s.geo.dispose();
      s.mat.dispose();
    }
    a.spirals = null;
    if (a.embers) {
      a.embers.points.removeFromParent();
      a.embers.geo.dispose();
      a.embers.material.dispose();
      a.embers = null;
    }
    if (a.trail) {
      a.trail.mesh.removeFromParent();
      a.trail.geo.dispose();
      a.trail.mat.dispose();
      a.trail = null;
    }
    a.group?.removeFromParent();
  }

  /**
   * 药师法杖：绿色螺旋光束包覆（2026-12-13 用户口径）。
   * - 两束反向旋转的螺旋光带（开口圆柱 + 片元螺旋条纹），沿杖轴自动定长定径；
   * - 保留 2026-12-06 用户从预览里选定的金色治疗环 / 蓝色光球，只当点缀；
   * - 30 颗翠绿轻粒子沿杖身漂浮，另加一条绿色跟随杖影。
   */
  attachStaffAura(staff) {
    if (!staff || staff.userData.staffAura) return staff?.userData?.staffAura || null;
    const ends = this.#axisEnds(this.#localBoundsOf(staff));
    const { baseLocal, tipLocal, centerLocal, dirVec, len } = ends;
    const group = new THREE.Group();
    group.name = 'staffMistAura';
    staff.add(group);
    const keys = [], anchors = [];

    // ① 绿色螺旋：贴着杖身的一道细光带（半径只按杖长推，绝不用杖头宽度），
    //    否则杖头一大，螺旋就会变成套住角色的巨型弹簧。
    const spiralRadius = Math.min(Math.max(len * 0.05, 0.03), 0.09);
    const spirals = [];
    const spiralSpecs = [
      { turns: 4.4, dir: 1, opacity: 0.85, colorA: 0x0a8f52, colorB: 0x7dffb4, rMul: 1.0 },
      { turns: 3.2, dir: -1, opacity: 0.45, colorA: 0x08804a, colorB: 0xa9ffd2, rMul: 1.18 },
    ];
    for (const S of spiralSpecs) {
      const sp = this.#makeStaffSpiral(spiralRadius * S.rMul, len * 0.94, S.turns, S.dir, S.opacity, S.colorA, S.colorB);
      sp.mesh.position.copy(centerLocal);
      sp.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec);
      group.add(sp.mesh);
      spirals.push(sp);
    }

    // ② 2026-12-06：用户从预览里选定的药师光圈（保持原色）。
    // A_Cure7 金色环放中段，N_MagicLight 蓝色光球放上段；各只留一发，避免低配叠爆。
    const extraLayers = [
      { fx: 'charCure7', scale: 0.28, t: 0.30, every: 0.9 },
      { fx: 'charMagicLight', scale: 0.20, t: -0.28, every: 0.7 },
    ];
    for (let i = 0; i < extraLayers.length; i++) {
      const L = extraLayers[i];
      const a = new THREE.Object3D();
      a.name = `staffFxLayer_${i}`;
      a.position.copy(centerLocal).addScaledVector(dirVec, L.t * len * 0.5);
      group.add(a);
      anchors.push(a);
      const tmp = new THREE.Vector3();
      const key = `staffFxLayer_${++this.arrowSeq}_${i}`;
      this.fx?.playAttached(key, L.fx, () => a.getWorldPosition(tmp), {
        life: 0, scale: L.scale, loopEvery: L.every, pool: 1,
        rot: this.#rotWith(a, 0.12),
      });
      keys.push(key);
    }

    // ③ 沿杖身漂浮的翠绿轻粒子：方向直接用法杖主轴，不再假设竖直 Y。
    const particles = this.#makeAuraParticles({
      name: 'staffSpiralParticles',
      count: 30,
      centerLocal,
      span: len,
      spread: Math.max(spiralRadius * 2.2, len * 0.03),
      colors: [0x7cffc1, 0xa9ffe0, 0x50e9a6],
      size: Math.max(0.034, len * 0.022),
      opacity: 0.44,
      seed: 0x7c1fa9,
      streakColor: 0x7cffc1,
      streakOpacity: 0.10,
      rotation: 0.12,
      dirLocal: dirVec,
    });
    group.add(particles.points);
    group.add(particles.streak);

    // ④ 绿色跟随杖影（与剑影同款 ribbon，颜色换翠绿）
    const trail = this.#makeAuraTrail(0x0f9f66, 0xd8ffe9, 'staffGreenAfterimage');

    const aura = {
      staff, group, anchors, keys, particles, spirals, trail, time: 0,
      baseLocal, tipLocal,
      worldBase: new THREE.Vector3(), worldTip: new THREE.Vector3(),
      lastTip: null, trailAcc: 0,
    };
    this.#worldEndsOf(staff, baseLocal, tipLocal, aura.worldBase, aura.worldTip);
    this.staffAuras.push(aura);
    staff.userData.staffAura = aura;
    return aura;
  }

  /**
   * 术士法杖：紫色不规则燃烧外焰（2026-12-13 用户口径）。
   * - 两层镜头朝向焰片（复用女近战验证过的广告牌方案，但轮廓/颜色完全不同）；
   * - 暗紫热芯 + 紫色柔光晕 + 36 颗紫焰火星；
   * - 保留 charDarkAura 紫暗光球做体积，血红色五芒星（charMagicOrbit2）与紫焰冲突已移除；
   * - 紫色跟随杖影。
   */
  attachWarlockAura(staff) {
    if (!staff || staff.userData.warlockAura) return staff?.userData?.warlockAura || null;
    const ends = this.#axisEnds(this.#localBoundsOf(staff));
    const { baseLocal, tipLocal, centerLocal, dirVec, len, radius } = ends;
    const group = new THREE.Group();
    group.name = 'warlockStaffAura';
    staff.add(group);
    const keys = [], anchors = [];

    // ① 保留一层紫暗光球做体积（原两层的血红五芒星与紫焰冲突，已去掉）
    {
      const a = new THREE.Object3D();
      a.name = 'warlockFxLayer_0';
      a.position.copy(centerLocal);
      group.add(a);
      anchors.push(a);
      const tmp = new THREE.Vector3();
      const key = `warlockFxLayer_${++this.arrowSeq}_0`;
      this.fx?.playAttached(key, 'charDarkAura', () => a.getWorldPosition(tmp), {
        life: 0, scale: 0.32, loopEvery: 0.8, pool: 1,
        rot: this.#rotWith(a, 0.12),
      });
      keys.push(key);
    }

    // ② 紫色外焰：两层镜头朝向焰片
    const flameMat = this.#makeWarlockFlameMaterial();
    const flameSpecs = [
      { width: 0.62, height: 1.18, phase: 0.8 },
      { width: 0.40, height: 1.30, phase: 3.1 },
    ];
    const aura = {
      staff, group, anchors, keys, flameMat, time: 0,
      baseLocal, tipLocal,
      worldBase: new THREE.Vector3(), worldTip: new THREE.Vector3(),
      lastTip: null, trailAcc: 0,
    };
    this.#worldEndsOf(staff, baseLocal, tipLocal, aura.worldBase, aura.worldTip);
    aura.billboards = this.#makeAxisFlameBillboards(aura, flameMat, flameSpecs);

    // ③ 暗紫热芯：细长加色圆柱，侧视也有一条明显亮线
    const coreGeo = new THREE.CylinderGeometry(radius * 0.08, radius * 0.12, len * 0.92, 6, 1, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x9a4cff, transparent: true, opacity: 0.20,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.copy(centerLocal);
    coreMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec);
    coreMesh.frustumCulled = false;
    coreMesh.renderOrder = 3;
    group.add(coreMesh);
    Object.assign(aura, { coreMesh, coreGeo, coreMat });

    // ④ 外圈紫色柔光晕：镜头朝向，长轴对齐杖的屏幕投影
    const haloMat = new THREE.SpriteMaterial({
      map: this.#tex('glow'),
      color: 0x7a1fff,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const halo = new THREE.Sprite(haloMat);
    halo.name = 'warlockStaffFlameHalo';
    halo.frustumCulled = false;
    halo.renderOrder = 2;
    this.scene.add(halo);
    Object.assign(aura, { halo, haloMat });
    this.#bindAxisSprite(halo, aura, { width: 0.38, height: 1.28, mid: 0.54, minK: 0.22, breathe: 0.04, breatheSpeed: 5.7 });

    // ⑤ 紫焰火星：沿杖身随机迸出后往世界 +Y 飘
    const embers = this.#makeSwordEmbers({
      count: 36,
      radius: Math.max(radius * 1.8, len * 0.05),
      len,
      palette: [0xe0b6ff, 0xa64dff, 0x6b1fd6],
      name: 'warlockFlameEmbers',
    });
    aura.embers = embers;

    // ⑥ 轻量紫粒子（程序化，不占 Effekseer 资源）
    const particles = this.#makeAuraParticles({
      name: 'warlockAuraParticles',
      count: 22,
      centerLocal,
      span: len,
      spread: Math.max(radius * 1.5, len * 0.045),
      colors: [0x8a4dff, 0xc86bff, 0x5b2a9e],
      size: Math.max(0.034, len * 0.022),
      opacity: 0.42,
      seed: 0x8a4dff,
      streakColor: 0x8a4dff,
      streakOpacity: 0.10,
      rotation: 0.25,
      dirLocal: dirVec,
    });
    aura.particles = particles;
    group.add(particles.points);
    group.add(particles.streak);

    // ⑦ 紫色跟随杖影
    aura.trail = this.#makeAuraTrail(0x5a1a9e, 0xe6d4ff, 'warlockStaffAfterimage');

    this.staffAuras.push(aura);
    staff.userData.warlockAura = aura;
    return aura;
  }

  /** 挥砍剑气：剑尖每帧取当前骨骼姿态，slashRibbon 在身后留一条跟随刀锋的光带。 */
  playSwordQi(rig, color = 0x9fe8ff, life = 0.8) {
    if (!this.fx || !rig?.swordTip) return null;
    const key = `swordQi_${++this.arrowSeq}`;
    const tmp = new THREE.Vector3();
    this.fx.playAttached(key, 'slashRibbon', () => rig.getSwordTip(tmp), {
      life: Math.max(0.2, life), scale: 0.1, color, loopEvery: 0.028, pool: 5,
    });
    this.swordQiKeys.add(key);
    setTimeout(() => this.swordQiKeys.delete(key), (life + 0.2) * 1000);
    return key;
  }

  /** 攻击轨迹：沿剑尖/杖尖撒短命发光粒子，跟着真实骨骼路径走，不画死在一帧上。 */
  playWeaponTrail(rig, tipKind, color, life = 0.8) {
    if (!rig) return null;
    const state = {
      rig,
      tipKind: tipKind === 'staff' ? 'staff' : 'sword',
      color,
      life: Math.max(0.2, life),
      t: 0,
      acc: 0,
      every: 0.035,
      size: tipKind === 'staff' ? 0.32 : 0.28,
      tmp: new THREE.Vector3(),
    };
    this.weaponTrails.push(state);
    return state;
  }

  #updateSwordAuras(dt) {
    for (let i = this.swordAuras.length - 1; i >= 0; i--) {
      const a = this.swordAuras[i];
      if (a.sword?.parent) {
        a.time += dt;
        this.#swordWorldEnds(a, a.worldBase, a.worldTip);
        a.flameMat.uniforms.uTime.value = a.time;
        // 外圈光晕：透明度在这里更新；位置（退到剑背后）与朝向见 onBeforeRender
        a.haloMat.opacity = 0.15 + 0.035 * Math.sin(a.time * 7.1) + 0.015 * Math.sin(a.time * 17.3);
        this.#updateSwordEmbers(a, dt);
        this.#updateSwordTrail(a, dt);
        continue;
      }
      for (const k of a.keys) this.fx?.stopAttached(k);
      this.#disposeSwordAura(a);
      delete a.sword.userData.swordAura;
      this.swordAuras.splice(i, 1);
    }
  }

  /** 焰面 / 光晕 / 火星 / 剑影的资源回收（挂剑上的随剑卸载，光晕与火星挂在场景里）。 */
  #disposeSwordAura(a) {
    a.flameMat?.dispose();
    for (const b of a.billboards || []) {
      b.mesh.removeFromParent();
      b.mesh.onBeforeRender = null;
      b.geo.dispose();
    }
    a.billboards = null;
    if (a.halo) {
      a.halo.removeFromParent();
      a.halo.onBeforeRender = null;
    }
    a.haloMat?.dispose();
    a.halo = null;
    a.haloMat = null;
    if (a.embers) {
      a.embers.points.removeFromParent();
      a.embers.geo.dispose();
      a.embers.material.dispose();
      a.embers = null;
      a.particles = null;
    }
    if (a.trail) {
      a.trail.mesh.removeFromParent();
      a.trail.geo.dispose();
      a.trail.mat.dispose();
      a.trail = null;
    }
    a.group?.removeFromParent();
  }

  #updateStaffAuras(dt) {
    for (let i = this.staffAuras.length - 1; i >= 0; i--) {
      const a = this.staffAuras[i];
      if (a.staff?.parent) {
        a.time += dt;
        this.#animateAuraParticles(a, dt);
        this.#worldEndsOf(a.staff, a.baseLocal, a.tipLocal, a.worldBase, a.worldTip);
        // 药师：两束螺旋共用一个时间轴，反向旋转
        if (a.spirals) for (const s of a.spirals) s.mat.uniforms.uTime.value = a.time;
        // 术士：焰片时间 + 热芯脉动 + 光晕位置/透明度（朝向与尺寸由 onBeforeRender 处理）
        if (a.flameMat) {
          a.flameMat.uniforms.uTime.value = a.time;
          a.coreMat.opacity = 0.18 + 0.06 * Math.sin(a.time * 8.6);
          a.halo.position.copy(a.worldBase).lerp(a.worldTip, 0.54);
          a.haloMat.opacity = 0.10 + 0.03 * Math.sin(a.time * 6.9) + 0.012 * Math.sin(a.time * 15.7);
        }
        if (a.embers) this.#updateSwordEmbers(a, dt);
        this.#updateStaffTrail(a, dt);
        continue;
      }
      for (const k of a.keys) this.fx?.stopAttached(k);
      this.#disposeStaffAura(a);
      delete a.staff.userData.staffAura;
      delete a.staff.userData.warlockAura;
      this.staffAuras.splice(i, 1);
    }
  }

  /**
   * 射箭。locking 起点与终点，飞行中沿直线插值，箭身朝飞行方向。
   * @param {object} o
   *   from {x,y,z} 弓弦世界坐标（发射瞬间）
   *   to   {x,y,z} BOSS 世界坐标
   *   color 'white'|'purple'|'gold'|'cyan'|'orange'|'rainbow'
   *   variant 'single'|'triple'|'boomerang'|'spear'
   *   speed 飞行速度 m/s（默认按距离自适应，约 0.32s 到达）
   *   scale 箭矢整体倍率（默认 1；大招箭雨放大用，只改 group.scale 不碰共享几何）
   *   onHit () => void  命中回调（伤害结算在这里）
   *   noImpactBurst 命中时不生成 three.js glow sprite（大招箭雨改用 Effekseer 爆炸）
   */
  /**
   * @param trailMode 'fire'（默认）=普通技能箭，挂橙色 fxFireBall 火球拖尾（既有观感不变）；
   *                  'color'=大招彩色箭雨，不挂橙火球，只用按箭色上色的程序化拖尾并整体调淡。
   */
  shoot({ from, to, color = 'white', variant = 'single', speed = 0, scale = 1, onHit = null, trailMode = 'fire', noImpactBurst = false }) {
    const pal = ARROW_COLORS[color] || ARROW_COLORS.white;
    const colorTrail = trailMode === 'color';
    const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) || 1;
    const flyTime = speed > 0 ? dist / speed : Math.max(0.18, Math.min(0.5, dist / 48));
    const count = variant === 'triple' ? 3 : 1;
    const out = [];
    for (let i = 0; i < count; i++) {
      // 三连箭：横向微散（沿飞行方向的右向量），但都命中同一目标点。
      const spread = count === 1 ? 0 : (i - (count - 1) / 2) * 0.55;
      const group = buildArrowGeometry();
      group.traverse((o) => {
        if (!o.isMesh) return;
        o.material = o.material.clone();
        if (o.geometry?.type === 'ConeGeometry') o.material.color.setHex(pal.glow);
        else o.material.color.setHex(pal.shaft);
        o.frustumCulled = false;
      });
      // 图1/2：白芯外的元素外壳 + 持续发光尾带，解决“箭射出去什么也看不到”。
      const shell = new THREE.Mesh(
        new THREE.CylinderGeometry(0.105, 0.105, 1.16, 8, 1, true),
        new THREE.MeshBasicMaterial({
          color: pal.glow, transparent: true, opacity: 0.42,
          depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        }),
      );
      group.add(shell);
      const tail = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.14, 1.5, 8, 1, true),
        new THREE.MeshBasicMaterial({
          color: pal.trail, transparent: true, opacity: 0.5,
          depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        }),
      );
      tail.position.y = -0.72;
      group.add(tail);
      const headGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.#tex('star'), color: pal.glow, transparent: true, opacity: 0.8,
        depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      headGlow.position.y = 0.66;
      headGlow.scale.setScalar(0.85);
      headGlow.frustumCulled = false;
      group.add(headGlow);
      // 火焰箭（图1）的三角火羽箭头；金光矢（图2）加大实体箭头由 headGlow 提供。
      // 彩色箭雨模式：火羽按箭本色染（不再固定橙金），让彩色箭雨真正分色。
      const flame = color === 'orange' || color === 'gold' || color === 'rainbow'
        ? new THREE.Mesh(
          new THREE.ConeGeometry(0.3, 0.62, 8),
          new THREE.MeshBasicMaterial({
            color: colorTrail ? pal.shaft : (color === 'orange' ? 0xff7a18 : 0xffd166),
            transparent: true, opacity: 0.5, depthWrite: false,
            side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
          }),
        ) : null;
      if (flame) { flame.position.y = 0.72; group.add(flame); }
      // 图3：紫/青电弧精灵，飞行中随机闪烁。
      let zap = null;
      if (color === 'purple' || color === 'cyan') {
        zap = new THREE.Sprite(new THREE.SpriteMaterial({
          map: this.#tex('star'), color: color === 'purple' ? 0xc86bff : 0x9ad8ff,
          transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending,
        }));
        zap.position.y = 0.3;
        zap.scale.setScalar(0.7);
        zap.frustumCulled = false;
        group.add(zap);
      }
      // 大招箭雨可以整体放大：只缩放这一支箭的 group，共享几何体不受影响。
      if (Number(scale) > 0 && Number(scale) !== 1) group.scale.setScalar(Number(scale));
      group.position.set(from.x, from.y, from.z);
      this.scene.add(group);
      // 拖尾造型按箭色分配：白→雪花、紫→毒泡、金→星火、青/橙→星火。
      const trailKind = color === 'white' ? 'snow'
        : color === 'purple' ? 'bubble'
          : color === 'cyan' ? 'glow' : 'star';
      const fxKey = `arrowFlame_${++this.arrowSeq}`;
      const arrows = {
        group, from: { ...from }, to: { ...to }, t: 0, life: flyTime,
        color: pal, variant, spread, onHit: i === 0 ? onHit : null, noImpactBurst,
        trailKind, trailAcc: 0, hit: false, flame, zap, headGlow, fxKey,
        trailAlpha: 0.9,
        baseScale: Number(scale) > 0 ? Number(scale) : (variant === 'spear' ? 1.7 : 1),
      };
      // 图1/2 的火焰：取现有 Effekseer fxFireBall（火球爆燃）。
      // 普通技能箭（trailMode='fire'）：沿用原来的橙色火头+长火尾。
      // 大招彩色箭雨（trailMode='color'）：火球按箭色染色（六色），并缩小、减小密度，
      // 让箭体本色与彩色程序化拖尾显出来——原来 28 支橙火球叠一起盖成一团白/橙。
      const followFire = () => ({
        x: group.position.x, y: group.position.y, z: group.position.z,
      });
      // 火球规格恢复原酷炫值；彩色箭雨只做「按箭色染色」，不缩不减量。
      const fireColor = colorTrail ? pal.shaft : null;
      this.fx?.playAttached(`${fxKey}_head`, 'fxFireBall', followFire, {
        life: flyTime + 0.12, scale: 0.18,
        loopEvery: 0.045, pool: 3, color: fireColor,
      });
      this.fx?.playAttached(`${fxKey}_trail`, 'fxFireBall', followFire, {
        life: flyTime + 0.12, scale: 0.15,
        loopEvery: 0.028, pool: 14,
        trail: true, color: fireColor,
      });
      this.arrows.push(arrows);
      out.push(arrows);
    }
    return out;
  }

  /**
   * 大招光束：从弓弦到 BOSS 的持续光柱 + 流动光带。
   * duration 秒后自动消失；命中特效由 BossMode 在释放时另行播放。
   */
  beam({ from, to, color = 0xffd166, duration = 0.9, width = 0.9 }) {
    const start = new THREE.Vector3(from.x, from.y, from.z);
    const end = new THREE.Vector3(to.x, to.y, to.z);
    const dir = end.clone().sub(start);
    const len = dir.length() || 1;
    // 圆柱默认沿 Y，旋转到 dir 方向，中心放在中点。
    // 刻意压低不透明度：BossMode 同时会放 Effekseer fxSwordSacred 大招特效，
    // 两者叠加如果都用高不透明 Additive，整屏会被刷成白橙色看不清角色/BOSS。
    // 光柱只做「细而亮的贯穿线」，华丽感交给内芯 + 流动光点 + 命中冲击。
    const geo = new THREE.CylinderGeometry(width * 0.18, width * 0.55, len, 16, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.34,
      depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(start).add(end).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    // 内芯：更细更亮，制造层次
    const coreGeo = new THREE.CylinderGeometry(width * 0.06, width * 0.16, len, 12, 1, true);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xfff6d8, transparent: true, opacity: 0.55,
      depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.copy(mesh.position);
    core.quaternion.copy(mesh.quaternion);
    core.frustumCulled = false;
    this.scene.add(core);
    // 流动光带：沿光束方向排布的光点，update 里循环推进，制造「能量灌入 BOSS」的方向感。
    const flow = [];
    const FLOW_N = 6;
    for (let i = 0; i < FLOW_N; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.#tex('star'), color: 0xfff3c4, transparent: true, opacity: 0.7,
        depthWrite: false, blending: THREE.AdditiveBlending,
      }));
      sp.scale.setScalar(1.4);
      sp.frustumCulled = false;
      this.scene.add(sp);
      flow.push({ sp, off: i / FLOW_N });
    }
    // 命中端冲击：光束贯穿 BOSS 的落点炸开一圈（尺寸收敛，避免糊满屏）。
    this.#spawnBurst(end, color, 4.2);
    this.beams.push({ mesh, core, flow, start, end, dir, t: 0, life: duration });
    return { mesh, core };
  }

  /** 毒池：命中处的持续伤害区域视觉（DoT 由 BossMode 结算），半径内毒泡上浮。 */
  poisonPool({ x, z, radius = 2.6, duration = 3 }) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.2, radius, 32),
      new THREE.MeshBasicMaterial({
        color: 0x9b5cff, transparent: true, opacity: 0.5,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.3, z);
    ring.frustumCulled = false;
    this.scene.add(ring);
    this.pools.push({ mesh: ring, x, z, radius, t: 0, life: duration, acc: 0 });
    return ring;
  }

  /** 推进拖尾精灵与命中冲击（纯视觉，不影响任何弹道/伤害计算）。 */
  #updateTrails(dt) {
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const t = this.trails[i];
      t.t += dt;
      const k = Math.min(1, t.t / t.life);
      t.sp.position.x += t.vx * dt;
      t.sp.position.y += t.vy * dt;
      t.sp.position.z += t.vz * dt;
      t.sp.material.rotation += t.spin * dt;
      t.sp.material.opacity = (t.alpha ?? 0.9) * (1 - k);
      t.sp.scale.setScalar(t.base * (1 + k * 0.9));
      if (k >= 1) {
        this.scene.remove(t.sp);
        t.sp.material.dispose();
        this.trails.splice(i, 1);
      }
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.t += dt;
      const k = Math.min(1, b.t / b.life);
      b.sp.scale.setScalar(0.2 + b.size * k);
      b.sp.material.opacity = 0.95 * (1 - k * k);
      if (k >= 1) {
        this.scene.remove(b.sp);
        b.sp.material.dispose();
        this.bursts.splice(i, 1);
      }
    }
  }

  update(dt) {
    this.#updateAuras(dt);
    this.#updateSwordAuras(dt);
    this.#updateStaffAuras(dt);
    this.#updateWeaponTrails(dt);
    this.#updateTrails(dt);
    // 箭矢飞行：直线插值 + 朝向 + 拖尾
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.t += dt;
      const k = Math.min(1, a.t / a.life);
      // boomerang：k 0→0.5 飞向目标，0.5→1 返回（视觉，伤害只在去程抵达时算一次）
      let p = k;
      if (a.variant === 'boomerang') p = k <= 0.5 ? k * 2 : (1 - k) * 2;
      const sx = a.from.x + (a.to.x - a.from.x) * p;
      const sy = a.from.y + (a.to.y - a.from.y) * p + Math.sin(p * Math.PI) * 0.6;
      const sz = a.from.z + (a.to.z - a.from.z) * p;
      // 三连箭横向散开（垂直于飞行方向）
      if (a.spread) {
        const dx = a.to.x - a.from.x, dz = a.to.z - a.from.z;
        const l = Math.hypot(dx, dz) || 1;
        const off = Math.sin(p * Math.PI) * a.spread;
        a.group.position.set(sx + (-dz / l) * off, sy, sz + (dx / l) * off);
      } else {
        a.group.position.set(sx, sy, sz);
      }
      // 箭身朝向：默认 +Y，对齐到飞行方向（回程时反向）
      const dir = new THREE.Vector3(a.to.x - a.from.x, a.to.y - a.from.y, a.to.z - a.from.z);
      if (a.variant === 'boomerang' && k > 0.5) dir.negate();
      if (dir.lengthSq() > 1e-6) {
        a.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      }
      a.group.scale.setScalar(a.baseScale ?? (a.variant === 'spear' ? 1.7 : 1));
      a.group.visible = true;

      // 华丽拖尾：按固定时间间隔沿箭的实际世界位置撒粒子，位置与弹道完全同源。
      // 白箭雪花轻飘、紫箭毒泡上浮、金箭星火花密，回旋返程也继续拖尾。
      a.trailAcc += dt;
      const trailEvery = a.trailKind === 'star' ? 0.01 : 0.014;
      while (a.trailAcc >= trailEvery) {
        a.trailAcc -= trailEvery;
        const gp = a.group.position;
        const drift = a.trailKind === 'snow'
          ? { x: (Math.random() - 0.5) * 0.6, y: -0.5 - Math.random() * 0.4, z: (Math.random() - 0.5) * 0.6, spin: 1.6 }
          : a.trailKind === 'bubble'
            ? { x: (Math.random() - 0.5) * 0.4, y: 0.7 + Math.random() * 0.6, z: (Math.random() - 0.5) * 0.4 }
            : { x: (Math.random() - 0.5) * 0.3, y: (Math.random() - 0.5) * 0.3, z: (Math.random() - 0.5) * 0.3 };
        const sc = a.trailKind === 'snow' ? 0.85 : a.trailKind === 'bubble' ? 0.62
          : a.trailKind === 'star' ? 0.72 : 0.78;
        this.#spawnTrail(gp, a.color.trail, a.trailKind, sc,
          a.trailKind === 'bubble' ? 0.62 : 0.46, drift, a.trailAlpha ?? 0.9);
      }
      // 图3 电弧闪烁：紫/青箭的 zap 精灵随机明灭；火羽箭头轻微呼吸。
      if (a.zap) {
        const f = Math.random();
        a.zap.material.opacity = 0.45 + f * 0.55;
        a.zap.scale.setScalar(0.55 + f * 0.4);
        a.zap.material.rotation += dt * 6;
      }
      if (a.flame) a.flame.scale.setScalar(0.9 + 0.15 * Math.sin(a.t * 24));

      // 命中：去程抵达目标时触发一次（单箭 k>=1；回旋 k>=0.5），返程不重复。
      const reachAt = a.variant === 'boomerang' ? 0.5 : 1;
      if (k >= reachAt && !a.hit) {
        a.hit = true;
        // 命中环形冲击：贴在箭实际抵达的位置（=BOSS），让「箭到→炸开」同源。
        // 大招箭雨关掉这层 three.js glow sprite，改由 BossMode 在 onHit 放 Effekseer 爆炸。
        if (!a.noImpactBurst) this.#spawnBurst(a.group.position, a.color.glow, a.variant === 'spear' ? 4.4 : 3.0);
        if (a.onHit) { try { a.onHit(); } catch (e) { console.warn('[arrow] onHit error:', e); } }
        if (a.variant !== 'boomerang') {
          for (const suffix of ['_head', '_trail']) this.fx?.stopAttached(a.fxKey + suffix);
          this.scene.remove(a.group);
          a.group.traverse((o) => { if (o.material) o.material.dispose(); });
          this.arrows.splice(i, 1);
          continue;
        }
      }
      // 回旋箭返程回到起点（k>=1）后销毁
      if (a.variant === 'boomerang' && k >= 1) {
        for (const suffix of ['_head', '_trail']) this.fx?.stopAttached(a.fxKey + suffix);
        this.scene.remove(a.group);
        a.group.traverse((o) => { if (o.material) o.material.dispose(); });
        this.arrows.splice(i, 1);
      }
    }

    // 光束：短暂的强度脉冲然后淡出
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.t += dt;
      const k = Math.min(1, b.t / b.life);
      const pulse = k < 0.15 ? k / 0.15 : 1;
      b.mesh.material.opacity = 0.34 * pulse * (1 - k * k);
      b.core.material.opacity = 0.55 * pulse * (1 - k * k);
      b.mesh.scale.x = 1 + Math.sin(b.t * 40) * 0.08;
      b.mesh.scale.z = 1 + Math.cos(b.t * 37) * 0.08;
      // 光点沿光束从弓弦流向 BOSS（起点→终点），速度约 1.6 圈/秒。
      for (let j = 0; j < b.flow.length; j++) {
        const f = b.flow[j];
        f.off = (f.off + dt * 1.6) % 1;
        // off 是 0~1 的比例，必须在 start→end 全段插值（b.dir 已归一化，不能当位移用）。
        f.sp.position.lerpVectors(b.start, b.end, f.off);
        f.sp.material.opacity = 0.7 * (1 - k * k) * Math.sin(f.off * Math.PI);
        f.sp.scale.setScalar(1.4 * (0.8 + Math.sin(f.off * Math.PI) * 0.5));
      }
      if (k >= 1) {
        for (const m of [b.mesh, b.core]) {
          this.scene.remove(m);
          m.geometry.dispose();
          m.material.dispose();
        }
        for (const f of b.flow) {
          this.scene.remove(f.sp);
          f.sp.material.dispose();
        }
        this.beams.splice(i, 1);
      }
    }

    // 毒池：轻微脉动 + 毒泡上浮（这里只做地面环，气泡交给 SkillFx.sparks）
    for (let i = this.pools.length - 1; i >= 0; i--) {
      const p = this.pools[i];
      p.t += dt;
      const k = Math.min(1, p.t / p.life);
      const s = 0.85 + Math.sin(p.t * 5) * 0.08;
      p.mesh.scale.set(s, s, 1);
      p.mesh.material.opacity = 0.5 * (1 - k * k);
      if (k >= 1) {
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        p.mesh.material.dispose();
        this.pools.splice(i, 1);
      }
    }
  }

  clear() {
    for (const aura of this.auras) {
      for (const k of aura.keys) this.fx?.stopAttached(k);
      aura.group.removeFromParent();
      aura.ring?.removeFromParent();
      if (aura.ring) aura.ring.onBeforeRender = null;
      aura.ringMat?.dispose();
      delete aura.bow.userData.flameAura;
    }
    this.auras = [];
    for (const aura of this.swordAuras) {
      for (const k of aura.keys) this.fx?.stopAttached(k);
      this.#disposeSwordAura(aura);
      delete aura.sword.userData.swordAura;
    }
    this.swordAuras = [];
    for (const aura of this.staffAuras) {
      for (const k of aura.keys) this.fx?.stopAttached(k);
      this.#disposeStaffAura(aura);
      delete aura.staff.userData.staffAura;
      delete aura.staff.userData.warlockAura;
    }
    this.staffAuras = [];
    for (const k of this.swordQiKeys) this.fx?.stopAttached(k);
    this.swordQiKeys.clear();
    this.weaponTrails = [];
    for (const a of this.arrows) {
      // 清场时也要掐掉挂在箭上的 Effekseer，否则退出 BOSS 后火球还会飞几帧。
      for (const suffix of ['_head', '_trail']) this.fx?.stopAttached(a.fxKey + suffix);
      this.scene.remove(a.group);
      a.group.traverse((o) => { if (o.isMesh) o.material.dispose(); });
    }
    for (const b of this.beams) {
      for (const m of [b.mesh, b.core]) {
        this.scene.remove(m);
        m.geometry.dispose();
        m.material.dispose();
      }
    }
    for (const b of this.beams) {
      for (const f of (b.flow || [])) {
        this.scene.remove(f.sp);
        f.sp.material.dispose();
      }
    }
    for (const p of this.pools) {
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    }
    for (const t of this.trails) {
      this.scene.remove(t.sp);
      t.sp.material.dispose();
    }
    for (const b of this.bursts) {
      this.scene.remove(b.sp);
      b.sp.material.dispose();
    }
    this.arrows = [];
    this.beams = [];
    this.pools = [];
    this.trails = [];
    this.bursts = [];
  }
}
