import { ARENA_ITEMS, ARENA_ITEM_MAP, ARENA_ITEM_TIERS } from '../data/arenaPvp.js';
import { iconImg } from './icons.js';
import { itemIcon } from './skillIconManifest.js';
import { ARENA_FILTER_ICONS } from './glyphIconManifest.js';

/**
 * 装备图标：第二批真图（public/icons/items/pvp/<itemId>.png，清单里有的）优先；
 * 这批没交的装备回落到原 iconKey 的赛艇图标 —— 分批交付时不会出现破图。
 */
const itemArt = (it) => itemIcon(it?.id) || it?.iconKey || '';

// 分类筛选：真图到位就用 <img>，没到位继续显示原来的字形（不破图）
const filterIconHtml = (f) => {
  const src = ARENA_FILTER_ICONS.get(f.id);
  return src
    ? `<img src="${src}" alt="" style="width:1em;height:1em;object-fit:contain;vertical-align:-2px">`
    : f.glyph;
};

/**
 * 大乱斗装备商店（2026-12-13 按用户给的 LoL 截图 1:1 重做）。
 *
 * 布局（与截图一致）：
 *   顶部三页签「装备 / 推荐装备 / 物品套装」
 *   → 搜索框「搜索物品」
 *   → 一排属性筛选图标（右侧重置）
 *   → 左侧竖排分类栏（图标 + 小字）
 *   → 中部分组网格（组标题 + 装备格：图标 + 价格）
 *   → 右侧详情 / 已购套装栏
 *   深青黑底 + 金色描边，不暂停游戏。
 *
 * 交互：单击选中（右侧详情），双击直接购买，详情里也能买；
 * 数字 1~6 由 ArenaPvpMode 调 listForHotkey() 快捷购买。
 * 本模块只负责 UI 与选中态，金币/购买权威仍在 ArenaPvpMode。
 */

const STAT_LABEL = [
  ['ad', '攻击力', (v) => `+${v}`],
  ['as', '攻击速度', (v) => `+${Math.round(v * 100)}%`],
  ['hp', '生命值', (v) => `+${v}`],
  ['mp', '法力值', (v) => `+${v}`],
  ['ms', '移动速度', (v) => `+${v.toFixed(1)}`],
  ['range', '攻击距离', (v) => `+${v.toFixed(1)}`],
  ['ap', '法术强度', (v) => `+${v}`],
  ['armor', '护甲', (v) => `+${v}`],
  ['mr', '魔法抗性', (v) => `+${v}`],
  ['haste', '技能急速', (v) => `+${v}`],
];

const FILTERS = [
  { id: 'all', label: '全部', glyph: '全' },
  { id: 'ad', label: '攻击', glyph: '⚔' },
  { id: 'as', label: '攻速', glyph: '➶' },
  { id: 'ap', label: '法强', glyph: '✦' },
  { id: 'hp', label: '生命', glyph: '♥' },
  { id: 'mp', label: '法力', glyph: '◈' },
  { id: 'tank', label: '防御', glyph: '⛨' },
  { id: 'ms', label: '移速', glyph: '⇢' },
  { id: 'passive', label: '被动', glyph: '◎' },
];

const TABS = ['装备', '推荐装备', '物品套装'];
const RECOMMEND = ['longSword', 'rubyCrystal', 'trinity', 'infinity', 'botrk', 'deadman'];

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

/**
 * 一组装备的价格与属性文本，详情栏与浮窗共用。
 * @param {object} def 装备定义
 * @returns {string[]} 每行一条属性
 */
export function itemStatLines(def) {
  if (!def) return [];
  const out = [];
  for (const [key, label, fmt] of STAT_LABEL) {
    const v = Number(def.stats?.[key]);
    if (Number.isFinite(v) && v) out.push(`${label} ${fmt(v)}`);
  }
  return out;
}

