// 商城「试穿」右侧的挂件 / 随船宠物 3D 预览。
// 模型与游戏内共用同一份 GLB（Boat.js 的 ORNAMENT_GLB）：
//   · GLB 里有动画片段（骨骼动作）时自动循环第一段；
//   · 没有动画片段时保持静态姿势，后续补动画不需要改这里。
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { loadModel } from './BoatShowcase.js';
import { measureModelBox } from '../game/modelBounds.js';
import { ORNAMENT_GLB, ORNAMENT_ROT_Y } from '../game/Boat.js';
import { SHOP_MAP } from '../data/shop.js';

// 预览里统一展示高度（世界单位），各挂件按自身比例缩放，避免法杖顶穿、猫咪太小
const PREVIEW_HEIGHT = 1.5;
export class OrnamentPreview {
  constructor() {
    this._stage = null;
    this._renderer = null;
    this._scene = null;
    this._camera = null;
    this._model = null;
    this._mixer = null;
    this._key = '';
    this._token = null;
    this._raf = 0;
    this._last = 0;

    this._yaw = 0;
    this._pitch = 0;
  }

  /** 把预览画布挂到新的容器（商城每次重绘都会换 DOM，复用同一个 WebGL 上下文） */
  attachStage(stage) {
    if (!stage) return;
    if (!this._renderer) { this.mount(stage); return; }
    if (this._stage !== stage) {
      this._stage = stage;
      stage.appendChild(this._renderer.domElement);
    }
    this.resume();
  }

  mount(stage) {
    if (!stage) return;
    this.dispose();
    this._stage = stage;
    try {
      const canvas = document.createElement('canvas');
      canvas.title = '拖动旋转 · 双击复位';
      canvas.addEventListener('pointerdown', e => {
        if (!e.isPrimary || e.button !== 0) return;
        canvas.setPointerCapture(e.pointerId);
        this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: this._yaw, pitch: this._pitch };
      });
      canvas.addEventListener('pointermove', e => {
        const d = this._drag;
        if (d?.id !== e.pointerId) return;
        this._yaw = d.yaw + (e.clientX - d.x) * 2 * Math.PI / canvas.clientWidth;
        this._pitch = THREE.MathUtils.clamp(d.pitch + (e.clientY - d.y) * 0.012, -1.1, 1.1);
      });
      canvas.addEventListener('lostpointercapture', () => { this._drag = null; });
      canvas.addEventListener('dblclick', () => { this._yaw = this._pitch = 0; });
      stage.appendChild(canvas);

      const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this._width = this._height = 0;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a8f, 2.3));
      const key = new THREE.DirectionalLight(0xffffff, 2.1);
      key.position.set(2, 3, 3);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0x88aaff, 0.9);
      rim.position.set(-3, 2, -2);
      scene.add(rim);

      const camera = new THREE.PerspectiveCamera(32, 1, 0.01, 50);
      camera.position.set(0, 1.0, 3.35);
      camera.lookAt(0, 0.72, 0);

      this._renderer = renderer;
      this._scene = scene;
      this._camera = camera;
      this._key = '';
      this.resume();
    } catch (err) {
      // 没有 WebGL 时不能挡住商城操作
      console.warn('[挂件预览] 不可用:', err?.message || err);
      this.dispose();
    }
  }

  /** 切换当前试穿 / 预览的挂件（商品 key，例如 orn_cherry / pet_cat） */
  setOrnament(key) {
    if (!this._scene || !key || key === this._key) return;
    this._key = key;
    this.#clearModel();
    // 商品 key 与模型 shape 不同名（orn_cherry → candy），宠物三个恰好同名
    const shape = SHOP_MAP[key]?.shape || key;
    const url = ORNAMENT_GLB[shape];
    if (!url) return;

    const token = {};
    this._token = token;
    loadModel(url).then((gltf) => {
      if (this._token !== token || !this._scene) return;
      const model = gltf.scene.getObjectByProperty('isSkinnedMesh', true) !== undefined
        ? cloneSkinned(gltf.scene)
        : gltf.scene.clone(true);

      // 按高度归一化，水平居中、底部贴 0
      model.updateMatrixWorld(true);
      const b0 = measureModelBox(model);
      const s0 = b0.getSize(new THREE.Vector3());
      model.scale.multiplyScalar(PREVIEW_HEIGHT / Math.max(0.001, s0.y));
      // 先转朝向再量包围盒：位置平移在旋转外层，转完再居中才不会被带偏
      this._baseYaw = (ORNAMENT_ROT_Y[shape] || 0) + Math.PI;
      model.rotation.y = this._baseYaw;
      model.updateMatrixWorld(true);
      const b1 = measureModelBox(model);
      const c = b1.getCenter(new THREE.Vector3());
      model.position.x -= c.x;
      model.position.z -= c.z;
      model.position.y -= b1.min.y;

      model.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = false;
        o.receiveShadow = false;
        // 与 loadModel 缓存共享几何 / 材质，切挂件时不能 dispose
        o.userData.ornamentShared = true;
      });

      // 围绕几何中心旋转，让偏心的 GLB 也留在画面中央。
      model.position.y -= PREVIEW_HEIGHT / 2;
      this._model = new THREE.Group();
      this._model.add(model);
      this._scene.add(this._model);
      this._yaw = this._pitch = 0;
      this._radius = b1.getBoundingSphere(new THREE.Sphere()).radius;
      this._width = 0;

      // 有骨骼动画就循环第一段；当前上传的文件暂无 animation，补导出后自动生效
      if (gltf.animations?.length) {
        const mixer = new THREE.AnimationMixer(model);
        mixer.clipAction(gltf.animations[0]).play();
        this._mixer = mixer;
      }
    }).catch(() => {
      if (this._token === token) this._key = '';
    });
  }

  resume() {
    if (this._raf || !this._renderer) return;
    const loop = () => {
      this._raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - (this._last || now)) / 1000);
      this._last = now;
      const w = this._stage.clientWidth, h = this._stage.clientHeight;
      if (!w || !h) return;
      if (w !== this._width || h !== this._height) {
        this._width = w;
        this._height = h;
        this._renderer.setSize(w, h, false);
        const cam = this._camera;
        cam.aspect = w / h;
        cam.updateProjectionMatrix();
        const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.min(1, cam.aspect));
        const distance = (this._radius || 1) / (0.94 * Math.sin(half));
        cam.position.set(0, 0.08, 1).setLength(distance);
        cam.lookAt(0, 0, 0);
      }
      this._mixer?.update(dt);
      this._model?.rotation.set(this._pitch, this._yaw, 0);
      this._renderer.render(this._scene, this._camera);
    };
    loop();
  }

  pause() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._drag = null;
    this._last = 0;
  }

  #clearModel() {
    this._mixer?.stopAllAction();
    this._mixer = null;
    if (this._model) {
      this._scene?.remove(this._model);
      this._model = null;
    }
    this._token = null;
  }

  dispose() {
    this.pause();
    this.#clearModel();
    this._key = '';
    this._renderer?.dispose();
    this._renderer = null;
    this._scene = null;
    this._camera = null;
    if (this._stage) this._stage.innerHTML = '';
    this._stage = null;
  }
}
