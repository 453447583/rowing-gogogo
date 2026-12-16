/**
 * 头顶飘字 · 道具反馈（2026-12-02）
 *
 * 用来回答「我刚才放的什么、打没打中、我中的是什么」。
 * 和 damageNumbers 的分工：
 *   · damageNumbers = 伤害数值，逐字 PNG，命中点弹出，720ms；
 *   · 本文件       = 一句话结论 + 技能名，跟着自己的船头飘，1.1~1.4s。
 *
 * 三条硬口径（用户 2026-12-02 确认）：
 *   1. 只有「当事双方」看得到。施放端画自己这条，受击端也画自己这条，
 *      第三人什么都不显示 —— 5 人混战才不会满屏字，也省掉跨端同步。
 *   2. 主字写结论、副字写技能名（C 方案）。不写「来自 XX 玩家」。
 *   3. 颜色按事件性质，复用 HUD 提示条那五色：
 *      金=命中 / 绿=防御成功 / 紫=受击 / 红=失手 / 蓝=中性播报。
 *
 * 为什么坐标不在这里算：屏幕投影要 camera，UI 层拿不到。
 * Game 每帧把 boat.pos 上方 5.6m 投影成像素，塞进 hud.floaters，
 * 这里只负责「摆在哪、长什么样、什么时候灭」。
 */

const STACK_GAP = 30;     // 同时两条时，旧的往上错开这么多像素
const RISE_PX = 12;       // 一生上飘的总高度（跟船为主，别飘太远）
const FADE_IN = 0.18;     // 入场淡入占总寿命的比例
const MAX_ITEMS = 3;      // 兜底：UI 侧再卡一道，正常 Game 只发 2 条

export class BoatTexts {
  constructor() {
    this.layer = null;
    this.items = new Map();
    this.reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  }

  #ensureLayer() {
    if (this.layer && this.layer.isConnected) return this.layer;
    const el = document.createElement('div');
    el.id = 'boat-text';
    el.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:39;';
    (document.getElementById('hud') || document.body).appendChild(el);
    this.layer = el;
    return el;
  }

  #create(f) {
    const el = document.createElement('div');
    el.className = 'bt-item race-callout';
    el.dataset.tone = f.tone || 'blue';
    el.style.cssText = 'position:absolute;left:0;top:0;opacity:0;will-change:transform,opacity;';

    const main = document.createElement('span');
    main.className = 'bt-main race-callout-title';
    const sub = document.createElement('span');
    sub.className = 'bt-sub race-callout-detail';
    el.appendChild(main);
    el.appendChild(sub);

    this.layer.appendChild(el);
    const item = { el, main, sub, mainText: '', subText: '' };
    this.items.set(f.key, item);
    // DOM 插入后强制一帧布局，再淡入，否则某些浏览器会跳过首次 opacity 过渡
    requestAnimationFrame(() => { el.style.opacity = '1'; });
    return item;
  }

  /**
   * @param {Array|null} list [{ key, x, y, main, sub, tone, ttl, life }]
   *        x/y 是屏幕像素；ttl 是剩余秒数，life 是总寿命。
   */
  render(list) {
    if (typeof document === 'undefined') return;
    const arr = Array.isArray(list) ? list : [];

    if (!arr.length) {
      for (const [, it] of this.items) this.#remove(it);
      this.items.clear();
      return;
    }

    const layer = this.#ensureLayer();
    if (this.layer !== layer) this.layer = layer;

    const seen = new Set();
    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      if (!f?.key) continue;
      seen.add(f.key);
      const it = this.items.get(f.key) || this.#create(f);

      // 旧的往上错开；越接近寿命末尾越往上飘一点
      const prog = f.life > 0 ? Math.max(0, Math.min(1, 1 - f.ttl / f.life)) : 0;
      const stack = (arr.length - 1 - i) * STACK_GAP;
      const x = f.x;
      const y = f.y - stack - (this.reduceMotion?.matches ? 0 : prog * RISE_PX);
      // 水平居中到锚点：只给像素位移会导致左上角对着船头，字整体偏右
      it.el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translateX(-50%)`;

      // 入场淡入 + 末尾淡出：ttl 每帧递减，不靠 CSS 动画（重复播同一句不会被吞）
      const fin = f.life * FADE_IN;
      const a = Math.min(1, f.ttl / Math.max(0.001, fin));
      it.el.style.opacity = a.toFixed(2);

      if (it.mainText !== f.main) {
        it.mainText = f.main;
        it.main.textContent = f.main || '';
      }
      if (it.subText !== (f.sub || '')) {
        it.subText = f.sub || '';
        it.sub.textContent = it.subText;
        it.sub.style.display = it.subText ? '' : 'none';
      }
    }

    for (const [key, it] of this.items) {
      if (seen.has(key)) continue;
      this.#remove(it);
      this.items.delete(key);
    }

    // 兜底：极端情况下（Game 队列出错）不让 DOM 无限涨
    if (this.items.size > MAX_ITEMS) {
      const first = this.items.keys().next().value;
      const it = this.items.get(first);
      if (it) { this.#remove(it); this.items.delete(first); }
    }
  }

  #remove(it) {
    const el = it?.el;
    if (!el) return;
    // 淡出只在这一下开 transition：逐帧写 opacity 时带过渡会「追不上」tll，
    // 表现为字一直半透明。
    el.style.transition = 'opacity 140ms ease-out';
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 160);
  }

  /** 退出模式时清空（DOM 节点别留在 body 上） */
  destroy() {
    for (const [, it] of this.items) it.el.remove();
    this.items.clear();
    this.layer?.remove();
    this.layer = null;
  }
}