export class ArenaShopUi {
  constructor({ onBuy, onSell, onClose } = {}) {
    this.onBuy = onBuy || (() => {});
    this.onSell = onSell || (() => {});
    this.onClose = onClose || (() => {});
    this.root = null;
    this.tab = '装备';
    this.filter = 'all';
    this.query = '';
    this.selectedId = null;
    this.open = false;
    this._sig = '';
    this._gold = 0;
    this._items = [];
    this._recommend = RECOMMEND.slice();
    this._tip = null;
    this._onDocMove = null;
  }

  mount() {
    if (this.root || typeof document === 'undefined') return this.root;
    const el = document.createElement('div');
    el.id = 'arena-shop';
    el.className = 'hidden';
    el.innerHTML = [
      '<div class="as-head">',
      `<div class="as-tabs">${TABS.map((t) => (
        `<button class="as-tab" data-tab="${t}">${t}</button>`
      )).join('')}</div>`,
      '<div class="as-gold"><i></i><b data-as-gold>1400</b></div>',
      '<button class="as-close" data-as-close title="关闭 (B)">×</button>',
      '</div>',
      '<div class="as-toolbar">',
      '<label class="as-search"><svg viewBox="0 0 16 16" aria-hidden="true">'
        + '<circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/>'
        + '<path d="M10.4 10.4 L14 14" stroke="currentColor" stroke-width="1.5"/></svg>'
        + '<input data-as-search type="text" maxlength="24" placeholder="搜索物品" autocomplete="off"></label>',
      `<div class="as-filters">${FILTERS.map((f) => (
        `<button class="as-filter" data-filter="${f.id}" title="${f.label}">${filterIconHtml(f)}</button>`
      )).join('')}<button class="as-filter as-reset" data-filter="reset" title="重置筛选">⟲</button></div>`,
      '</div>',
      '<div class="as-main">',
      `<div class="as-rail">${FILTERS.map((f) => (
        `<button class="as-rail-btn" data-filter="${f.id}"><i>${filterIconHtml(f)}</i><span>${f.label}</span></button>`
      )).join('')}</div>`,
      '<div class="as-center"><div class="as-grid" data-as-grid></div></div>',
      '<div class="as-side" data-as-side></div>',
      '</div>',
      '<div class="as-foot"><span>单击选中 · 双击购买 · 数字 1~6 快捷购买 · 右侧可出售（返还 70%）· B 关闭</span>'
        + '<span class="as-foot-gold">金币 <b data-as-foot-gold>1400</b></span></div>',
      '<div class="as-tip hidden" data-as-tip></div>',
    ].join('');
    document.body.appendChild(el);
    this.root = el;
    this._grid = el.querySelector('[data-as-grid]');
    this._side = el.querySelector('[data-as-side]');
    this._goldEl = el.querySelector('[data-as-gold]');
    this._footGold = el.querySelector('[data-as-foot-gold]');
    this._search = el.querySelector('[data-as-search]');
    this._tip = el.querySelector('[data-as-tip]');
    this.#bind(el);
    this.#injectStyle();
    return el;
  }

