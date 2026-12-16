import * as THREE from 'three';
import { createGLTFLoader } from './gltfLoader.js';
import { cloneProp } from './propLoader.js';

const SPOT_COLORS = [0xff5a4d, 0x4fc3ff, 0xffd166, 0x8affc1];

// 全局 shadowMap 原始状态：多座舞台连续颁奖（换一批领奖者时重建）时，
// 第二座舞台不能把第一座已经打开的 shadowMap 误记成"原始值"，否则最后
// 一座 dispose 后 shadowMap 永远留在 true。用引用计数保证只记录一次。
let SHADOW_REF = 0;
let SHADOW_ORIGINAL = null;

/** 成绩秒数 → 1:23.4 */
function fmtTime(sec) {
  if (sec == null || !Number.isFinite(Number(sec))) return '—';
  const v = Number(sec);
  const m = Math.floor(v / 60);
  return `${m}:${(v - m * 60).toFixed(1).padStart(4, '0')}`;
}

export class PodiumStage {
  constructor(opts = {}) {
    this.renderer = opts.renderer || null;
    this.entries = opts.entries || [];
    this.teamMode = !!opts.teamMode;
    this.group = new THREE.Group();
    this.group.name = 'PodiumStage';
    this.time = 0;
    this.disposed = false;
    this.trophy = null;

    this._lights = [];
    this._buildLights();
    const cv = document.createElement('canvas');
    cv.width = 1024;
    cv.height = 256;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false;
    this._led = { ctx: cv.getContext('2d'), tex, lastKey: null };
    this._drawLed();
    this.ready = createGLTFLoader().loadAsync('/models/wave_gp.glb').then(async ({ scene }) => {
      this.model = scene;
      if (this.disposed) return this._freeModel();
      const display = scene.getObjectByName('Display');
      display.material.map = tex;
      display.material.needsUpdate = true;
      this._selectStage();
      this.group.add(scene);
    // 冠军奖杯：混元3D 静态道具，按高度归一化到 3.2m，摆在冠军身后、LED 屏前方。
    // 注意 Game.showPodium 换场时会 traverse podiumGroup 并 dispose 所有 mesh，
    // 所以这里必须给奖杯克隆独立几何/材质，不能沿用 propLoader 的共享资源。
    try {
      const trophy = await cloneProp('/models/props/podium_trophy.glb', 3.2, { by: 'height' });
      if (this.disposed) return;
      trophy.name = 'PodiumTrophy';
      trophy.position.set(0, 1.0, 2.55);
      trophy.rotation.y = Math.PI;
      trophy.traverse((o) => {
        if (!o.isMesh || !o.material) return;
        o.geometry = o.geometry.clone();
        o.material = Array.isArray(o.material)
          ? o.material.map((m) => m.clone())
          : o.material.clone();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) { m.side = THREE.DoubleSide; m.needsUpdate = true; }
      });
      this.group.add(trophy);
      this.trophy = trophy;
    } catch (err) {
      console.warn('[PodiumStage] 奖杯加载失败，沿用无奖杯舞台', err);
    }
    }).catch(err => console.error('领奖台加载失败', err));

