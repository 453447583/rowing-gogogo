import * as THREE from 'three';

/**
 * 下车角色的过量治疗护盾（纯 Three.js 程序化视觉，2026-12-10）。
 *
 * 用户口径：不要道具赛那颗 Barrior03「反磁护盾」，要一颗精致、会流动的绿色护罩，
 * 有波纹和上升蒸汽、看起来“高贵”。所以这里不再调 Effekseer，全部用 shader + 粒子：
 *  - 内层球壳：Fresnel 边缘光 + 竖向流动波纹 + 细网格；
 *  - 外层光晕：更大的球壳，只保留边缘柔光；
 *  - 上升蒸汽：柔和贴图粒子，摇摆上升、淡入淡出；
 *  - 吸收脉冲：球壳快速扩张淡出。
 * 2026-12-13 用户口径：地面绿色法阵环 / 绕球弧环 / 地面冲击环已删除，
 * 只保留罩住角色的球形膜（含蒸汽与脚底接触阴影）。
 *
 * 只做表现：护盾值 / 吸收仍由 BossMode 的 #grantShield / #absorbShield 结算。
 */

let steamTexture = null;
/** 柔边圆点贴图（加色混合的蒸汽粒子用），全局缓存，不随实例销毁。 */
function getSteamTexture() {
  if (steamTexture) return steamTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.65, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  ctx.fill();
  steamTexture = new THREE.CanvasTexture(canvas);
  steamTexture.colorSpace = THREE.SRGBColorSpace;
  return steamTexture;
}

