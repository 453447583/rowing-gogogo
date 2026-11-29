// 云端天梯装饰 GLB 的船体碰撞注册。
//
// 天梯各层把灯杆 / 拱门 / 旗门当纯装饰 clone 进来，之前没有往 arena.shoreColliders
// 里写任何东西，所以船会直接穿过去。这里只做一件事：把立在地面的“柱子”换成
// Boat 认的竖直圆碰撞（x/z/r/bottomY/topY）。门洞本身保持可通行，只给两侧立柱
// 各放一个圆，避免把整扇门封死。
//
// 高度统一用 layerY(layer)+0.3 的甲板面：Boat 的 inHeightBand 会按 pos.y 过滤，
// 所以一次注册所有层的碰撞体也不会让低层船撞到高层门框。

const DEFAULT_H = 14;

/** 单根灯杆 / 柱子 */
export function addPoleCollider(list, x, z, deckY, opts = {}) {
  if (!Array.isArray(list)) return;
  const r = Number.isFinite(opts.r) ? opts.r : 0.9;
  const h = Number.isFinite(opts.h) ? opts.h : DEFAULT_H;
  list.push({ x, z, r, bottomY: deckY - 1, topY: deckY + h });
}

/**
 * 拱门两根立柱。
 * yaw 用模型自己的 rotation.y：Three 绕 Y 旋转后，模型局部 X 轴的世界方向是
 * (cos(yaw), -sin(yaw))，所以两个门柱就落在中心 ± span/2 的这条方向上。
 */
export function addArchColliders(list, x, z, yaw, deckY, opts = {}) {
  if (!Array.isArray(list)) return;
  const span = Number.isFinite(opts.span) ? opts.span : 8;
  const r = Number.isFinite(opts.r) ? opts.r : 0.9;
  const h = Number.isFinite(opts.h) ? opts.h : 12;
  const dx = Math.cos(yaw) * span * 0.5;
  const dz = -Math.sin(yaw) * span * 0.5;
  for (const s of [-1, 1]) {
    list.push({
      x: x + dx * s, z: z + dz * s, r,
      bottomY: deckY - 1, topY: deckY + h,
    });
  }
}

/**
 * 旗门 / 宫门立柱（开口沿 axis 方向，柱子在另一轴两侧）。
 * 与 addArchColliders 分开写：第 2 层的送包门是固定朝向的，算起来更直白。
 */
export function addGateColliders(list, x, z, deckY, span, opts = {}) {
  if (!Array.isArray(list)) return;
  const r = Number.isFinite(opts.r) ? opts.r : 1.0;
  const h = Number.isFinite(opts.h) ? opts.h : 12;
  const half = span * 0.5;
  for (const s of [-1, 1]) {
    list.push({
      x: x + (opts.axis === 'x' ? half * s : 0),
      z: z + (opts.axis === 'x' ? 0 : half * s),
      r, bottomY: deckY - 1, topY: deckY + h,
    });
  }
}
