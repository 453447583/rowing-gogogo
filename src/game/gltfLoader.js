// 统一的 GLTF 加载器工厂。
//
// 模型资源已改为 Meshopt 压缩几何（EXT_meshopt_compression）+ WebP 贴图
// （EXT_texture_webp）。WebP 由 GLTFLoader 原生支持，不需要额外解码器；
// Meshopt 则必须给每个 loader 实例注入解码器，否则模型解析直接失败。
//
// 这里用工厂函数而不是在每个文件里重复 setMeshoptDecoder()：
// 全项目有 30 多处 new GLTFLoader()，漏掉任何一处都会变成"某张图/某艘船
// 加载不出来"的隐蔽 bug。以后新增模型加载也一律走 createGLTFLoader()。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export function createGLTFLoader(manager) {
  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

/**
 * 把 GLB 顶点属性展开成"非交错 Float32"。
 *
 * Meshopt 压缩（EXT_meshopt_compression + KHR_mesh_quantization）导出的模型，
 * position/normal/uv 往往是 Int16/Int8/Uint16 的交错属性。只要之后要对几何体做
 * 这些操作，就必须先过一遍本函数：
 *   · applyMatrix4 / translate / setXYZ：浮点结果会写回整型缓冲区被截断；
 *   · mergeGeometries：遇到 InterleavedBufferAttribute 直接返回 null。
 * 否则表现就是整批 GLB 装饰静默消失，或塌成一坨黑片。
 *
 * 注意：只用于"准备要改/要合批"的几何体；直接挂到场景里渲染的 GLB 不需要转换。
 */
export function flattenGlbGeometry(geo) {
  if (!geo || !geo.attributes) return geo;
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.attributes[name];
    if (!a) continue;
    if (!a.isInterleavedBufferAttribute && a.array instanceof Float32Array && !a.normalized) continue;
    const { count, itemSize } = a;
    const flat = new Float32Array(count * itemSize);
    for (let i = 0; i < count; i++) {
      const o = i * itemSize;
      // getX/Y/Z/W 会按 normalized 标记反归一化，拿到的就是真实浮点值
      flat[o] = a.getX(i);
      if (itemSize > 1) flat[o + 1] = a.getY(i);
      if (itemSize > 2) flat[o + 2] = a.getZ(i);
      if (itemSize > 3) flat[o + 3] = a.getW(i);
    }
    geo.setAttribute(name, new THREE.BufferAttribute(flat, itemSize));
  }
  return geo;
}

// 展示台和比赛都克隆同一份源模型，避免开赛时重新下载和解码。
const boatModels = new Map();
export function loadBoatModel(url) {
  if (!boatModels.has(url)) {
    boatModels.set(url, createGLTFLoader().loadAsync(url).catch(err => {
      boatModels.delete(url);
      throw err;
    }));
  }
  return boatModels.get(url);
}