let shadowTexture = null;
/** 柔边径向阴影贴图（黑色渐变，铺在脚底做接触阴影），全局缓存。 */
function getShadowTexture() {
  if (shadowTexture) return shadowTexture;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(0,0,0,0.5)');
  g.addColorStop(0.5, 'rgba(0,0,0,0.2)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  shadowTexture = new THREE.CanvasTexture(canvas);
  return shadowTexture;
}

const SHELL_VERT = /* glsl */`
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vLocal;
varying vec2 vUv;
void main() {
  vUv = uv;
  vLocal = position;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SHELL_FRAG = /* glsl */`
uniform float uTime;
uniform float uFlash;
uniform float uOpacity;
uniform vec3 uColor;
uniform vec3 uAccent;
varying vec3 vNormalW;
varying vec3 vViewDir;
varying vec3 vLocal;
varying vec2 vUv;
void main() {
  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(vViewDir);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  // Fresnel：正对镜头仍保留一点膜色，边缘更亮，整颗球有通透感但不至于看不见
  float fres = pow(1.0 - ndv, 2.1);

  // 体积阴影：固定左上方光源，背光面压暗，球体有明暗不再整颗发白
  vec3 L = normalize(vec3(0.42, 0.72, 0.35));
  float lambert = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  float shade = mix(0.46, 1.0, lambert);
  // 内部再压暗一层，正对镜头的中心区域不会糊住角色轮廓
  shade *= mix(0.82, 1.0, fres);

  // 竖向流动细纹：缓缓上升的淡蒸汽帘
  float ripple = sin(vLocal.y * 13.0 - uTime * 2.3 + sin(vLocal.x * 6.0 + uTime * 0.7) * 1.0);
  ripple = smoothstep(0.58, 1.0, ripple * 0.5 + 0.5);

  // 同心扩散波纹：能量环沿球面向上浮动，像水面涟漪
  float wave = sin(vLocal.y * 17.0 - uTime * 2.6);
  wave = smoothstep(0.70, 1.0, wave * 0.5 + 0.5);

  // 细密网格：经纬织纹，近看有能量布料的质感
  vec2 guv = vec2(vUv.x * 26.0, vUv.y * 18.0);
  guv.x += mod(floor(guv.y), 2.0) * 0.5;
  vec2 gf = abs(fract(guv) - 0.5);
  float grid = smoothstep(0.42, 0.5, max(gf.x, gf.y)) * 0.32;

  float alpha = fres * 0.46 + wave * 0.13 + ripple * 0.05 + grid * 0.045 + uFlash * 0.3;
  alpha *= mix(0.68, 1.0, fres);
  vec3 col = mix(uColor, uAccent, fres * 0.6) * shade;
  col += uFlash * 0.14;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.7) * uOpacity);
}
`;

const STEAM_COUNT = 46;

export class HeroShield {
  /**
   * @param {THREE.Scene} scene
   * @param {{color?:number, accent?:number, radius?:number}} opts
   * radius 默认 1.8：是旧版 1.2 的 1.5 倍，球心与半径同步放大，
   * 罩体从脚底一直包到 3.6m 高，能把角色模型和举起的武器一起罩住。
   */
  constructor(scene, { color = 0x2fcf85, radius = 1.8, accent = 0xb9ffd6 } = {}) {
    this.scene = scene;
    this.color = new THREE.Color(color);
    this.accent = new THREE.Color(accent);
    this.radius = radius;
    this.time = 0;
    this.flash = 0;
    this.follow = null;
    this.uniformsList = [];
    this.group = new THREE.Group();
    this.group.name = 'hero-shield';
    this.group.renderOrder = 6;

    // 内层实体膜 + 外层柔光
    this.group.add(this.#makeShell(1, 1));
    this.group.add(this.#makeShell(1.09, 0.5));

    // 2026-12-13 用户口径：护盾只保留「罩住角色的球形膜」，
    // 地上那圈绿色法阵环和绕球旋转的三道弧形光环全部删除（用户截图里标红的部分）。

    // 脚底接触阴影：让护罩贴地，不会像悬空的亮球
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(radius * 1.8, radius * 1.8),
      new THREE.MeshBasicMaterial({
        map: getShadowTexture(),
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.012;
    this.group.add(this.shadow);

    // 上升蒸汽
    this.steamGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(STEAM_COUNT * 3);
    const colors = new Float32Array(STEAM_COUNT * 3);
    this.parts = [];
    for (let i = 0; i < STEAM_COUNT; i++) {
      this.parts.push({
        a: Math.random() * Math.PI * 2,
        r: 0.3 + Math.random() * 0.78,
        y: Math.random() * radius * 1.9,
        vy: 0.32 + Math.random() * 0.55,
        spin: (Math.random() - 0.5) * 1.5,
        wob: Math.random() * Math.PI * 2,
      });
      const c = this.color.clone().lerp(this.accent, 0.1 + Math.random() * 0.45);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    this.steamGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.steamGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.steam = new THREE.Points(this.steamGeo, new THREE.PointsMaterial({
      size: 0.16,
      map: getSteamTexture(),
      vertexColors: true,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    }));
    this.steam.frustumCulled = false;
    this.group.add(this.steam);

    // 吸收脉冲：只留球壳快速扩张淡出，地面冲击环已按用户口径删除
    this.rippleGeo = new THREE.SphereGeometry(1, 20, 14);
    this.ripples = [];
    for (let i = 0; i < 3; i++) {
      const shell = new THREE.Mesh(this.rippleGeo, new THREE.MeshBasicMaterial({
        color: new THREE.Color(0x8dffc0),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      shell.position.y = radius;
      shell.visible = false;
      this.group.add(shell);
      this.ripples.push({ shell, t: 1, life: 0.55 });
    }
    this._rippleCursor = 0;

    scene?.add(this.group);
  }

  /** 一层球壳：内层实膜 / 外层柔光，参数是缩放与整体不透明度。 */
  #makeShell(scale, opacity) {
    const uniforms = {
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uOpacity: { value: opacity },
      uColor: { value: this.color.clone() },
      uAccent: { value: this.accent.clone() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: SHELL_VERT,
      fragmentShader: SHELL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(this.radius * scale, 40, 28), mat);
    mesh.position.y = this.radius;
    this.uniformsList.push(uniforms);
    return mesh;
  }

  /** 每帧跟随的目标（返回脚底世界坐标）。 */
  setFollow(fn) {
    this.follow = fn;
  }

  /** 吸收一次伤害：整体闪一下 + 放一层扩张波纹。strength 0~1.4。 */
  pulse(strength = 1) {
    this.flash = Math.min(1.5, this.flash + 0.75 * Math.max(0.4, strength));
    const r = this.ripples[this._rippleCursor % this.ripples.length];
    this._rippleCursor += 1;
    r.t = 0;
    r.shell.visible = true;
  }

  update(dt) {
    this.time += dt;
    if (this.follow) {
      const p = this.follow();
      if (p) this.group.position.set(p.x, p.y, p.z);
    }
    this.flash = Math.max(0, this.flash - dt * 3.4);
    for (const u of this.uniformsList) {
      u.uTime.value = this.time;
      u.uFlash.value = this.flash;
    }
    if (this.shadow) {
      this.shadow.material.opacity = 0.26 + 0.04 * Math.sin(this.time * 2.4);
    }
    // 蒸汽：上升 + 绕中心缓慢旋转 + 左右摇摆
    const attr = this.steamGeo.attributes.position;
    for (let i = 0; i < this.parts.length; i++) {
      const s = this.parts[i];
      s.y += s.vy * dt;
      s.a += s.spin * dt;
      if (s.y > this.radius * 2.05) {
        s.y = 0.04;
        s.r = 0.3 + Math.random() * 0.78;
        s.a = Math.random() * Math.PI * 2;
      }
      const wob = Math.sin(this.time * 2.1 + s.wob + s.y * 1.7) * 0.05;
      attr.setXYZ(
        i,
        Math.cos(s.a) * s.r + wob,
        s.y,
        Math.sin(s.a) * s.r + wob,
      );
    }
    attr.needsUpdate = true;
    // 吸收脉冲
    for (const r of this.ripples) {
      if (r.t >= r.life) {
        r.shell.visible = false;
        continue;
      }
      r.t += dt;
      const k = Math.min(1, r.t / r.life);
      r.shell.scale.setScalar(this.radius * (1.02 + k * 0.62));
      r.shell.position.y = this.radius;
      r.shell.material.opacity = (1 - k) * 0.26;
    }
  }

  dispose() {
    this.group.removeFromParent();
    const geos = new Set();
    const mats = new Set();
    this.group.traverse((o) => {
      if (o.geometry) geos.add(o.geometry);
      if (o.material) mats.add(o.material);
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    this.group.clear();
    this.uniformsList.length = 0;
    this.ripples.length = 0;
  }
}
