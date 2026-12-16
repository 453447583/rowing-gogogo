// 右上角玩家面板 = 激流小店（2026-11-25 按 shop_q 稿重做：奶油暖色）。
// 布局：顶栏（品牌/搜索/余额）+ 左侧分类 + 中间页签与商品网格 + 右侧穿搭预览 + 底部信息条。
// 数据一律来自服务器 wallet 消息；单人没有服务器时只读上次联机留下来的本机缓存。

import { SHOP_ITEMS, SHOP_MAP } from '../data/shop.js';
import { audio } from '../audio/AudioEngine.js';
import { accountPanel, clearAccountToken, getAccountToken } from './accountPanel.js';
import { AVATAR_ART } from './icons.js';
import { DEFAULT_AVATAR_ID, FRAME_GEO, isCustomAvatar } from './avatars.js';
import { badgeChips } from './badges.js';
import { BADGE_PLACEHOLDER } from './glyphIconManifest.js';
import { LobbyCharPreview } from './lobbyCharPreview.js';
import { OrnamentPreview } from './OrnamentPreview.js';
import * as UI from './ui.js';

const CACHE_KEY = 'rr-wallet-cache';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

const AVATAR_FALLBACK = AVATAR_ART[DEFAULT_AVATAR_ID];

/**
 * 本机钱包缓存 → 与服务端 walletStyle 同形状的 style 对象。
 * 单人练习没有服务器下发 style，但玩家先前在联机里买过的外观必须照样显示。
 */
export function styleFromEquip(equip = {}) {
  const item = (k) => SHOP_MAP[k] || null;
  const frame = item(equip.frame);
  const title = item(equip.title);
  const fx = item(equip.fx);
  const paint = item(equip.paint);
  const badges = (Array.isArray(equip.badges) ? equip.badges : [])
    .map(item).filter(Boolean)
    .map((b) => ({
      key: b.key, name: b.name, color: b.color || '', glyph: b.glyph || '',
      img: b.img || '', imgSm: b.imgSm || '',
    }));
  return {
    frame: equip.frame || '', frameColor: frame?.color || '',
    title: equip.title || '', titleName: title?.name || '', titleImg: title?.img || '',
    fx: equip.fx || '', fxColor: fx?.color || '',
    paint: equip.paint || '', paintColor: paint?.color || '',
    nitroFx: equip.nitroFx || '', badges,
    ornament: equip.ornament || '', pose: equip.pose || '',
  };
}

// 头像框几何搬去了 avatars.js（FRAME_GEO），大厅 / 榜单 / 比赛名次栏也要按同一口径套框。
// 名牌光效 haloB_*.png 是一整张方图：「奶油光床」（直径 0.35~0.53）+ 最外圈装饰环（0.53~0.68）。
// 光床在奶油底上几乎看不见，还会把头像糊成一团，所以预览里用 CSS 蒙版把光床挖掉、只留装饰环，
// 再把环内沿放大到框外沿 —— 这样才是「头像 → 框 → 光效」真正的三层，而不是三张图糊在一起。
const HALO_RING_IN = 0.53; // 装饰环内沿 / 画布宽
const HERO_AVATAR = 84;    // 穿搭预览里头像直径（px）
const HERO_MAX = 228;      // 三层同心块的上限：再大就会顶穿右侧舞台

function readCache() {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return v && typeof v === 'object' ? v : null;
  } catch { return null; }
}

