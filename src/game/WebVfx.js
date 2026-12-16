// 00GameDevs VFX（Three.js 模块）轻量宿主。
//
// 设计口径：
// - 只做视觉层：把外部 createVFX() 的 group 挂进场景，每帧 update(dt)，到期 stop/dispose。
// - 不碰 Effekseer / PostFx / 联机消息；Game.#frame 里跟在 fx.update(dt) 后面调用。
// - 模块按需动态 import：竞速/道具赛不加载，只有玲珑进 BOSS 战或上领奖台才下载。
// - 授权与校验见 src/assets/vfx/LICENSE.md / metadata.json（MIT，禁止改署名）。
import * as THREE from 'three';

const IMPORTS = {
  healing: () => import('../assets/vfx/healing-field.js'),
  verdant: () => import('../assets/vfx/verdant-restoration.js'),
  thorn: () => import('../assets/vfx/thorn-crown.js'),
  halo: () => import('../assets/vfx/radiant-beam.js'),
  relic: () => import('../assets/vfx/sacred-relic-descent.js'),
  bloom: () => import('../assets/vfx/revival-bloom.js'),
  aegis: () => import('../assets/vfx/aegis-weave.js'),
  fireworks: () => import('../assets/vfx/fireworks-bloom.js'),
};

/** 圣遗物特效自带的金字塔是占位体，换成与玲珑主题一致的小法晶。 */
function createRelicCrystal() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: 0x8ff2c8, transparent: true, opacity: 0.92,
  });
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), mat);
  gem.position.y = 0.55;
  g.add(gem);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.7, 0.045, 6, 24),
    new THREE.MeshBasicMaterial({ color: 0x6ff0b8, transparent: true, opacity: 0.8 }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.18;
  g.add(ring);
  return g;
}

function disposeObject(obj) {
  if (!obj) return;
  obj.traverse?.((o) => {
    o.geometry?.dispose?.();
    if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose?.());
    else o.material?.dispose?.();
  });
}

export class WebVfx {
  constructor(scene) {
    this.scene = scene;
    this.instances = [];
    this.cache = new Map();
    this.failed = new Set();
    this.disposed = false;
  }

  #load(id) {
    if (this.failed.has(id)) return Promise.resolve(null);
    if (this.cache.has(id)) return this.cache.get(id);
    const importer = IMPORTS[id];
    if (!importer) return Promise.resolve(null);
    const p = importer().catch((err) => {
      this.failed.add(id);
      console.warn('[webVfx] 模块加载失败:', id, err?.message || err);
      return null;
    });
    this.cache.set(id, p);
    return p;
  }

  /**
   * 生成一发特效（异步加载，加载完自动挂进场景）。
   * @param {string} id IMPORTS 的 key
   * @param {object} opts
   *   x/y/z        初始世界坐标
   *   follow       () => {x,y,z}，每帧跟随（治疗挂在队友身上）
   *   endpoints    () => {from:{x,y,z}, to:{x,y,z}}，光束类每帧重设端点
   *   ttl          秒；到点调用 stop() 开始淡出，0 表示等素材自然结束
   *   options      传给 createVFX 的参数（color 用 #RRGGBB）
   *   relic        true 时把金字塔占位体换成绿色法晶
   */
  spawn(id, opts = {}) {
    if (this.disposed || !this.scene) return null;
    this.#load(id).then((mod) => {
      if (!mod || this.disposed) return;
      let fx;
      try {
        fx = mod.default({ ...(mod.defaultOptions || {}), ...(opts.options || {}) });
      } catch (err) {
        console.warn('[webVfx] 创建失败:', id, err?.message || err);
        return;
      }
      const group = fx?.group;
      if (!group) return;
      const p = opts.follow ? opts.follow() : opts;
      group.position.set(Number(p?.x) || 0, Number(p?.y) || 0, Number(p?.z) || 0);
      let custom = null;
      try {
        if (opts.relic && typeof fx.setObject === 'function') {
          custom = createRelicCrystal();
          fx.setObject(custom, { height: 2.4 });
        }
        if (opts.endpoints && typeof fx.setEndpoints === 'function') {
          const e = opts.endpoints();
          fx.setEndpoints(
            new THREE.Vector3(e.from.x, e.from.y, e.from.z),
            new THREE.Vector3(e.to.x, e.to.y, e.to.z),
          );
        }
      } catch (err) {
        console.warn('[webVfx] 初始化失败:', id, err?.message || err);
      }
      if (Number(opts.delay) > 0) group.visible = false;
      this.scene.add(group);
      this.instances.push({
        id, fx, group, follow: opts.follow || null, endpoints: opts.endpoints || null,
        ttl: Number(opts.ttl) || 0, delay: Number(opts.delay) || 0,
        age: 0, stopping: false, stopAge: 0, custom,
      });
    });
    return id;
  }

  update(dt) {
    if (this.disposed || !this.instances.length) return;
    const step = Math.min(Math.max(Number(dt) || 0, 0), 0.1);
    for (let i = this.instances.length - 1; i >= 0; i--) {
      const a = this.instances[i];
      const fx = a.fx;
      try {
        if (a.delay > 0) {
          a.delay -= step;
          if (a.delay > 0) continue;
          a.group.visible = true;
          a.fx.reset?.();
        }
        if (a.follow) {
          const p = a.follow();
          if (p) a.group.position.set(p.x || 0, p.y || 0, p.z || 0);
        }
        if (a.endpoints && typeof fx.setEndpoints === 'function') {
          const e = a.endpoints();
          if (e?.from && e?.to) {
            fx.setEndpoints(
              new THREE.Vector3(e.from.x, e.from.y, e.from.z),
              new THREE.Vector3(e.to.x, e.to.y, e.to.z),
            );
          }
        }
        if (a.ttl > 0) {
          a.age += step;
          if (a.age >= a.ttl && !a.stopping) {
            fx.stop?.();
            a.stopping = true;
          }
          if (a.stopping) a.stopAge += step;
        }
        fx.update?.(step);
        const done = fx.finished === true || (a.stopping && a.stopAge > 1.2);
        if (done) {
          this.#disposeInstance(a);
          this.instances.splice(i, 1);
        }
      } catch (err) {
        console.warn('[webVfx] 更新失败，已移除:', a.id, err?.message || err);
        this.#disposeInstance(a);
        this.instances.splice(i, 1);
      }
    }
  }

  #disposeInstance(a) {
    try { a.fx?.dispose?.(); } catch { /* 已释放 */ }
    if (a.group?.parent) a.group.parent.remove(a.group);
    disposeObject(a.custom);
  }

  /** 只清掉某一种特效（颁奖台离场时不要误伤同场景的其它演出）。 */
  clearId(id) {
    for (let i = this.instances.length - 1; i >= 0; i--) {
      if (this.instances[i].id !== id) continue;
      this.#disposeInstance(this.instances[i]);
      this.instances.splice(i, 1);
    }
  }

  clear() {
    for (const a of this.instances) this.#disposeInstance(a);
    this.instances = [];
  }

  dispose() {
    this.clear();
    this.disposed = true;
    this.cache.clear();
  }
}
