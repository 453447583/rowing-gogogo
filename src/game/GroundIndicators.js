// 地面指示器套件（技能预警 / 瞄准 / 选中 / 塔警戒）
//
// 项目约束（2026-12-13 用户确认，后续所有角色的技能开发都必须遵守）：
// 1. 禁止再用「纯色扁平圆环 / 半透明矩形」当技能预警或选中圈。
//    必须使用本文件生成的符文阵贴图（双环 + 符文刻度 + 四段弧 + 中心十字）。
// 2. 指向性（锁定）与非指向性必须视觉可区分：
//    - 指向性：目标脚下亮双环 + 中心十字（锁定），释放时命中点爆发；
//    - 非指向直线：带箭头 / 中轴导轨的矩形光带（可被走位躲）；
//    - 地面延迟：符文圆盘 + 顺时针进度弧（进度满才结算）。
// 3. 语义配色：己方/可选目标 = 青蓝（#4ef2ff）；敌方危险区 = 暖红（#ff5a3c）。
//    颜色只表达敌我/危险，不允许再退回 0xff0000 纯红大圆盘。
// 4. 选中圈（右键点小兵/英雄）必须用细双环 + 四段弧，半径贴合单位体量，
//    不允许出现盖住模型的粗红圈。
// 参考：docs/refs/skill-indicators/（用户给的 6 张参考图）+ README 里的 GitHub 项目。
import * as THREE from 'three';

const TAU = Math.PI * 2;

