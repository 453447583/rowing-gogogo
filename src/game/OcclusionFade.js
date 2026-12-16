// BOSS 遮挡消隐（A 方案）：BOSS 挡住镜头时把它变成「点阵半透明」。
//
// 为什么不用 opacity/transparent：
// 1. 透明材质要进 transparent 队列、按前后排序，大体积 BOSS 一旦和技能特效/水面对上，
//    会出现整块忽隐忽现、边缘发黑；
// 2. 同一物体多层（翅膀叠身体）用 alpha 混色会越叠越深，剪影一块块斑；
// 3. 我们只要「看得见后面的角色」，不需要真的混色。
// 所以走业界做法（碧蓝幻想 Relink 同款）：屏幕空间抖动 + discard。
// 每个像素按自己的屏幕坐标查一个固定图案，低于覆盖率就丢弃，视觉上等于半透明，
// 但每个像素仍然是不透明的实色 —— 不排序、不叠色、稳。
//
// 图案用 interleaved gradient noise：一行 GLSL 就能算，GLSL1/GLSL3 都可用，
// 比 4×4 Bayer 数组初始化安全（老设备/老驱动对 const 数组支持不一致）。
import * as THREE from 'three';

const DITHER_GLSL = `
float bfIgnNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
`;

/**
 * 给一棵模型树挂上「抖动消隐」能力。BOSS 的材质是每个实例独立 clone 的
 * （见 Boss.js#instantiateMonsterModel），所以改这里不会污染别的怪物。
 *
 * @param {THREE.Object3D} root BOSS 的模型根节点
 * @returns {{root:THREE.Object3D, value:number, set:(v:number)=>void, dispose:()=>void}}
 */
export function createDitherFade(root) {
  const mats = new Set();
  root?.traverse?.((o) => {
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of list) {
      if (!m || mats.has(m) || m.userData?.__bfDither) continue;
      mats.add(m);
      // 同一个 uniform 对象塞进 shader.uniforms，之后逐帧改 .value 即生效，不用重编译。
      const uniform = { value: 1 };
      m.userData.__bfDither = uniform;
      const prevCompile = m.onBeforeCompile;
      m.onBeforeCompile = function patchedCompile(shader, renderer) {
        if (typeof prevCompile === 'function') prevCompile.call(this, shader, renderer);
        shader.uniforms.uBfDither = uniform;
        shader.fragmentShader = `uniform float uBfDither;\n${DITHER_GLSL}${shader.fragmentShader}`;
        // 必须放在裁剪面之后、写深度之前：被丢弃的像素不写深度，
        // 后面的角色/场景才能正常画出来。
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
  if (uBfDither < 0.999) {
    if (bfIgnNoise(floor(gl_FragCoord.xy)) > uBfDither) discard;
  }`,
        );
      };
      // 和普通标准材质分开缓存 program，避免复用到没有这段代码的着色器。
      const prevKey = m.customProgramCacheKey;
      m.customProgramCacheKey = function ditherKey() {
        const base = typeof prevKey === 'function' ? prevKey.call(this) : '';
        return 'bf-dither|' + base;
      };
      m.needsUpdate = true;
    }
  });

  const ctl = {
    root,
    value: 1,
    mats,          // 只给探针/调试看：注入到多少个材质上
    set(v) {
      // 低于 3% 跟全隐藏没区别，还容易看成闪屏；这里留一点实体感。
      const val = Math.max(0.03, Math.min(1, Number(v) || 0));
      if (Math.abs(val - ctl.value) < 0.004) return;
      ctl.value = val;
      for (const m of mats) {
        const u = m.userData.__bfDither;
        if (u) u.value = val;
      }
    },
    dispose() {
      for (const m of mats) {
        if (!m.userData?.__bfDither) continue;
        delete m.userData.__bfDither;
        m.onBeforeCompile = function () {};
        m.customProgramCacheKey = function () { return ''; };
        m.needsUpdate = true;
      }
      mats.clear();
    },
  };
  return ctl;
}

/** 线段 a→b 到点 c 的最短距离平方（判定 BOSS 是否挡在镜头与角色之间）。 */
export function segPointDistSq(ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz || 1;
  let t = ((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + abx * t - cx;
  const qy = ay + aby * t - cy;
  const qz = az + abz * t - cz;
  return qx * qx + qy * qy + qz * qz;
}

// 仅供调试/探针：把 BOSS 的抖动覆盖率读出来
export function ditherValueOf(root) {
  let v = 1;
  root?.traverse?.((o) => {
    if (!o.isMesh) return;
    const list = Array.isArray(o.material) ? o.material : (o.material ? [o.material] : []);
    for (const m of list) {
      const u = m?.userData?.__bfDither;
      if (u) v = u.value;
    }
  });
  return v;
}

export const _three = THREE;