/** 流水时间只留 月-日 时:分，右栏窄，整套 toLocaleString 会撑成两行 */
function shortTime(at) {
  if (!at) return '—';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export class WalletPanel {
  constructor() {
    this.root = null;
    this.net = null;
    this.ensureLink = () => {};
    this.view = 'shop';   // shop | bag | log
    this.cat = 'all';     // all | frame | title | fx | paint | badge | ticket
    this.filter = 'all';  // all | afford | owned | equipped
    this.page = 0;        // 商品分页（每页固定两行，避免行高被压缩导致图标错位）
    this.q = '';
    this.picked = '';     // 选中/试穿的商品 key
    this.offlineWarned = false; // 「未联机不能买」的 toast 每次离线只弹一次
    this.data = readCache();
    this.getSolo = () => false;
    this.onRename = () => {};
    this.onLuckyItem = () => {};
    this.getName = () => '';
    // 右侧预览：穿搭 / 登场姿势（3D）
    this.sideMode = 'fit';
    this.charPreview = null;
    this.ornPreview = null;
    this.getCharacterId = () => '';
    // 头像编辑入口在右侧预览：主进程传 myAvatar，避免从 DOM 上猜 dataURL
    this.getAvatar = () => {
      const img = document.querySelector('#name-plate img, #lobby .lp-av img');
      return img?.getAttribute('src') || AVATAR_FALLBACK;
    };
    this.onAvatar = () => {};
  }

  init(opts = {}) {
    this.net = opts.net || null;
    this.ensureLink = opts.ensureLink || this.ensureLink;
    this.getSolo = opts.getSolo || this.getSolo;
    this.getName = opts.getName || this.getName;
    this.getCharacterId = opts.getCharacterId || this.getCharacterId;
    this.getAvatar = opts.getAvatar || this.getAvatar;
    this.onRename = opts.onRename || this.onRename;
    this.onLuckyItem = opts.onLuckyItem || this.onLuckyItem;
    this.onAvatar = opts.onAvatar || this.onAvatar;
    this.onAchievements = opts.onAchievements || this.onAchievements;
    this.root = document.getElementById('wallet-panel');
    if (!this.root) return this;
    this.root.innerHTML = `
      <div class="ws" role="dialog" aria-label="激流小店">
        <header class="ws-head">
          <div class="ws-brand">
            <span class="ws-logo" aria-hidden="true"></span>
            <div><b>激流小店</b><i data-ws="sub">积分跟着账号走，换电脑也不丢</i></div>
          </div>
          <button class="ws-ach-tab" type="button" data-ws="ach" title="查看成就">成 就</button>
          <label class="ws-search">
            <input type="text" data-ws="q" autocomplete="off" spellcheck="false"
              placeholder="搜索外观、姿势或尾焰">
            <span>搜 索</span>
          </label>
          <div class="ws-bal"><span class="ws-gem" aria-hidden="true"></span><b data-ws="pts">0</b><i data-ws="balnote">积分</i></div>
          <button class="ws-help" type="button" data-ws="help" title="怎么攒积分？" aria-label="怎么攒积分？">?</button>
          <button class="ws-x" type="button" data-ws="close" title="关闭（Esc）"></button>
        </header>
        <nav class="ws-nav" data-ws="nav"></nav>
        <div class="ws-tabs" data-ws="tabs"></div>
        <div class="ws-main" data-ws="main"></div>
        <aside class="ws-side" data-ws="side"></aside>
        <footer class="ws-foot" data-ws="foot"></footer>
        <div class="ws-helpbox" data-ws="helpbox" hidden>
          <div class="ws-helpcard" role="dialog" aria-label="积分获取说明">
            <header>
              <b>积分怎么攒？</b>
              <button type="button" data-ws="helpclose" aria-label="关闭">×</button>
            </header>
            <div class="ws-helpbody">
              <p><b>竞速 / 道具 / 发射赛</b><span>真人完赛按名次发：第 1 名 120，第 2 名 80，第 3 名 50；第 4~10 名从 35 递减到 5（每人差 5）；第 10 名以后 10 分。</span></p>
              <p><b>云端天梯</b><span>名次分与上面相同，另外只要爬到第 5 层及以上，再额外 +40。</span></p>
              <p><b>海克斯</b><span>每通过一层 +10；同一次逃出 4 层及以上，额外 +30。</span></p>
              <p><b>经典怪物</b><span>通关 +120，失败 0 分。</span></p>
              <p class="ws-helpnote">只有真人完赛 / 通关才发分，中途退出、拖到超时都不算。每天最多获得 300 分（按服务器日期切日）。</p>
            </div>
          </div>
        </div>
      </div>`;
    this.root.querySelector('[data-ws="close"]').onclick = () => this.close();
    this.root.querySelector('[data-ws="help"]').onclick = () => this.#toggleHelp();
    this.root.querySelector('[data-ws="helpclose"]').onclick = () => this.#toggleHelp(false);
    // 点说明卡外的暗色区域也能关掉，别让玩家只能去找小叉
    this.root.querySelector('[data-ws="helpbox"]').addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.#toggleHelp(false);
    });
    this.root.addEventListener('mousedown', (e) => { if (e.target === this.root) this.close(); });

    // 搜索只重绘中间那一块，不重建输入框（否则每敲一个字都失焦）
    this.root.addEventListener('input', (e) => {
      if (e.target?.dataset?.ws !== 'q') return;
      this.q = e.target.value || '';
      this.page = 0;
      if (this.view !== 'shop') { this.view = 'shop'; this.#render(); return; }
      this.#renderMain();
    });

    this.root.addEventListener('click', (e) => {
      const t = e.target.closest?.('[data-ws-cat]');
      if (t) {
        this.cat = t.dataset.wsCat;
        this.filter = 'all';
        this.view = 'shop';
        this.page = 0;
        audio.play('uiClick', { gap: 0 });
        this.#render();
        return;
      }
      // 翻页：只重绘商品区，右侧试穿（picked）保留，可以跨页挑
      const pg = e.target.closest?.('[data-ws-page]');
      if (pg && !pg.disabled) {
        const n = Number(pg.dataset.wsPage);
        if (Number.isFinite(n) && n !== this.page) {
          this.page = n;
          audio.play('uiClick', { gap: 0 });
          this.#renderMain();
        }
        return;
      }
      const v = e.target.closest?.('[data-ws-view]');
      if (v) {
        this.view = v.dataset.wsView;
        this.page = 0;
        this.picked = '';   // 换页就别留着上一页的试穿态
        audio.play('uiClick', { gap: 0 });
        this.#render();
        return;
      }
      const tab = e.target.closest?.('[data-ws-filter]');
      if (tab) {
        this.filter = tab.dataset.wsFilter;
        this.page = 0;
        audio.play('uiClick', { gap: 0 });
        this.#render();
        return;
      }
      const fav = e.target.closest?.('[data-ws-favorite]');
      if (fav) {
        const key = fav.dataset.wsFavorite;
        const favorites = this.#favorites();
        if (favorites.has(key)) favorites.delete(key); else favorites.add(key);
        try { localStorage.setItem(this.#favoriteKey(), JSON.stringify([...favorites])); } catch { /* storage may be unavailable */ }
        this.#render();
        return;
      }
      const buy = e.target.closest?.('[data-ws-buy]');
      if (buy) { this.#send('shopBuy', { item: buy.dataset.wsBuy }); return; }
      const equip = e.target.closest?.('[data-ws-equip]');
      if (equip) { this.#send('shopEquip', { item: equip.dataset.wsEquip, slot: equip.dataset.wsSlot }); return; }
      // 背包里的「取消装备」：单槽直接清空，徽章摘掉指定那一枚
      const off = e.target.closest?.('[data-ws-unequip]');
      if (off) {
        this.#send('shopUnequip', { item: off.dataset.wsUnequip || '', slot: off.dataset.wsSlot });
        return;
      }
      // 右侧预览室切换：穿搭 / 登场姿势（3D）
      const sideMode = e.target.closest?.('[data-ws-sidemode]');
      if (sideMode) {
        this.sideMode = sideMode.dataset.wsSidemode === 'pose' ? 'pose' : 'fit';
        audio.play('uiClick', { gap: 0 });
        this.#renderSide();
        return;
      }
      const pick = e.target.closest?.('[data-ws-pick]');
      if (pick) {
        // 积分够但当前不能买：灰按钮点不动，玩家只能点卡片，这里补一句原因。
        // 只提示一次 —— 每次点卡片都弹会把「试穿」这种正常操作也搅得烦。
        const it = SHOP_MAP[pick.dataset.wsPick];
        if (it && this.view === 'shop' && !this.offlineWarned
          && !this.#wearing(it) && this.#owned(it.key) === 0
          && this.points() >= it.cost && !this.#canBuy()) {
          this.offlineWarned = true;
          UI.toast(this.getSolo()
            ? '练习模式不能兑换，进联机房间后即可购买'
            : '还没连上服务器，进联机房间后即可购买');
        }
        this.picked = this.picked === pick.dataset.wsPick ? '' : pick.dataset.wsPick;
        // 点姿势卡自动切到「姿势预览」，否则玩家买了动作也看不到它长什么样；
        // 点挂件卡则切回「穿搭」，在右侧直接 3D 试穿
        const pickedItem = SHOP_MAP[this.picked];
        if (pickedItem?.type === 'pose') this.sideMode = 'pose';
        else if (pickedItem?.type === 'ornament') this.sideMode = 'fit';
        audio.play('uiClick', { gap: 0 });
        this.#render();
        return;
      }
      // 穿搭预览里的头像 = 换头像入口；选择弹窗由 main.js 复用既有那套。
      if (e.target.closest?.('[data-ws-avatar]')) { this.onAvatar?.(); return; }
      if (e.target.closest?.('[data-ws="ach"]')) { this.onAchievements?.(); return; }
      if (e.target.closest?.('[data-ws="rename"]')) { this.close(); this.onRename(); return; }
      if (e.target.closest?.('[data-ws="log"]')) { this.view = 'log'; this.picked = ''; this.#render(); return; }
      // 退出登录：token / 钱包缓存 / 昵称一起清掉，刷新后右上角如实显示「请登录」，
      // 不能再留着上一个账号的名字和积分。
      if (e.target.closest?.('[data-ws="logout"]')) {
        clearAccountToken();
        this.data = null;
        try {
          localStorage.removeItem('rr-wallet-cache');
          localStorage.removeItem('rr-ach-cache');
          localStorage.removeItem('rr-name');
        } catch { /* 隐私模式忽略 */ }
        location.reload();
      }
    });

    this.net?.on?.('wallet', (e) => this.#accept(e.detail));
    this.net?.on?.('luckyItem', (e) => {
      if (!e.detail?.ok) return;
      this.onLuckyItem(e.detail?.item || 'hex_ticket');
    });
    // 连接状态一变，购买按钮的可用性就得跟着变：小店开着时进房间 / 掉线重连都要重绘，
    // 否则会出现「明明已经联机，按钮还是灰的」和「已经掉线，按钮还亮着」两种错位。
    const onLink = () => {
      const can = this.#canBuy();
      if (can) {
        this.offlineWarned = false;
        // 线上服务端 hello 时钱包缓存可能还没从家里拉回来，首包会是 0。
        // 这里不看小店是否打开都主动查一次，刷新右上角积分缓存。
        this.net.send({ t: 'walletGet' });
      }
      if (!this.isOpen) return;
      this.#render();
    };
    this.net?.on?.('welcome', onLink);
    this.net?.on?.('reconnected', onLink);
    this.net?.on?.('reconnecting', onLink);
    this.net?.on?.('disconnect', onLink);
    this.updateChip();
    this.onStyle?.(this.data?.equip || {});
    return this;
  }

  /** 单人模式没有服务端 style，用本机钱包缓存还原一份同样的外观状态 */
  getStyle() { return styleFromEquip(this.data?.equip || {}); }

  get isOpen() {
    return !!this.root && !this.root.classList.contains('hidden');
  }

  open(view) {
    if (!this.root) return;
    // 没登录不开商城：积分 / 商店 / 背包都跟着账号走，先过登录这一关，
    // 登录成功后自动接着打开玩家面板（避免"退出登录还能看到上个号的商店"）。
    if (!getAccountToken()) {
      accountPanel.show(() => this.open(view));
      return;
    }
    if (view) this.view = view;
    this.root.classList.remove('hidden');
    this.#render();
    audio.play('uiOpen', { gap: 0 });
    if (!this.getSolo()) {
      // 线上从主菜单点名牌时 ws 还没建：先补连接，welcome 后 onLink 会自动 walletGet。
      // 局域网/单人保持原逻辑，不会偷偷连服务器。
      if (!this.net?.connected) this.ensureLink?.();
      else this.net.send({ t: 'walletGet' });
    }
  }

  close() {
    if (!this.isOpen) return;
    this.root.classList.add('hidden');
    // 商城关掉就停 3D 预览的渲染循环，别在后台白烧 GPU
    this.charPreview?.pause();
    this.ornPreview?.pause();
    this.#toggleHelp(false);
    audio.play('uiClose', { gap: 0 });
  }

  /** 顶栏问号：展开 / 收起「积分怎么攒」说明卡 */
  #toggleHelp(show) {
    const box = this.root?.querySelector('[data-ws="helpbox"]');
    if (!box) return;
    const next = show == null ? box.hasAttribute('hidden') : !!show;
    box.toggleAttribute('hidden', !next);
  }

  /** 头像在商城里改完：卡片里的框预览和右侧穿搭都要立刻跟上 */
  refreshAvatar() {
    if (this.isOpen) this.#render();
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  /** 供右上角小 chip 使用，solo 时也能显示上次联机的缓存余额 */
  points() {
    return Math.max(0, Number(this.data?.pts) || 0);
  }

  updateChip() {
    const el = document.getElementById('name-plate-points');
    if (!el) return;
    // 没登录就不显示积分：退出登录后右上角只能看到「请登录」，
    // 不能把上一个账号的余额继续挂在名牌上。
    if (!getAccountToken()) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    el.textContent = `积分 ${this.points()}`;
  }

  #accept(data) {
    if (!data || typeof data !== 'object') return;
    this.data = data;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* 隐私模式忽略 */ }
    this.updateChip();
    // 通知主界面刷新自己的名牌光效 / 徽章（服务端只下发 equip，画由客户端负责）
    this.onStyle?.(this.data?.equip || {});
    if (this.isOpen) this.#render();
  }

  #send(t, extra = {}) {
    if (this.getSolo() || !this.net?.connected) {
      // 分两种原因说清楚：练习模式本来就不联机；联机入口是还没连上服务器。
      UI.toast(this.getSolo()
        ? '练习模式不能兑换，回主菜单进联机房间后再买'
        : '还没连上服务器，进联机房间后再买');
      return;
    }
    this.net.send({ t, ...extra });
  }

  #canBuy() { return !this.getSolo() && !!this.net?.connected; }

  #inv() { return this.data?.inv || {}; }

  #equip() { return this.data?.equip || {}; }

  /** 是否正穿着这件：徽章是数组（最多 3 枚），其它是单槽 */
  #wearing(it) {
    if (!it) return false;
    const eq = this.#equip();
    if (it.type === 'badge') return Array.isArray(eq.badges) && eq.badges.includes(it.key);
    return eq[it.type] === it.key;
  }

  #owned(key) { return Number(this.#inv()[key]) || 0; }

  #avatar() {
    return this.#avatarSrc();
  }

  /**
   * 头像字段可能是内置 id（'wave'）、自定义 dataURL，也可能已经是图片路径。
   * 直接把它丢进 <img src> 的话 'wave' 会当相对地址 404，预览里就是一块空白 —— 必须在这里翻译成真地址。
   */
  #avatarSrc() {
    const v = this.getAvatar?.();
    if (typeof v === 'string' && v) {
      if (isCustomAvatar(v)) return v;
      if (AVATAR_ART[v]) return AVATAR_ART[v];
      if (v.startsWith('/') || v.startsWith('data:image/') || v.startsWith('http')) return v;
    }
    return AVATAR_FALLBACK;
  }

  /** 当前（或试穿中）头像框的几何数据；没框时给一组「只有头像」的兜底值 */
  #frameGeo(frame) {
    return (frame?.img && FRAME_GEO[frame.key]) || null;
  }

  /**
   * 同心三层的尺寸：框画布 = 头像直径 / 镂空比（镂空正好卡住头像），
   * 光效 = 框那不透明外径 + 两倍露出宽度，再按 0.78 反推画布。
   * 没戴框时只按头像留一圈；没戴光效时同心块就收到框那么大，别在预览里空一大块。
   * 返回 { av, frame, fx, box } 四个 px，给 CSS 当变量用。
   */
  #heroSize(frame, hasFx = false) {
    const geo = this.#frameGeo(frame);
    const av = HERO_AVATAR;
    // 戴光效时把框的镂空放大一圈（HOLE_PAD），这圈空隙就是光效的位置：
    // 头像（里）→ 光床（中）→ 框（外），框永远在玩家头像之外，光效也不会压到脸。
    // 框紧贴头像：镂空＝头像直径，框只画在头像外侧
    const framePx = geo ? Math.round(av / (geo.hole * 0.99)) : av + 8;
    const artOut = geo ? framePx * geo.art : framePx;
    // 光效：装饰环内沿正好落在框外沿（重叠 1px 免得露白边）
    const fxPx = Math.min(HERO_MAX, Math.round((artOut + 1) / HALO_RING_IN));
    return { av, frame: framePx, fx: fxPx, box: Math.max(framePx, hasFx ? fxPx : 0) };
  }

  /** 当前分类 + 页签 + 搜索词过滤后的商品 */
  #list() {
    const inv = this.#inv();
    const equip = this.#equip();
    const pts = this.points();
    let arr = SHOP_ITEMS.filter((it) => this.cat === 'all' || it.type === this.cat);
    const q = this.q.trim();
    if (q) arr = arr.filter((it) => `${it.name}${it.desc}`.includes(q));
    if (this.filter === 'afford') arr = arr.filter((it) => !(Number(inv[it.key]) > 0) && pts >= it.cost);
    else if (this.filter === 'owned') arr = arr.filter((it) => (Number(inv[it.key]) || 0) > 0);
    else if (this.filter === 'equipped') arr = arr.filter((it) => this.#wearing(it));
    else if (this.filter === 'favorites') arr = arr.filter((it) => this.#favorites().has(it.key));
    return arr;
  }

  #favoriteKey() { return `rr-shop-favorites:${this.getName() || 'guest'}`; }
  #favorites() {
    try { return new Set(JSON.parse(localStorage.getItem(this.#favoriteKey()) || '[]').filter((k) => SHOP_MAP[k])); }
    catch { return new Set(); }
  }

  #render() {
    if (!this.root) return;
    const sub = this.root.querySelector('[data-ws="sub"]');
    const pts = this.root.querySelector('[data-ws="pts"]');
    if (pts) pts.textContent = this.points();
    // 没连服务器时这笔余额只是上次联机留下的缓存，标出来，别让玩家以为现在就能花
    const can = this.#canBuy();
    const note = this.root.querySelector('[data-ws="balnote"]');
    if (note) note.textContent = can ? '积分' : '积分·未联机';
    if (sub) {
      const name = this.getName() || '未登录';
      sub.textContent = can
        ? `账号 ${name} · 积分跟着账号走，换电脑也不丢`
        : this.getSolo()
          ? `账号 ${name} · 练习模式只读，进联机房间可兑换`
          : `账号 ${name} · 未联机，进联机房间后可兑换`;
    }
    this.root.querySelector('[data-ws="nav"]').innerHTML = this.#navView();
    this.root.querySelector('[data-ws="tabs"]').innerHTML = this.#tabsView();
    this.#renderMain();
    this.#renderSide();
    this.root.querySelector('[data-ws="foot"]').innerHTML = this.#footView();
    const q = this.root.querySelector('[data-ws="q"]');
    if (q && q.value !== this.q) q.value = this.q;
  }

  #renderSide() {
    const side = this.root?.querySelector('[data-ws="side"]');
    if (!side) return;
    side.innerHTML = this.#sideView();
    this.#syncShopPose();
    this.#syncShopOrnament();
  }

  /**
   * 商城预览室里的 3D 角色：只在「姿势」页签下挂载，
   * 复用大厅那套 LobbyCharPreview（同一角色 rig + 动作表）。
   */
  #syncShopPose() {
    const stage = this.root?.querySelector('[data-ws="posestage"]');
    if (!stage) {
      this.charPreview?.pause();
      return;
    }
    const picked = SHOP_MAP[this.picked];
    const poseKey = picked?.type === 'pose' ? picked.key : (this.#equip().pose || '');
    if (!this.charPreview) this.charPreview = new LobbyCharPreview();
    // 每次重绘都会换一个新的容器：把已有 canvas 搬过去，别重建 WebGL 上下文
    this.charPreview.attachStage(stage);
    this.charPreview.setCharacter(this.getCharacterId());
    this.charPreview.setPose(poseKey);
    this.charPreview.resume();
  }

  /**
   * 商城「试穿」的挂件 3D 预览：只有选中挂件卡时出现。
   * 与游戏内共用同一份 GLB，GLB 带骨骼动画就循环第一段。
   */
  #syncShopOrnament() {
    const stage = this.root?.querySelector('[data-ws="ornstage"]');
    const picked = SHOP_MAP[this.picked];
    if (!stage || picked?.type !== 'ornament') {
      this.ornPreview?.pause();
      return;
    }
    if (!this.ornPreview) this.ornPreview = new OrnamentPreview();
    this.ornPreview.attachStage(stage);
    this.ornPreview.setOrnament(picked.key);
    this.ornPreview.resume();
  }

  /** 每页固定两行：桌面 4 列 × 2 行，窄屏 2 列 × 2 行。
   *  之前一屏塞全部商品，行高被压到比卡片内容还矮，图标/角标就错位到下一行了。 */
  #pageSize() {
    return (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches) ? 4 : 8;
  }

  #pagerView(pages) {
    const nums = [];
    for (let i = 0; i < pages; i++) {
      nums.push(`<button type="button" class="${i === this.page ? 'on' : ''}" data-ws-page="${i}">${i + 1}</button>`);
    }
    return `<div class="ws-pager">
      <button type="button" data-ws-page="${Math.max(0, this.page - 1)}" ${this.page === 0 ? 'disabled' : ''}>‹</button>
      ${nums.join('')}
      <button type="button" data-ws-page="${Math.min(pages - 1, this.page + 1)}" ${this.page === pages - 1 ? 'disabled' : ''}>›</button>
    </div>`;
  }

  #renderMain() {
    const main = this.root?.querySelector('[data-ws="main"]');
    if (!main) return;
    if (this.view === 'bag') main.innerHTML = `<div class="ws-list">${this.#bagView()}</div>`;
    else if (this.view === 'log') main.innerHTML = `<div class="ws-list">${this.#logView()}</div>`;
    else {
      const list = this.#list();
      const size = this.#pageSize();
      const pages = Math.max(1, Math.ceil(list.length / size));
      if (this.page > pages - 1) this.page = pages - 1;
      if (this.page < 0) this.page = 0;
      // 只换当前页的卡片，picked / 右侧试穿保持不变，所以可以跨页选好了再点购买
      const slice = list.slice(this.page * size, this.page * size + size);
      main.innerHTML = `<div class="ws-grid">${this.#gridView(slice)}</div>${pages > 1 ? this.#pagerView(pages) : ''}`;
    }
  }

  #navView() {
    const counts = SHOP_ITEMS.reduce((m, it) => { m[it.type] = (m[it.type] || 0) + 1; return m; }, {});
    const cats = [
      ['all', '全部道具', '#FF8C61', SHOP_ITEMS.length],
      ['frame', '头像框', '#6FD6C2', counts.frame || 0],
      ['title', '称号', '#FFB36B', counts.title || 0],
      ['fx', '名牌光效', '#8FD9C0', counts.fx || 0],
      ['paint', '船体涂装', '#FF8C61', counts.paint || 0],
      ['badge', '徽章', '#B9A6F2', counts.badge || 0],
      ['nitroFx', '喷射尾焰', '#FF8C61', counts.nitroFx || 0],
      ['ornament', '随船摆件', '#FFA9C9', counts.ornament || 0],
      ['pose', '登场姿势', '#FFD166', counts.pose || 0],
      ['ticket', '道具券', '#B9A6F2', counts.ticket || 0],
    ];
    const ownedCount = SHOP_ITEMS.filter((it) => this.#owned(it.key) > 0).length;
    const on = (cond) => (cond ? ' act' : '');
    return `
      <div class="ws-nh">商 品 分 类</div>
      ${cats.map(([id, name, color, n]) => `
        <button class="ws-ni${on(this.view === 'shop' && this.cat === id)}" type="button" data-ws-cat="${id}">
          <span class="dot" style="background:${color}"></span>${name}<em>${n}</em>
        </button>`).join('')}
      <div class="ws-nsep"></div>
      <div class="ws-nh">我 的</div>
      <button class="ws-ni${on(this.view === 'bag')}" type="button" data-ws-view="bag">
        <span class="dot" style="background:#8FD9C0"></span>我的背包<em>${ownedCount}</em>
      </button>
      <button class="ws-ni${on(this.view === 'log')}" type="button" data-ws-view="log">
        <span class="dot" style="background:#FFD166"></span>积分明细
      </button>`;
  }

  #tabsView() {
    if (this.view === 'log') {
      return `<span class="ws-tab act" aria-hidden="true">积分流水</span>
        <span class="ws-tab" aria-hidden="true">最近 12 笔</span>`;
    }
    if (this.view === 'bag') {
      const n = SHOP_ITEMS.filter((it) => this.#owned(it.key) > 0).length;
      return `<span class="ws-tab act" aria-hidden="true">我的背包</span>
        <span class="ws-tab" aria-hidden="true">共 ${n} 件</span>`;
    }
    const filters = [['all', '全 部'], ['afford', '可兑换'], ['owned', '已拥有'], ['equipped', '使用中'], ['favorites', '收藏']];
    return filters.map(([id, name]) => (
      `<button class="ws-tab${this.filter === id ? ' act' : ''}" type="button" data-ws-filter="${id}">${name}</button>`
    )).join('');
  }

  #gridView(items) {
    const list = items || this.#list();
    if (!list.length) {
      return `<div class="ws-empty">这个条件下没有商品。<br>换个分类，或者点左侧「全部道具」再看看。</div>`;
    }
    return list.map((it) => this.#cardView(it)).join('');
  }

  #cardView(it) {
    const inv = this.#inv();
    const equip = this.#equip();
    const can = this.#canBuy();
    const pts = this.points();
    const owned = Number(inv[it.key]) || 0;
    const equipped = this.#wearing(it);
    const afford = pts >= it.cost;
    const ticket = it.type === 'ticket';
    const sel = this.picked === it.key;
    const favorite = this.#favorites().has(it.key);

    let badge = '';
    if (equipped) badge = '<b class="ws-badge own">使用中</b>';
    else if (owned > 0) badge = `<b class="ws-badge own">已拥有 ×${owned}</b>`;
    else if (ticket) badge = `<b class="ws-badge rank">${it.key === 'hex_support' ? '仅怪物房' : '仅道具赛'}</b>`;

    const badges = Array.isArray(equip.badges) ? equip.badges : [];
    let b1;
    if (equipped) {
      // 徽章可以点掉（切回背包），其它装备是单槽、点了没意义
      b1 = it.type === 'badge'
        ? `<button class="ws-b1" type="button" data-ws-equip="${it.key}" data-ws-slot="badge">摘 下</button>`
        : '<button class="ws-b1" type="button" disabled>使用中</button>';
    } else if (owned > 0) {
      b1 = it.type === 'badge' && badges.length >= 3
        ? '<button class="ws-b1" type="button" disabled>徽章已满</button>'
        : `<button class="ws-b1" type="button" data-ws-equip="${it.key}" data-ws-slot="${it.type}">装 备</button>`;
    } else if (!afford) {
      b1 = '<button class="ws-b1" type="button" disabled>积分不足</button>';
    } else if (!can) {
      // 积分够、但当前不能买：扣款必须由服务器做（ws 已连上且不是单人练习）。
      // 这里千万不能还写「购 买」再标灰 —— 玩家只会以为"我积分明明够了，是积分算错了"，
      // 所以直接把真正的原因写在按钮上，完整解释放 title。
      const why = this.getSolo() ? '练习模式不能兑换' : '还没连上服务器';
      b1 = `<button class="ws-b1" type="button" disabled title="${why}，进联机房间后即可购买">需联机</button>`;
    } else {
      b1 = `<button class="ws-b1" type="button" data-ws-buy="${it.key}">购 买</button>`;
    }

    const b2 = ticket
      ? '<button class="ws-b2" type="button" disabled>无外观</button>'
      : '<button class="ws-b2" type="button">试 穿</button>';

    const cls = `ws-card${sel ? ' sel' : ''}${equipped ? ' owned' : ''}${owned > 0 || afford ? '' : ' locked'}`;
    return `
      <article class="${cls}" data-ws-pick="${it.key}">
        <div class="ws-top t-${it.type}" style="--c:${it.color || '#D9A06B'}">
          ${badge}
          <button class="ws-favorite${favorite ? ' on' : ''}" type="button" data-ws-favorite="${it.key}" aria-pressed="${favorite}" aria-label="${favorite ? '取消收藏' : '收藏'}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21 3.7 12.7C-2 6.9 5.9 -1 12 5.3 18.1 -1 26 6.9 20.3 12.7Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg></button>
          <div class="ws-art">${this.#art(it)}</div>
        </div>
        <div class="ws-cardbody">
          <div class="ws-name">${esc(it.name)}</div>
          <div class="ws-desc">${esc(it.desc)}</div>
          <div class="ws-price${afford || owned ? '' : ' poor'}"><span class="ws-gem"></span>${it.cost.toLocaleString('en-US')}<i>积分</i></div>
          <div class="ws-btns">${b1}${b2}</div>
        </div>
      </article>`;
  }

  /** 商品插画：框/称号/光效/涂装/徽章/喷射走 PNG+JPG，券与兜底用 CSS/SVG */
  #art(it, size = 160) {
    const c = it.color || '#D9A06B';
    if (it.type === 'frame' && it.img) {
      // 托框 = 渐变光底 + 圆形头像 + 透明 PNG 框，三层叠出来（素材包交接口径）。
      // 头像尺寸跟着这张框的镂空走，否则小头像缩在框心里会空出一圈底。
      const canvas = size - 12;
      const geo = FRAME_GEO[it.key];
      const av = Math.round(canvas * (geo ? geo.hole : 0.58));
      return `<span class="ws-frame-view" style="--s:${size}px;--av:${av}px">
        <span class="ws-halo"></span>
        <span class="ws-ava"><img src="${esc(this.#avatarSrc())}" alt=""></span>
        <img class="ws-fimg" src="${esc(it.img)}" alt="${esc(it.name)}">
      </span>`;
    }
    if (it.type === 'fx') {
      // B 套：环心 alpha 掏空，名字压在中圈；没图才退回原来的 CSS 光效
      return it.img
        ? `<span class="ws-haloart"><img src="${esc(it.img)}" alt="${esc(it.name)}"><b style="--c:${c}">名牌光效</b></span>`
        : `<div class="ws-fxart" style="--c:${c}"><b style="--c:${c}">名牌光效</b></div>`;
    }
    if (it.type === 'paint') {
      return it.img
        ? `<img class="ws-boatimg" src="${esc(it.img)}" alt="${esc(it.name)}">`
        : `<div class="ws-paintart" style="--c:${c}"></div>`;
    }
    if (it.type === 'badge') {
      return it.img
        ? `<img class="ws-badgeimg" src="${esc(it.img)}" alt="${esc(it.name)}">`
        : BADGE_PLACEHOLDER
          ? `<img class="ws-badgeimg" src="${BADGE_PLACEHOLDER}" alt="${esc(it.name)}">`
          : `<div class="ws-badgeart" style="--c:${c}">${esc(it.glyph || '★')}</div>`;
    }
    if (it.type === 'title') {
      return it.img
        ? `<img class="ws-timg" src="${esc(it.img)}" alt="${esc(it.name)}">`
        : `<div class="ws-tpill" style="color:${c}">${esc(it.name)}</div>`;
    }
    if (it.type === 'nitroFx') {
      // 卡面是游戏内真实尾焰渲染截图（裁到喷口 + 火焰那一段）
      return it.img
        ? `<img class="ws-nimg" src="${esc(it.img)}" alt="${esc(it.name)}">`
        : `<div class="ws-nimg off"></div>`;
    }
    if (it.type === 'ornament') {
      // 棒棒糖 / 冰雪奖杯用模型实渲的透明底卡面；没有图才退回色块 + 单字
      return it.img
        ? `<img class="ws-ornimg" src="${esc(it.img)}" alt="${esc(it.name)}">`
        : BADGE_PLACEHOLDER
          ? `<img class="ws-ornimg" src="${BADGE_PLACEHOLDER}" alt="${esc(it.name)}">`
          : `<div class="ws-badgeart" style="--c:${c}">${esc(it.glyph || '饰')}</div>`;
    }
    if (it.type === 'pose') {
      // 卡面 = 对应角色的静止模型实渲图；老缓存没有 img 时退回文字牌
      return it.img
        ? `<img class="ws-poseimg" src="${esc(it.img)}" alt="${esc(it.name)}">`
        : `<div class="ws-tpill" style="color:${c}">${esc(it.name)}</div>`;
    }
    if (it.type === 'ticket') {
      const w = Math.round(size * 1.16);
      const h = Math.round(size * 0.7);
      return `<svg viewBox="0 0 200 112" width="${w}" height="${h}" aria-hidden="true">
        <rect x="8" y="18" width="184" height="76" rx="16" fill="#F7F0FF" stroke="#B9A6F2" stroke-width="4"/>
        <path d="M132 22 V90" stroke="#B9A6F2" stroke-width="3" stroke-dasharray="7 7"/>
        <circle cx="132" cy="18" r="9" fill="#F1EAFB" stroke="#B9A6F2" stroke-width="3"/>
        <circle cx="132" cy="94" r="9" fill="#F1EAFB" stroke="#B9A6F2" stroke-width="3"/>
        <text x="46" y="70" font-size="40" font-weight="900" fill="#8E78D9" font-family="Microsoft YaHei, sans-serif">券</text>
        <rect x="146" y="46" width="34" height="6" rx="3" fill="#CDBFF2"/>
        <rect x="146" y="60" width="22" height="6" rx="3" fill="#CDBFF2"/>
      </svg>`;
    }
    return `<svg viewBox="-14 -14 128 128" width="${size}" height="${size}" aria-hidden="true" style="overflow:visible">
      <circle cx="50" cy="50" r="36" fill="#FFEEE0"/>
      <circle cx="12" cy="12" r="4" fill="${c}"/><circle cx="88" cy="12" r="4" fill="${c}"/>
      <circle cx="12" cy="88" r="4" fill="${c}"/><circle cx="88" cy="88" r="4" fill="${c}"/>
      <circle cx="50" cy="50" r="36" fill="none" stroke="${c}" stroke-width="7"/>
      <circle cx="50" cy="50" r="27" fill="none" stroke="${c}" stroke-width="2.5" opacity=".55"/>
    </svg>`;
  }

  #bagView() {
    const q = this.q.trim();
    let items = SHOP_ITEMS.filter((it) => this.#owned(it.key) > 0);
    if (q) items = items.filter((it) => `${it.name}${it.desc}`.includes(q));
    if (!items.length) {
      return `<div class="ws-empty">背包还是空的。<br>去商城换点头像框和称号，或者先打一局赚积分。</div>`;
    }
    return items.map((it) => {
      const equipped = this.#wearing(it);
      return `
      <div class="ws-row" data-ws-pick="${it.key}">
        <div class="ws-art${it.type === 'title' ? ' wide' : ''}">${this.#art(it, 80)}</div>
        <div class="ws-row-t">
          <b>${esc(it.name)}<em>×${this.#owned(it.key)}</em></b>
          <span>${esc(it.desc)}</span>
        </div>
        ${it.type === 'ticket'
          ? `<span class="ws-tagp">${it.key === 'hex_support' ? '仅怪物房' : '仅联机道具赛'}</span>`
          : equipped
            // 已穿戴：每件都给出「取消装备」，穿不穿完全由玩家决定（徽章一次摘一枚）
            ? `<button class="ws-b1 ws-off" type="button" data-ws-unequip="${it.key}" data-ws-slot="${it.type}" title="取消装备，放回背包">卸 下</button>`
            : `<button class="ws-b1" type="button" data-ws-equip="${it.key}" data-ws-slot="${it.type}">装 备</button>`}
      </div>`;
    }).join('') + '<div class="ws-tail">装备会立刻保存到账号，换电脑登录同一账号仍在</div>';
  }

  #logView() {
    const log = this.data?.log || [];
    if (!log.length) {
      return `<div class="ws-empty">还没有流水。<br>打一局上榜，或者过一层海克斯就能看到第一笔。</div>`;
    }
    return log.map((e) => `
      <div class="ws-logrow">
        <i aria-hidden="true"></i>
        <b>${esc(e.d || e.mode || '积分变动')}</b>
        <span>${shortTime(e.at)}</span>
      </div>`).join('') + '<div class="ws-tail">只保留最近 12 笔积分变动</div>';
  }

  #sideView() {
    const equip = this.#equip();
    const picked = SHOP_MAP[this.picked];
    const frameKey = picked?.type === 'frame' ? picked.key : equip.frame;
    const titleKey = picked?.type === 'title' ? picked.key : equip.title;
    const frame = SHOP_MAP[frameKey];
    const title = SHOP_MAP[titleKey];
    const fx = SHOP_MAP[picked?.type === 'fx' ? picked.key : equip.fx];
    const paint = SHOP_MAP[picked?.type === 'paint' ? picked.key : equip.paint];
    const jet = SHOP_MAP[picked?.type === 'nitroFx' ? picked.key : equip.nitroFx];
    const orn = SHOP_MAP[picked?.type === 'ornament' ? picked.key : equip.ornament];
    const pose = SHOP_MAP[picked?.type === 'pose' ? picked.key : equip.pose];
    const badges = (Array.isArray(equip.badges) ? equip.badges : []).map((k) => SHOP_MAP[k]).filter(Boolean);
    const tickets = this.#owned('hex_ticket');
    const support = this.#owned('hex_support');
    const ticketText = [
      tickets ? `幸运券×${tickets}` : '',
      support ? `支援券×${support}` : '',
    ].filter(Boolean).join(' · ');
    const can = this.#canBuy();
    const lineImg = (it) => it?.img ? `<img class="ws-lineimg" src="${esc(it.img)}" alt="">` : '';
    const hero = this.#heroSize(frame, !!fx?.img);
    const avatarSrc = this.#avatarSrc();

    let act1;
    if (this.view !== 'shop') {
      // 背包 / 明细页没在挑商品，主按钮改成"回商城"，别留一个灰死的按钮
      act1 = `<button class="ws-act ws-a1" type="button" data-ws-cat="all">去商城逛逛</button>`;
    } else if (!picked) act1 = '<button class="ws-act ws-a1" type="button" disabled>先选一件商品</button>';
    else if (picked.type === 'ticket') {
      const need = picked.cost - this.points();
      act1 = can && need <= 0
        ? `<button class="ws-act ws-a1" type="button" data-ws-buy="${picked.key}">兑换 ${esc(picked.name)}</button>`
        : `<button class="ws-act ws-a1" type="button" disabled>${can ? `还差 ${need.toLocaleString('en-US')} 积分` : '联机后才能兑换'}</button>`;
    }
    else if (this.#wearing(picked)) act1 = '<button class="ws-act ws-a1" type="button" disabled>这件正穿着</button>';
    else if (this.#owned(picked.key) > 0) act1 = `<button class="ws-act ws-a1" type="button" data-ws-equip="${picked.key}" data-ws-slot="${picked.type}">穿上 ${esc(picked.name)}</button>`;
    else {
      const need = picked.cost - this.points();
      act1 = can && need <= 0
        ? `<button class="ws-act ws-a1" type="button" data-ws-buy="${picked.key}">购买 ${esc(picked.name)}</button>`
        : `<button class="ws-act ws-a1" type="button" disabled>${can ? `还差 ${need.toLocaleString('en-US')} 积分` : '联机后才能兑换'}</button>`;
    }

    const poseMode = this.sideMode === 'pose';
    const ornMode = !poseMode && picked?.type === 'ornament';
    return `
      <div class="ws-panel">
        <div class="ws-ph">
          <b>${poseMode ? '登场姿势' : ornMode ? '挂件试穿' : '穿搭预览'}</b>
          <div class="ws-side-tabs">
            <button type="button" class="${poseMode ? '' : 'on'}" data-ws-sidemode="fit">穿搭</button>
            <button type="button" class="${poseMode ? 'on' : ''}" data-ws-sidemode="pose">姿势</button>
          </div>
        </div>
        <div class="ws-stage${poseMode || ornMode ? ' pose' : ''}">
          ${poseMode ? `
          <div class="ws-posebox">
            <div class="ws-posestage" data-ws="posestage"></div>
            <div class="ws-posecap">
              <b>${esc(pose?.name || '角色默认庆祝动作')}</b>
              <span>${pose ? '装备后开局登台时播放' : '还没有装备登场姿势'}</span>
            </div>
          </div>` : ornMode ? `
          <div class="ws-posebox orn">
            <div class="ws-posestage" data-ws="ornstage"></div>
            <div class="ws-posecap">
              <b>${esc(orn?.name || '随船摆件')}</b>
              <span>拖动旋转 · 双击复位</span>
            </div>
          </div>` : `
          <div class="ws-plate">
            <!-- 同心三层：头像（里）→ 头像框（中）→ 名牌光效（外）。
                 框按素材镂空比放大，镂空＝头像直径；光效放大到比框外径再大一圈，
                 内侧被框压住，只在最外圈露出一层光。 -->
            <div class="ws-hero" style="width:${hero.box}px;height:${hero.box}px">
              ${fx?.img ? `<img class="ws-hero-fx" src="${esc(fx.img)}" alt="" style="width:${hero.fx}px;height:${hero.fx}px">` : ''}
              <button class="ws-av-wrap" type="button" data-ws-avatar="1" title="点击更换头像" aria-label="点击更换头像"
                style="width:${hero.frame}px;height:${hero.frame}px;--av:${hero.av}px;--c:${frame?.color || '#EFC49B'}">
                <span class="ws-av${frame?.img ? '' : ' bare'}" style="width:${hero.av}px;height:${hero.av}px"><img src="${esc(avatarSrc)}" alt=""></span>
                ${frame?.img ? `<img class="ws-av-frame" src="${esc(frame.img)}" alt="">` : ''}
              </button>
            </div>
            <div class="ws-plate-n${fx ? ` nfx ${fx.key}` : ''}"${fx ? ` style="--fx:${fx.color || '#EFC49B'}"` : ''}>${esc(this.getName() || '未命名船长')}</div>
            <span class="ws-plate-badges">${badgeChips(badges.map((b) => ({ ...b, imgSm: b.imgSm || b.img })))}</span>
            ${paint ? `<i class="ws-plate-paint" style="--c:${paint.color}"><b></b>${esc(paint.name)}</i>` : ''}
            ${title?.img
              ? `<img class="ws-ptitle-img" src="${esc(title.img)}" alt="${esc(title.name)}">`
              : '<i class="ws-plate-t off">未装备称号</i>'}
            ${jet?.img ? `<span class="ws-plate-jet"><img src="${esc(jet.img)}" alt="${esc(jet.name)}"></span>` : ''}
          </div>`}
        </div>
        <div class="ws-tags">
          <div class="ws-tagline"><span>头像框</span><b>${esc(frame?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>称 号</span><b>${esc(title?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>光 效</span><b>${lineImg(fx)}${esc(fx?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>涂 装</span><b>${lineImg(paint)}${esc(paint?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>徽 章</span><b>${badges.length ? badges.map((b) => `${lineImg(b)}${esc(b.name)}`).join(' / ') : '未装备'}</b></div>
          <div class="ws-tagline"><span>喷 射</span><b class="${jet ? '' : 'off'}">${esc(jet?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>挂 件</span><b class="${orn ? '' : 'off'}">${lineImg(orn)}${esc(orn?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>姿 势</span><b class="${pose ? '' : 'off'}">${esc(pose?.name || '未装备')}</b></div>
          <div class="ws-tagline"><span>道 具</span><b class="${ticketText ? '' : 'off'}">${ticketText || '无'}</b></div>
        </div>
        <div class="ws-acts">
          ${act1}
          <div class="ws-acts-row">
            <button class="ws-act ws-a2" type="button" data-ws-view="bag">我的背包</button>
            <button class="ws-act ws-a3" type="button" data-ws="rename">改 名</button>
          </div>
        </div>
      </div>`;
  }

  #footView() {
    const ownedCount = SHOP_ITEMS.filter((it) => this.#owned(it.key) > 0).length;
    const equipCount = SHOP_ITEMS.filter((it) => this.#wearing(it)).length;
    return `
      <span class="ws-count">共 <b>${SHOP_ITEMS.length}</b> 件 · 已拥有 <b>${ownedCount}</b> · 使用中 <b>${equipCount}</b></span>
      <span class="ws-spacer"></span>
      <span class="ws-pwd">每日可得上限 300</span>
      <button class="ws-go2" type="button" data-ws="log">积分明细</button>
      <button class="ws-linkbtn" type="button" data-ws="logout">退出登录</button>`;
  }
}

export const walletPanel = new WalletPanel();