const toCss = (hex) => {
  const c = new THREE.Color(hex);
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},`;
};

const makeCanvas = (w, h) => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
};

// 贴图按「颜色 + 类型」缓存：同一套指示器只上传一次显存。
const texCache = new Map();

/**
 * 符文圆盘：参考图里的青蓝法阵。
 * 由外到内依次是：亮外环 → 四段弧 → 符文刻度 → 内环 → 放射爻线 → 中心十字。
 * 画在透明画布上，配合 AdditiveBlending 叠加即可，不需要外部美术资源。
 */
export function createRuneDiscTexture(color = 0x4ef2ff, { accent = 0xffffff, size = 512, ticks = 28 } = {}) {
  if (typeof document === 'undefined') return null;
  const key = `rune:${color}:${accent}:${size}:${ticks}`;
  if (texCache.has(key)) return texCache.get(key);
  const cv = makeCanvas(size, size);
  const g = cv.getContext('2d');
  const c = size / 2;
  const R = size * 0.46;
  const base = toCss(color);
  const white = toCss(accent);
  g.clearRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';

  // 盘内极淡的径向渐变：中心几乎透明，靠外缘提亮，避免盖住地面/单位
  const fill = g.createRadialGradient(c, c, 0, c, c, R);
  fill.addColorStop(0, base + '0.05)');
  fill.addColorStop(0.72, base + '0.11)');
  fill.addColorStop(0.94, base + '0.22)');
  fill.addColorStop(1, base + '0)');
  g.fillStyle = fill;
  g.beginPath();
  g.arc(c, c, R, 0, TAU);
  g.fill();

  const stroke = (radius, width, alpha) => {
    g.beginPath();
    g.arc(c, c, radius, 0, TAU);
    g.lineWidth = width;
    g.strokeStyle = base + alpha + ')';
    g.stroke();
  };
  // 外环 + 内环（双环是参考图最明显的识别特征）
  g.shadowColor = base + '0.9)';
  g.shadowBlur = size * 0.035;
  stroke(R, size * 0.012, 0.95);
  g.shadowBlur = 0;
  stroke(R * 0.905, size * 0.004, 0.5);

  // 四段弧：断口留在正上下左右，读起来像「法阵的四个象限」
  const arcR = R * 0.962;
  for (let i = 0; i < 4; i++) {
    const a0 = i * (TAU / 4) + 0.16;
    const a1 = a0 + TAU / 4 - 0.32;
    g.beginPath();
    g.arc(c, c, arcR, a0, a1);
    g.lineWidth = size * 0.016;
    g.strokeStyle = white + '0.85)';
    g.stroke();
  }

  // 符文刻度：短竖线 + 每 7 格一个菱形，模拟参考图的符文环
  for (let i = 0; i < ticks; i++) {
    const a = (i / ticks) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const r0 = R * 0.845;
    const r1 = R * 0.895;
    g.beginPath();
    g.moveTo(c + ca * r0, c + sa * r0);
    g.lineTo(c + ca * r1, c + sa * r1);
    g.lineWidth = size * 0.0045;
    g.strokeStyle = base + (i % 7 === 0 ? '0.95)' : '0.45)');
    g.stroke();
    if (i % 7 === 0) {
      const rd = R * 0.865;
      const s = size * 0.009;
      g.beginPath();
      g.moveTo(c + ca * (rd + s), c + sa * (rd + s));
      g.lineTo(c + ca * rd - sa * s, c + sa * rd + ca * s);
      g.lineTo(c + ca * (rd - s), c + sa * (rd - s));
      g.lineTo(c + ca * rd + sa * s, c + sa * rd - ca * s);
      g.closePath();
      g.fillStyle = white + '0.75)';
      g.fill();
    }
  }

  // 放射爻线：从内环指向外环，末端带小箭头（不含箭头避免过密）
  for (let i = 0; i < 4; i++) {
    const a = i * (TAU / 4) + Math.PI / 4;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    g.beginPath();
    g.moveTo(c + ca * R * 0.18, c + sa * R * 0.18);
    g.lineTo(c + ca * R * 0.55, c + sa * R * 0.55);
    g.lineTo(c + ca * R * 0.80, c + sa * R * 0.80);
    g.lineWidth = size * 0.0035;
    g.strokeStyle = base + '0.55)';
    g.stroke();
  }

  // 中心十字 + 小圆：指向性技能锁定时的「准心」核心
  g.beginPath();
  g.arc(c, c, R * 0.075, 0, TAU);
  g.lineWidth = size * 0.008;
  g.strokeStyle = white + '0.9)';
  g.stroke();
  g.beginPath();
  g.moveTo(c - R * 0.16, c);
  g.lineTo(c - R * 0.09, c);
  g.moveTo(c + R * 0.09, c);
  g.lineTo(c + R * 0.16, c);
  g.moveTo(c, c - R * 0.16);
  g.lineTo(c, c - R * 0.09);
  g.moveTo(c, c + R * 0.09);
  g.lineTo(c, c + R * 0.16);
  g.lineWidth = size * 0.007;
  g.strokeStyle = white + '0.8)';
  g.stroke();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

/**
 * 选中圈：细双环 + 四段弧 + 四颗菱形。
 * 只表达「我锁定了他」，不表达伤害，所以更细、更克制，半径贴合单位体量。
 */
export function createSelectRingTexture(color = 0x5df2ff, { size = 256 } = {}) {
  if (typeof document === 'undefined') return null;
  const key = `select:${color}:${size}`;
  if (texCache.has(key)) return texCache.get(key);
  const cv = makeCanvas(size, size);
  const g = cv.getContext('2d');
  const c = size / 2;
  const R = size * 0.44;
  const base = toCss(color);
  g.clearRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  g.shadowColor = base + '0.9)';
  g.shadowBlur = size * 0.03;
  g.beginPath();
  g.arc(c, c, R, 0, TAU);
  g.lineWidth = size * 0.022;
  g.strokeStyle = base + '0.95)';
  g.stroke();
  g.shadowBlur = 0;
  g.beginPath();
  g.arc(c, c, R * 0.82, 0, TAU);
  g.lineWidth = size * 0.008;
  g.strokeStyle = base + '0.45)';
  g.stroke();
  // 四段弧压在双环之间，断口对齐四个斜角，和右上参考图一致
  for (let i = 0; i < 4; i++) {
    const a0 = i * (TAU / 4) + 0.34;
    g.beginPath();
    g.arc(c, c, R * 0.91, a0, a0 + TAU / 4 - 0.68);
    g.lineWidth = size * 0.026;
    g.strokeStyle = toCss(0xffffff) + '0.7)';
    g.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const a = i * (TAU / 4);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const s = size * 0.016;
    const rd = R * 1.08;
    g.beginPath();
    g.moveTo(c + ca * (rd + s), c + sa * (rd + s));
    g.lineTo(c + ca * rd - sa * s, c + sa * rd + ca * s);
    g.lineTo(c + ca * (rd - s), c + sa * (rd - s));
    g.lineTo(c + ca * rd + sa * s, c + sa * rd - ca * s);
    g.closePath();
    g.fillStyle = base + '0.9)';
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

/**
 * 直线技能光带：中轴导轨 + 两侧收边 + 前方箭头 + 距离刻度。
 * 贴图竖轴 = v，v=0 那一端是技能正前方（箭头朝前），运行时只改 rotation.y 与长宽。
 */
export function createBeamTexture(color = 0x4ef2ff, { w = 256, h = 1024 } = {}) {
  if (typeof document === 'undefined') return null;
  const key = `beam:${color}:${w}:${h}`;
  if (texCache.has(key)) return texCache.get(key);
  const cv = makeCanvas(w, h);
  const g = cv.getContext('2d');
  const base = toCss(color);
  const white = toCss(0xffffff);
  g.clearRect(0, 0, w, h);
  g.globalCompositeOperation = 'lighter';

  // 横向渐变：两侧亮边、中间极淡，避免整块糊住地面
  const grad = g.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, base + '0.85)');
  grad.addColorStop(0.06, base + '0.26)');
  grad.addColorStop(0.5, base + '0.14)');
  grad.addColorStop(0.94, base + '0.26)');
  grad.addColorStop(1, base + '0.85)');
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);

  // 纵轴渐隐：起点淡、前方亮，强化方向感
  const fade = g.createLinearGradient(0, h, 0, 0);
  fade.addColorStop(0, 'rgba(0,0,0,1)');
  fade.addColorStop(1, 'rgba(0,0,0,0.72)');
  g.globalCompositeOperation = 'destination-in';
  g.fillStyle = fade;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'lighter';

  // 两侧导轨
  g.fillStyle = base + '0.95)';
  g.fillRect(w * 0.02, 0, w * 0.012, h);
  g.fillRect(w * 0.968, 0, w * 0.012, h);

  // 中轴虚线
  g.fillStyle = white + '0.30)';
  for (let y = 0; y < h; y += h * 0.06) g.fillRect(w * 0.497, y, w * 0.006, h * 0.028);

  // 距离刻度（两侧向内的短横线）
  g.fillStyle = base + '0.55)';
  for (let i = 1; i < 8; i++) {
    const y = (i / 8) * h;
    g.fillRect(w * 0.02, y, w * 0.09, w * 0.008);
    g.fillRect(w * 0.89, y, w * 0.09, w * 0.008);
  }

  // 前方箭头（画布底部 = v0 = 技能指向端）
  g.fillStyle = base + '0.9)';
  g.shadowColor = base + '0.9)';
  g.shadowBlur = w * 0.08;
  g.beginPath();
  g.moveTo(w * 0.5, h - w * 0.04);
  g.lineTo(w * 0.80, h - w * 0.30);
  g.lineTo(w * 0.58, h - w * 0.27);
  g.lineTo(w * 0.58, h - w * 0.62);
  g.lineTo(w * 0.42, h - w * 0.62);
  g.lineTo(w * 0.42, h - w * 0.27);
  g.lineTo(w * 0.20, h - w * 0.30);
  g.closePath();
  g.fill();
  g.shadowBlur = 0;

  // 两道贯穿箭头的收口线，让「宽度」读得更清楚
  g.strokeStyle = white + '0.35)';
  g.lineWidth = w * 0.008;
  g.beginPath();
  g.moveTo(w * 0.04, w * 0.28);
  g.lineTo(w * 0.96, w * 0.28);
  g.stroke();

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  texCache.set(key, tex);
  return tex;
}

/** 进度弧材质：uProgress 0→1 顺时针点亮，用于地面延迟技能的「读条」。 */
export function createProgressRingMaterial(color = 0x4ef2ff, opacity = 1) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uProgress: { value: 1 },
      uOpacity: { value: opacity },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform vec3 uColor;
      uniform float uProgress;
      uniform float uOpacity;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float band = smoothstep(0.935, 0.955, r) * (1.0 - smoothstep(0.985, 1.0, r));
        float a = atan(p.x, p.y);
        if (a < 0.0) a += 6.28318530718;
        float sweep = step(a, uProgress * 6.28318530718);
        float gap = mod(a - uProgress * 6.28318530718, 6.28318530718);
        float head = smoothstep(0.12, 0.0, min(gap, 6.28318530718 - gap));
        float alpha = band * (sweep * 0.85 + head * 1.2) * uOpacity;
        vec3 rgb = uColor * (1.0 + head * 1.5);
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(rgb, alpha);
      }
    `,
  });
}