    // 临时开启真实阴影：第一次进舞台记录原状态并检查引用计数，
    // 重建舞台时不覆盖原始值；最后一座 dispose 才恢复。
    if (this.renderer) {
      if (SHADOW_REF === 0) {
        SHADOW_ORIGINAL = {
          enabled: this.renderer.shadowMap.enabled,
          type: this.renderer.shadowMap.type,
          autoUpdate: this.renderer.shadowMap.autoUpdate,
        };
      }
      SHADOW_REF++;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.shadowMap.autoUpdate = true;
    }
  }

  _selectStage() {
    if (!this.model) return;
    this.model.getObjectByName('Team').visible = this.teamMode;
    this.model.getObjectByName('Solo').visible = !this.teamMode;
  }

  _freeModel() {
    const materials = new Set();
    this.model.traverse(obj => {
      if (!obj.isMesh) return;
      obj.geometry.dispose();
      materials.add(obj.material);
    });
    for (const m of materials) {
      if (m.map !== this._led.tex) m.map?.dispose();
      m.dispose();
    }
    this.model = null;
  }

  _drawLed() {
    const led = this._led;
    if (!led) return;
    const key = this.entries.map((e) => `${e.name}|${e.time || ''}`).join(',') + `|${this.teamMode}`;
    if (key === led.lastKey) return;
    led.lastKey = key;
    const { ctx, tex } = led;
    // 绘制坐标按 1024×256 基准
    const W = 1024, H = 256;
    ctx.fillStyle = '#07101c';
    ctx.fillRect(0, 0, W, H);
    // 扫描线纹理
    ctx.fillStyle = 'rgba(91,224,255,0.06)';
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 2);
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#5be0ff';
    ctx.shadowBlur = 16;
    if (this.teamMode) {
      ctx.fillStyle = '#f0bf43';
      ctx.font = 'bold 92px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('狂澜竞渡 · 冠军队伍', W / 2, 62);
      const names = this.entries.map((e) => e.name || '选手').slice(0, 4).join('  ');
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 64px "Microsoft YaHei", sans-serif';
      ctx.fillText(names, W / 2, 165);
    } else {
      const labels = ['冠军', '亚军', '季军'];
      const colors = ['#ffd166', '#d8e6f2', '#e0a070'];
      // 名次在 LED 屏上的列位：冠军居中、亚军在右、季军在左（与三维领奖台一致）。
      // entries 按名次排序（0=冠军/1=亚军/2=季军），屏幕三列索引 0/1/2 从左到右。
      const ledSlot = [1, 2, 0];
      this.entries.slice(0, 3).forEach((e, i) => {
        const x = (ledSlot[i] + 0.5) * W / 3;
        ctx.textAlign = 'center';
        ctx.fillStyle = colors[i];
        ctx.font = 'bold 52px "Microsoft YaHei", sans-serif';
        ctx.fillText(labels[i], x, 58);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 56px "Microsoft YaHei", sans-serif';
        ctx.fillText(String(e.name || '选手').slice(0, 8), x, 132);
        ctx.fillStyle = '#5be0ff';
        ctx.font = '40px "Microsoft YaHei", sans-serif';
        ctx.fillText(fmtTime(e.time), x, 205);
      });
    }
    ctx.shadowBlur = 0;
    tex.needsUpdate = true;
  }

  _buildLights() {
    const g = this.group;
    // 精简：2 盏旋转聚光灯（左右各一），阴影贴图 256，贴图二轮压缩后
    // 中位帧耗时 11.5ms、重建 10.2ms。曾试预置灯光到 scene 想消除重编译尖峰，
    // 实测比赛 baseline 从 3.5ms 涨到 9.3ms（全程多算 3 盏灯）反而更亏，已回退。
    const positions = [
      { x: -7, y: 11.5, z: 4.5, color: SPOT_COLORS[0] },
      { x: 7, y: 11.5, z: 4.5, color: SPOT_COLORS[1] },
    ];
    positions.forEach((p, i) => {
      const light = new THREE.SpotLight(p.color, 150, 34, Math.PI / 5, 0.5, 1.3);
      light.position.set(p.x, p.y, p.z);
      light.castShadow = true;
      light.shadow.mapSize.set(256, 256);
      light.shadow.camera.near = 1;
      light.shadow.camera.far = 30;
      light.shadow.bias = -0.0006;
      const target = new THREE.Object3D();
      target.position.set(i ? 3 : -3, 1.5, -1);
      g.add(target);
      light.target = target;
      g.add(light);
      this._lights.push({ light, target, phase: i * Math.PI, radius: 5.5 });
    });
    // 环境补光：保证暗部不死黑（不投影，开销可忽略）
    const fill = new THREE.PointLight(0x8fc8ff, 34, 26, 1.7);
    fill.position.set(0, 8, -6);
    g.add(fill);
    this._lights.push({ light: fill, target: null });

  }

  update(dt = 0) {
    if (this.disposed) return;
    this.time += dt;
    const t = this.time;

    // 聚光灯扫射
    this._lights.forEach((l, i) => {
      if (!l.target) return;
      if (l.phase === undefined) return;
      const a = t * 0.7 + l.phase;
      l.target.position.x = Math.sin(a) * l.radius;
      l.target.position.z = -1 + Math.cos(a * 0.8) * 3;
      l.light.intensity = 140 + Math.sin(t * 2 + i) * 40;
    });
    if (this.trophy) {
      this.trophy.rotation.y = Math.PI + Math.sin(t * 0.55) * 0.32;
      this.trophy.position.y = 1.0 + Math.sin(t * 1.6) * 0.06;
    }

  }

  /** 更新 LED 屏成绩（领奖者名单变化时调用） */
  setEntries(entries, teamMode) {
    this.entries = entries || [];
    if (teamMode !== undefined) this.teamMode = !!teamMode;
    this._selectStage();
    this._drawLed();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    // 恢复 shadowMap 原状态（最后一座舞台退出时才恢复）
    if (this.renderer) {
      SHADOW_REF = Math.max(0, SHADOW_REF - 1);
      if (SHADOW_REF === 0 && SHADOW_ORIGINAL) {
        this.renderer.shadowMap.enabled = SHADOW_ORIGINAL.enabled;
        this.renderer.shadowMap.type = SHADOW_ORIGINAL.type;
        this.renderer.shadowMap.autoUpdate = SHADOW_ORIGINAL.autoUpdate;
        SHADOW_ORIGINAL = null;
      }
    }
    if (this.group.parent) this.group.parent.remove(this.group);
    if (this.model) this._freeModel();
    this.trophy = null;
    this._led.tex.dispose();
    for (const {light} of this._lights) light.dispose?.();
    this._lights.length = 0;
    this.group.clear();
  }
}
