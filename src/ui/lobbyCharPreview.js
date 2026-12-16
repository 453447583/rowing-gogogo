// 大厅「出赛配置」抽屉里的角色 3D 预览：循环播放该角色的选中庆祝动作。
// 女角色用 choose_success 庆祝舞，男角色用 Jump（张臂跳跃），见 characters.js#victory。
import * as THREE from 'three';
import { CharacterRig } from '../game/CharacterRig.js';
import { DEFAULT_CHARACTER_ID, getCharacter } from '../data/characters.js';
import { SHOP_MAP } from '../data/shop.js';

export class LobbyCharPreview {
  constructor() {
    this._stage = null;
    this._renderer = null;
    this._scene = null;
    this._camera = null;
    this._rig = null;
    this._raf = 0;
    this._last = 0;
    this._characterId = null;
    // 商城「登场姿势」key（'' = 角色默认庆祝动作）
    this._poseKey = '';
  }

  mount(stage, dock = false) {
    if (!stage) return;
    if (this._stage === stage && this._renderer) { this.resume(); return; }
    this.dispose();
    this.dock = dock;
    this._stage = stage;
    try {
      // 和选艇涂装预览同宽（16:9），说明文字移到预览框下方
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 180;
      stage.appendChild(canvas);
      const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(dock ? 336 : 320, dock ? 480 : 180, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a8f, 2.4));
      const dl = new THREE.DirectionalLight(0xffffff, 2.2);
      dl.position.set(2, 3, 3);
      scene.add(dl);
      if (dock) {
        const fill = new THREE.DirectionalLight(0xffeee0, 1.15);
        fill.position.set(-2, -1, 4);
        scene.add(fill);
      }
      const camera = new THREE.PerspectiveCamera(34, dock ? 0.7 : 320 / 180, 0.01, 50);
      camera.position.set(0, 0.95, 2.75);
      camera.lookAt(0, 0.62, 0);
      this._renderer = renderer;
      this._scene = scene;
      this._camera = camera;
      this._characterId = null;
      this.setCharacter(DEFAULT_CHARACTER_ID);
      this.resume();
    } catch (err) {
      // 没有 WebGL / 模型加载失败时不能挡住大厅操作
      console.warn('[角色预览] 不可用:', err?.message || err);
      this.dispose();
    }
  }

  /**
   * 把已经建好的预览搬到一个新容器（商城右侧每次重绘都会换 DOM）。
   * 直接复用现有 canvas / renderer，避免反复创建 WebGL 上下文。
   */
  attachStage(stage) {
    if (!stage) return;
    if (!this._renderer) { this.mount(stage); return; }
    if (this._stage === stage) { this.resume(); return; }
    this._stage = stage;
    stage.appendChild(this._renderer.domElement);
    this.resume();
  }

  setCharacter(id) {
    if (!getCharacter(id) || id === this._characterId || !this._scene) return;
    this._rig?.dispose();
    const rig = new CharacterRig({ scene: this._scene, characterId: id, slot: this.dock ? 'lobby' : 'charPreview', autoAdd: true });
    this._rig = rig;
    rig.load().then(() => {
      // 男角色在小窗里显大，按角色配置单独缩放；赛场坐姿不受影响。
      if (this._rig === rig && rig.root) rig.root.scale.setScalar(rig.def.previewScale || 1);
      if (this._rig === rig) this.#applyPose(rig, id);
    });
    this._characterId = id;
  }

  /** 商城「登场姿势」：换成装备的动作；没有对应动作就回落到角色默认庆祝 */
  setPose(key) {
    this._poseKey = key || '';
    if (this._rig && this._characterId) this.#applyPose(this._rig, this._characterId);
  }

  #applyPose(rig, id) {
    if (this.dock) {
      rig.basePose = 'standStill';
      rig.play('standStill', { fade: 0 });
      return;
    }
    const item = SHOP_MAP[this._poseKey];
    let key = item?.type === 'pose' ? item.clips?.[id] : '';
    // 动作槽缺这个 clip 时不要交给 play() 的招式兜底，直接用角色自己的庆祝动作
    if (!key || !rig.actions?.has(key)) key = rig.def.victory || 'victory';
    if (!rig.actions?.has(key) || rig.basePose === key) return;
    rig.basePose = key;
    rig.play(key, { loop: true, fade: 0.25 });
  }

  greet() {
    if (this._rig?.loaded) this._rig.play('victory', { once: true, fade: 0.15 });
  }

  resume() {
    if (this._raf || !this._renderer) return;
    const loop = () => {
      this._raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - (this._last || now)) / 1000);
      this._last = now;
      if (this.dock && this._rig?.root) {
        const root = this._rig.root;
        root.rotation.y = 0.18 + 0.09 * Math.sin(now * .0016);
        root.scale.y = 1 + .009 * Math.sin(now * .003);
      }
      this._rig?.update(dt);
      const canvas = this._renderer?.domElement;
      if (canvas?.closest('[data-ws="posestage"]')) {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (w && h && (this._shopWidth !== w || this._shopHeight !== h || this._camera.aspect !== w / h)) {
          this._shopWidth = w;
          this._shopHeight = h;
          this._renderer.setSize(w, h, false);
          this._camera.aspect = w / h;
          this._camera.updateProjectionMatrix();
        }
      }
      this._renderer?.render(this._scene, this._camera);
    };
    loop();
  }

  pause() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._last = 0;
  }

  dispose() {
    this.pause();
    this._rig?.dispose();
    this._rig = null;
    this._renderer?.dispose();
    this._renderer = null;
    this._scene = null;
    this._camera = null;
    this._characterId = null;
    if (this._stage) this._stage.innerHTML = '';
    this._stage = null;
  }
}