/**
 * 瞄准三件套：直线光带 / 地面圆圈 / 锁定双环。
 * 返回的对象保持旧字段名（line / circle / lock），方便 ArenaPvpMode 直接替换。
 */
export function buildAimIndicators(color = 0x4ef2ff) {
  if (typeof document === 'undefined') return null;
  const group = new THREE.Group();

  // 直线：单位平面先放平，运行时 scale=(宽,1,长)
  const lineGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const lineMat = new THREE.MeshBasicMaterial({
    map: createBeamTexture(color),
    transparent: true,
    opacity: 0.9,
    side: THREE.DoubleSide,
    depthWrite: false,
    // 地面是亮雪/浅色石板，Additive 会被地面吃成看不见；用 Normal 让颜色真正「画」在地上
    blending: THREE.NormalBlending,
  });
  const line = new THREE.Mesh(lineGeo, lineMat);
  line.renderOrder = 8;
  line.frustumCulled = false;

  // 地面圈：符文盘 + 满进度弧
  const circle = new THREE.Group();
  const discGeo = new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({
    map: createRuneDiscTexture(color),
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const disc = new THREE.Mesh(discGeo, discMat);
  disc.renderOrder = 7;
  disc.frustumCulled = false;
  const circleRim = new THREE.Mesh(discGeo, createProgressRingMaterial(color, 0.9));
  circleRim.renderOrder = 8;
  circleRim.frustumCulled = false;
  circle.add(disc, circleRim);

  // 锁定：细双环 + 中心十字（指向性技能专用，半径是单位体量）
  const lockTex = createSelectRingTexture(color);
  const lockMat = new THREE.MeshBasicMaterial({
    map: lockTex,
    transparent: true,
    opacity: 1,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const lock = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6).rotateX(-Math.PI / 2), lockMat);
  lock.renderOrder = 9;
  lock.frustumCulled = false;
  lock.visible = false;
  lock.scale.setScalar(0.85);

  for (const o of [line, circle, lock]) {
    o.visible = false;
    group.add(o);
  }
  return { group, line, circle, lock, disc, rim: circleRim, lockMat, mats: [lineMat, discMat, circleRim.material, lockMat] };
}

/** 地面延迟圈：符文盘 + 进度弧，setProgress 由 ArenaPvpMode 每帧推进。 */
export function buildZoneIndicator(color = 0x9b6bff) {
  if (typeof document === 'undefined') return null;
  const group = new THREE.Group();
  group.visible = false;
  const geo = new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({
    map: createRuneDiscTexture(color),
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const disc = new THREE.Mesh(geo, discMat);
  disc.renderOrder = 7;
  disc.frustumCulled = false;
  const rimMat = createProgressRingMaterial(color, 1);
  const rim = new THREE.Mesh(geo, rimMat);
  rim.renderOrder = 8;
  rim.frustumCulled = false;
  group.add(disc, rim);
  return {
    group,
    disc,
    rim,
    setProgress(k) { rimMat.uniforms.uProgress.value = Math.max(0, Math.min(1, k)); },
    setOpacity(k) { discMat.opacity = 0.45 + 0.5 * k; },
    dispose() {
      group.parent?.remove?.(group);
      geo.dispose();
      discMat.dispose();
      rimMat.dispose();
    },
  };
}

/** 选中圈：右键点单位后脚下的细双环（青蓝），不再是粗红圈。 */
export function buildSelectRing(color = 0x5df2ff) {
  if (typeof document === 'undefined') return null;
  const mat = new THREE.MeshBasicMaterial({
    map: createSelectRingTexture(color),
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), mat);
  ring.renderOrder = 9;
  ring.frustumCulled = false;
  ring.scale.setScalar(0.7);
  return ring;
}

/**
 * 施法范围边界：以角色为圆心、半径 = 技能射程的细环。
 * 参考图里那圈「能打多远」的大圆；落点圈在圈内跟随鼠标，出圈才变暗。
 */
export function buildRangeRing(color = 0x4ef2ff, opacity = 0.55) {
  if (typeof document === 'undefined') return null;
  const geo = new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2);
  const mat = createProgressRingMaterial(color, opacity);
  mat.uniforms.uProgress.value = 1;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * 敌方危险区域（塔射程 / 敌方地面技）：同一套符文阵，但用暖红配色。
 * 只保留「红 = 危险」的语义，不用扁平的纯红圆盘。
 */
export function buildDangerArea(color = 0xff5a3c) {
  if (typeof document === 'undefined') return null;
  const group = new THREE.Group();
  const geo = new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2);
  const discMat = new THREE.MeshBasicMaterial({
    map: createRuneDiscTexture(color, { ticks: 32 }),
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const disc = new THREE.Mesh(geo, discMat);
  disc.renderOrder = 5;
  disc.frustumCulled = false;
  const rimMat = createProgressRingMaterial(color, 1);
  const rim = new THREE.Mesh(geo, rimMat);
  rim.renderOrder = 6;
  rim.frustumCulled = false;
  group.add(disc, rim);
  return {
    group,
    disc,
    rim,
    mats: [
      { m: discMat, base: 0.35 },
      { m: rimMat, base: 1 },
    ],
    dispose() {
      geo.dispose();
      discMat.dispose();
      rimMat.dispose();
    },
  };
}