  #injectStyle() {
    if (document.getElementById('arena-shop-style')) return;
    const st = document.createElement('style');
    st.id = 'arena-shop-style';
    st.textContent = `
#arena-shop{position:fixed;left:50%;top:4.5vh;transform:translateX(-50%);z-index:38;
  width:min(1080px,94vw);height:min(660px,86vh);display:flex;flex-direction:column;
  background:linear-gradient(180deg,#081c22 0%,#051317 52%,#031014 100%);
  border:1px solid #2b4b53;box-shadow:0 0 0 1px rgba(12,36,42,.9) inset,
  0 26px 70px rgba(0,0,0,.72),0 0 26px rgba(20,90,100,.18);
  color:#c8ddd8;font-family:var(--serif,"Microsoft YaHei",serif);pointer-events:auto;}
#arena-shop.hidden{display:none;}
#arena-shop .as-head{display:flex;align-items:center;gap:10px;height:46px;padding:0 12px;
  background:linear-gradient(180deg,rgba(14,42,49,.95),rgba(7,24,29,.96));
  border-bottom:1px solid #1d3c44;}
#arena-shop .as-tabs{flex:1;display:flex;justify-content:center;gap:26px;}
#arena-shop .as-tab{background:none;border:0;padding:0 2px 6px;cursor:pointer;
  font-family:inherit;font-size:13px;letter-spacing:2px;color:#6f8d8a;position:relative;}
#arena-shop .as-tab:hover{color:#b9d6d0;}
#arena-shop .as-tab.on{color:#f0fbf7;text-shadow:0 0 12px rgba(90,230,210,.45);}
#arena-shop .as-tab.on::after{content:'';position:absolute;left:-4px;right:-4px;bottom:0;height:2px;
  background:linear-gradient(90deg,transparent,#4fe0c8,transparent);box-shadow:0 0 10px rgba(79,224,200,.8);}
#arena-shop .as-gold{display:flex;align-items:center;gap:6px;font-size:14px;color:#f2d795;
  font-variant-numeric:tabular-nums;}
#arena-shop .as-gold i{width:12px;height:12px;border-radius:50%;
  background:radial-gradient(circle at 34% 30%,#ffe9a8,#c98f2e 70%,#7a5113);box-shadow:0 0 6px rgba(240,190,90,.5);}
#arena-shop .as-close{width:26px;height:24px;border-radius:4px;cursor:pointer;
  background:rgba(20,52,58,.9);border:1px solid #2c5058;color:#a9c6c1;font-size:15px;line-height:1;}
#arena-shop .as-close:hover{border-color:#5fb8ab;color:#fff;}
#arena-shop .as-toolbar{display:flex;align-items:center;gap:12px;padding:8px 12px;
  border-bottom:1px solid #14313a;background:rgba(6,22,27,.65);}
#arena-shop .as-search{flex:0 0 300px;display:flex;align-items:center;gap:7px;height:28px;
  padding:0 9px;border:1px solid #1e4149;border-radius:3px;background:#071d23;color:#5f8489;}
#arena-shop .as-search svg{width:14px;height:14px;flex:0 0 auto;}
#arena-shop .as-search input{flex:1;min-width:0;background:none;border:0;outline:0;color:#d8ece7;
  font-family:inherit;font-size:12px;letter-spacing:.5px;}
#arena-shop .as-search input::placeholder{color:#4f6f74;}
#arena-shop .as-filters{display:flex;align-items:center;gap:4px;margin-left:auto;}
#arena-shop .as-filter{width:30px;height:28px;border-radius:3px;cursor:pointer;
  background:#0a242b;border:1px solid #1b3d45;color:#7fa5a4;font-size:13px;line-height:1;}
#arena-shop .as-filter:hover{border-color:#4c9a92;color:#d7f2ec;}
#arena-shop .as-filter.on{border-color:#d9b96a;color:#ffe6a8;box-shadow:0 0 8px rgba(217,185,106,.35) inset;}
#arena-shop .as-reset{margin-left:6px;color:#89a6a2;}
#arena-shop .as-main{flex:1;display:grid;grid-template-columns:76px 1fr 296px;gap:10px;
  padding:10px 12px 8px;min-height:0;}
#arena-shop .as-rail{display:flex;flex-direction:column;gap:5px;overflow:auto;padding-right:2px;}
#arena-shop .as-rail-btn{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 2px;
  border-radius:3px;cursor:pointer;background:rgba(9,32,38,.8);border:1px solid #16343c;color:#7ea5a2;}
#arena-shop .as-rail-btn i{font-style:normal;font-size:15px;line-height:16px;}
#arena-shop .as-rail-btn span{font-size:9px;line-height:11px;letter-spacing:1px;}
#arena-shop .as-rail-btn:hover{border-color:#3f8b84;color:#cdeee8;}
#arena-shop .as-rail-btn.on{border-color:#d9b96a;color:#ffe6a8;background:rgba(36,52,44,.9);}
#arena-shop .as-center{min-width:0;min-height:0;display:flex;}
#arena-shop .as-grid{flex:1;overflow-y:auto;overflow-x:hidden;padding-right:6px;
  scrollbar-width:thin;scrollbar-color:#2b5c60 #061a1f;}
#arena-shop .as-group{margin-bottom:12px;}
#arena-shop .as-group-h{display:flex;align-items:center;gap:8px;margin:2px 0 7px;
  font-size:12px;letter-spacing:2px;color:#d9c08a;}
#arena-shop .as-group-h::after{content:'';flex:1;height:1px;
  background:linear-gradient(90deg,rgba(217,192,138,.42),rgba(217,192,138,0));}
#arena-shop .as-group-h b{font-size:10px;color:#6f8d8a;font-weight:400;letter-spacing:1px;}
#arena-shop .as-items{display:grid;grid-template-columns:repeat(auto-fill,minmax(74px,1fr));gap:6px;}
#arena-shop .as-item{position:relative;display:flex;flex-direction:column;align-items:center;gap:2px;
  padding:3px 3px 4px;border-radius:3px;cursor:pointer;background:rgba(10,32,38,.72);
  border:1px solid #16343c;transition:border-color .1s,transform .1s,box-shadow .1s;}
#arena-shop .as-item:hover{border-color:#5fb8ab;transform:translateY(-1px);}
#arena-shop .as-item.on{border-color:#e2c07a;box-shadow:0 0 10px rgba(226,192,122,.4),0 0 0 1px rgba(226,192,122,.35) inset;}
#arena-shop .as-item.poor{opacity:.42;filter:saturate(.5);}
#arena-shop .as-item img{width:52px;height:52px;object-fit:contain;display:block;
  background:radial-gradient(circle at 50% 42%,#0e2b32,#06171c);border-radius:2px;}
#arena-shop .as-item .as-price{font-size:11px;line-height:12px;color:#e0bd72;font-variant-numeric:tabular-nums;}
#arena-shop .as-item.poor .as-price{color:#8a7550;}
#arena-shop .as-empty{grid-column:1/-1;padding:26px 0;text-align:center;color:#5d7d7c;font-size:12px;}
#arena-shop .as-side{display:flex;flex-direction:column;min-height:0;background:rgba(5,19,24,.9);
  border:1px solid #16343c;border-radius:3px;padding:10px;overflow:auto;}
#arena-shop .as-side-h{font-size:12px;letter-spacing:2px;color:#d9c08a;padding-bottom:7px;
  border-bottom:1px solid rgba(217,192,138,.22);margin-bottom:9px;}
#arena-shop .as-d-top{display:flex;gap:10px;align-items:center;}
#arena-shop .as-d-top img{width:58px;height:58px;object-fit:contain;
  background:radial-gradient(circle at 50% 42%,#103039,#06171c);border:1px solid #1e434b;border-radius:3px;}
#arena-shop .as-d-name{font-size:14px;color:#ffe6a8;letter-spacing:1px;}
#arena-shop .as-d-cost{font-size:12px;color:#e0bd72;margin-top:3px;font-variant-numeric:tabular-nums;}
#arena-shop .as-d-tier{font-size:10px;color:#6f8d8a;margin-top:2px;letter-spacing:1px;}
#arena-shop .as-d-stats{list-style:none;margin:10px 0 0;padding:0;font-size:12px;line-height:19px;color:#bcd6d1;}
#arena-shop .as-d-stats li{display:flex;justify-content:space-between;gap:8px;
  border-bottom:1px dashed rgba(90,140,140,.16);}
#arena-shop .as-d-stats li span{color:#7fa3a0;}
#arena-shop .as-d-passive{margin-top:9px;padding:7px 9px;border-left:2px solid #d9b96a;
  background:rgba(217,185,106,.07);font-size:11px;line-height:17px;color:#e6d6b0;}
#arena-shop .as-d-buy{width:100%;margin-top:12px;padding:8px;border-radius:3px;cursor:pointer;
  font-family:inherit;font-weight:700;font-size:12px;letter-spacing:2px;color:#241a06;
  background:linear-gradient(180deg,#ffe9b0,#d8ac52);border:1px solid #f0d18d;}
#arena-shop .as-d-buy:hover{filter:brightness(1.08);}
#arena-shop .as-d-buy:disabled{opacity:.42;cursor:not-allowed;filter:grayscale(.5);}
#arena-shop .as-set-row{display:flex;align-items:center;gap:8px;padding:5px 2px;
  border-bottom:1px dashed rgba(90,140,140,.16);font-size:12px;color:#bcd6d1;}
#arena-shop .as-set-row img{width:30px;height:30px;object-fit:contain;background:#0a232a;border-radius:2px;}
#arena-shop .as-set-row em{font-style:normal;margin-left:auto;color:#e0bd72;font-size:11px;}
#arena-shop .as-seat{margin-left:6px;font-weight:400;font-size:10px;color:#8fb3ae;letter-spacing:1px;}
#arena-shop .as-sell{margin-left:auto;padding:2px 7px;border-radius:3px;cursor:pointer;
  font-family:inherit;font-size:10px;color:#f0d7a0;background:rgba(70,44,20,.65);
  border:1px solid #6b542a;letter-spacing:1px;}
#arena-shop .as-sell:hover{border-color:#d9b96a;color:#fff2cc;}
#arena-shop .as-set-sum{margin-top:10px;font-size:12px;line-height:18px;color:#9fc0bb;}
#arena-shop .as-set-sum b{color:#e6d6b0;font-weight:600;}
#arena-shop .as-foot{display:flex;align-items:center;justify-content:space-between;
  height:30px;padding:0 14px;border-top:1px solid #14313a;background:rgba(5,18,22,.9);
  font-size:10px;letter-spacing:1px;color:#5f8280;}
#arena-shop .as-foot-gold{color:#c9ddd7;}
#arena-shop .as-foot-gold b{color:#f2d795;font-size:12px;font-variant-numeric:tabular-nums;}
#arena-shop .as-tip{position:fixed;z-index:60;max-width:260px;padding:8px 10px;pointer-events:none;
  background:rgba(4,16,20,.97);border:1px solid #2b5c60;box-shadow:0 8px 24px rgba(0,0,0,.65);
  border-radius:3px;font-family:var(--serif,"Microsoft YaHei",serif);}
#arena-shop .as-tip.hidden{display:none;}
#arena-shop .as-tip b{display:block;font-size:12px;color:#ffe6a8;letter-spacing:1px;}
#arena-shop .as-tip i{display:block;font-style:normal;font-size:11px;color:#e0bd72;margin:2px 0 4px;}
#arena-shop .as-tip span{display:block;font-size:11px;line-height:16px;color:#b9d2cd;}
#arena-shop .as-tip p{margin:5px 0 0;font-size:10px;line-height:15px;color:#d9c79a;}
`;
    document.head.appendChild(st);
  }

  #bind(el) {
    el.addEventListener('click', (e) => {
      const t = e.target;
      if (t.closest('[data-as-close]')) { this.close(); return; }
      const tab = t.closest('[data-tab]');
      if (tab) { this.tab = tab.dataset.tab; this.selectedId = null; this.#render(); return; }
      const filter = t.closest('[data-filter]');
      if (filter) {
        this.filter = filter.dataset.filter === 'reset' ? 'all' : filter.dataset.filter;
        this.selectedId = null;
        this.#render();
        return;
      }
      const buy = t.closest('[data-shop-buy]');
      if (buy) { this.onBuy(buy.dataset.shopBuy); return; }
      const sell = t.closest('[data-shop-sell]');
      if (sell) { this.onSell(Number(sell.dataset.shopSell)); return; }
      const item = t.closest('[data-item]');
      if (item) {
        this.selectedId = item.dataset.item;
        this.#render();
      }
    });
    el.addEventListener('dblclick', (e) => {
      const item = e.target.closest('[data-item]');
      if (item) this.onBuy(item.dataset.item);
    });
    el.addEventListener('input', (e) => {
      if (e.target === this._search) {
        this.query = String(e.target.value || '').trim();
        this.#render();
      }
    });
    // 悬停浮窗：跟着鼠标走，不出屏幕
    el.addEventListener('mouseover', (e) => {
      const item = e.target.closest('[data-item]');
      if (!item) { this._tip?.classList.add('hidden'); return; }
      const def = ARENA_ITEM_MAP[item.dataset.item];
      if (!def) return;
      const stats = itemStatLines(def).map((l) => `<span>${esc(l)}</span>`).join('');
      this._tip.innerHTML = `<b>${esc(def.name)}</b><i>${def.cost} 金 · ${esc(def.tier)}</i>`
        + stats + (def.desc ? `<p>${esc(def.desc)}</p>` : '');
      this._tip.classList.remove('hidden');
    });
    el.addEventListener('mousemove', (e) => {
      if (!this._tip || this._tip.classList.contains('hidden')) return;
      const w = this._tip.offsetWidth || 220;
      const h = this._tip.offsetHeight || 90;
      let x = e.clientX + 16;
      let y = e.clientY + 14;
      if (x + w > window.innerWidth - 8) x = e.clientX - w - 14;
      if (y + h > window.innerHeight - 8) y = Math.max(8, window.innerHeight - h - 8);
      this._tip.style.left = `${x}px`;
      this._tip.style.top = `${y}px`;
    });
    el.addEventListener('mouseleave', () => this._tip?.classList.add('hidden'));
  }

  setOpen(v) {
    this.open = !!v;
    if (!this.root) this.mount();
    this.root?.classList.toggle('hidden', !this.open);
    if (!this.open) this._tip?.classList.add('hidden');
  }

  close() {
    this.setOpen(false);
    this.onClose();
  }

  /** 当前筛选 + 搜索命中的装备（不含页签分组）。 */
  #visible() {
    const q = this.query.toLowerCase();
    return ARENA_ITEMS.filter((it) => {
      if (this.tab === '物品套装') return this._items.includes(it.id);
      if (this.filter !== 'all' && !(it.tags || []).includes(this.filter)) return false;
      if (!q) return true;
      return it.name.toLowerCase().includes(q) || (it.desc || '').toLowerCase().includes(q);
    });
  }

  /** 分组：装备=按层级；推荐=推荐组 + 其余传说；套装=已购。 */
  #groups() {
    const list = this.#visible();
    if (this.tab === '物品套装') {
      const owned = list;
      return [{ title: '已购装备', sub: `${owned.length} 件`, list: owned }];
    }
    if (this.tab === '推荐装备') {
      const rec = RECOMMEND.map((id) => ARENA_ITEM_MAP[id]).filter(Boolean)
        .filter((it) => !this.filter || this.filter === 'all' || (it.tags || []).includes(this.filter))
        .filter((it) => !this.query || it.name.includes(this.query));
      const rest = list.filter((it) => !RECOMMEND.includes(it.id) && it.tier === '传说');
      return [
        { title: '推荐出装', sub: '按当前模式强度', list: rec },
        { title: '其他传说装备', sub: '', list: rest },
      ].filter((g) => g.list.length);
    }
    return ARENA_ITEM_TIERS.map((tier) => {
      const group = list.filter((it) => it.tier === tier);
      const total = ARENA_ITEMS.filter((it) => it.tier === tier).length;
      return { title: `${tier}装备`, sub: `${group.length}/${total}`, list: group };
    }).filter((g) => g.list.length);
  }

  /** 外部（ArenaPvpMode）每次 HUD 刷新调用；金币/装备变化时才重排。 */
  sync({ gold = 0, items = [] } = {}) {
    if (!this.root) return;
    this._gold = Number(gold) || 0;
    this._items = Array.isArray(items) ? items : [];
    const sig = [this.open, this.tab, this.filter, this.query, this._gold,
      this._items.join(','), this.selectedId].join('|');
    if (sig !== this._sig) { this._sig = sig; this.#render(); }
  }

  #render() {
    if (!this.root) return;
    const gold = this._gold;
    this._goldEl.textContent = String(gold);
    this._footGold.textContent = String(gold);
    for (const btn of this.root.querySelectorAll('[data-tab]')) {
      btn.classList.toggle('on', btn.dataset.tab === this.tab);
    }
    for (const btn of this.root.querySelectorAll('[data-filter]')) {
      if (btn.dataset.filter === 'reset') continue;
      btn.classList.toggle('on', btn.dataset.filter === this.filter);
    }
    const groups = this.#groups();
    this._grid.innerHTML = groups.length ? groups.map((g) => `
      <div class="as-group"><div class="as-group-h">${esc(g.title)}<b>${esc(g.sub || '')}</b></div>
      <div class="as-items">${g.list.map((it) => {
    const poor = gold < it.cost ? ' poor' : '';
    const on = this.selectedId === it.id ? ' on' : '';
    const idx = this.#visible().indexOf(it);
    const key = idx >= 0 && idx < 6 && this.tab !== '物品套装' ? ` data-idx="${idx + 1}"` : '';
    return `<button class="as-item${poor}${on}" data-item="${it.id}"${key} title="${esc(it.name)}">`
      + `${iconImg(itemArt(it), 'as-item-img')}<span class="as-price">${it.cost}</span></button>`;
  }).join('')}</div></div>`).join('') : '<div class="as-empty">没有符合条件的装备</div>';
    this.#renderSide();
  }

  #renderSide() {
    const def = ARENA_ITEM_MAP[this.selectedId];
    if (!def) {
      const rows = this._items.map((id, idx) => {
        const it = ARENA_ITEM_MAP[id];
        if (!it) return '';
        // 与 #sellItem 同口径：补浮点误差后再 floor（350×0.7 不能变成 244）
        const refund = Math.floor(it.cost * 0.7 + 1e-6);
        return `<div class="as-set-row">${iconImg(itemArt(it))}<span>${esc(it.name)}</span>
          <button class="as-sell" data-shop-sell="${idx}" title="出售返还 ${refund} 金">卖 ${refund}</button></div>`;
      }).join('');
      const sum = this._items.reduce((acc, id) => {
        const it = ARENA_ITEM_MAP[id];
        if (!it) return acc;
        for (const [k, v] of Object.entries(it.stats || {})) acc[k] = (acc[k] || 0) + v;
        return acc;
      }, {});
      const lines = STAT_LABEL.filter(([k]) => sum[k]).map(([k, label, fmt]) => (
        `<span>${label} <b>${fmt(sum[k])}</b></span>`
      )).join(' · ');
      this._side.innerHTML = `<div class="as-side-h">物品套装 <b class="as-seat">${this._items.length}/6</b></div>`
        + (rows || '<div class="as-set-sum">还没买装备。单击选中，双击直接购买。</div>')
        + (lines ? `<div class="as-set-sum">合计：${lines}</div>` : '');
      return;
    }
    const full = this._items.length >= 6;
    const poor = this._gold < def.cost || full;
    const stats = itemStatLines(def).map((l) => {
      const [k, v] = l.split(' ');
      return `<li><span>${esc(k)}</span>${esc(v)}</li>`;
    }).join('');
    this._side.innerHTML = `<div class="as-side-h">物品详情 <b class="as-seat">${this._items.length}/6</b></div>
      <div class="as-d-top">${iconImg(itemArt(def))}
      <div><div class="as-d-name">${esc(def.name)}</div>
      <div class="as-d-cost">${def.cost} 金</div>
      <div class="as-d-tier">${esc(def.tier)}装备</div></div></div>
      ${stats ? `<ul class="as-d-stats">${stats}</ul>` : ''}
      ${def.desc ? `<div class="as-d-passive">${esc(def.desc)}</div>` : ''}
      <button class="as-d-buy" data-shop-buy="${def.id}"${poor ? ' disabled' : ''}>
      ${full ? '装备栏已满（6/6）' : (this._gold < def.cost ? '金币不足' : '购 买')}</button>`;
  }

  /** 数字键 1~6：当前视图前六件的 id。 */
  listForHotkey(limit = 6) {
    return this.#visible().slice(0, limit).map((it) => it.id);
  }

  destroy() {
    this.root?.remove();
    this.root = null;
    document.getElementById('arena-shop-style')?.remove();
  }
}
