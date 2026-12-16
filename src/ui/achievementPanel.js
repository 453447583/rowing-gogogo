// 成就殿堂：小店顶部「成就」页签打开的全屏层。
// 数据全部来自服务器 ach 快照；这里只负责展示、详情弹窗、中央解锁提示和结算汇总。

import {
  ACHIEVEMENTS, ACH_CATEGORIES, ACH_BY_ID, achIconSrc,
} from '../data/achievements.js';
import { getAccountToken, accountPanel } from './accountPanel.js';
import { audio } from '../audio/AudioEngine.js';

const CACHE_KEY = 'rr-ach-cache';
const CAT_ORDER = ACH_CATEGORIES.map((c) => c.id);

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function dateText(at) {
  if (!at) return '';
  try { return new Date(at).toLocaleDateString('zh-CN'); } catch { return ''; }
}

function progressText(def, item) {
  const cur = Number(item?.cur) || 0;
  if (def.lowerIsBetter) {
    return cur > 0 ? `当前 ${cur.toFixed(1)} ${def.unit || ''} / 目标 ${def.goal}` : `目标 ≤ ${def.goal} 秒`;
  }
  if (def.metric === 'race_map_wins') return `已征服 ${Math.min(cur, def.goal)}/${def.goal} 张地图`;
  return `${Math.min(cur, def.goal)}/${def.goal}`;
}

function statusText(def, item) {
  if (item?.at) return `已解锁 · ${dateText(item.at)}`;
  if (def.hidden) return '隐藏成就';
  return '未解锁';
}

class AchievementPanel {
  constructor() {
    this.root = null;
    this.toastLayer = null;
    this.net = null;
    this.data = null;
    this.cat = CAT_ORDER[0] || 'race';
    this.recentUnlocks = [];
    this.detailId = '';
    this.#loadCache();
  }

  init(opts = {}) {
    this.net = opts.net || null;
    this.getName = opts.getName || (() => '');
    this.getSolo = opts.getSolo || (() => false);
    this.root = document.getElementById('achievement-panel');
    if (!this.root) {
      this.root = document.createElement('div');
      this.root.id = 'achievement-panel';
      this.root.className = 'hidden';
      document.body.appendChild(this.root);
    }
    this.root.innerHTML = `
      <div class="ach-shell" role="dialog" aria-label="成就殿堂">
        <header class="ach-head">
          <div class="ach-brand">
            <span class="ach-logo" aria-hidden="true">🏆</span>
            <div><b>成就殿堂</b><i data-ach="sub">联机与局域网成绩都记在这里</i></div>
          </div>
          <div class="ach-overview" data-ach="overview"></div>
          <button class="ach-x" type="button" data-ach-close aria-label="关闭">×</button>
        </header>
        <div class="ach-trophy" data-ach="trophy"></div>
        <div class="ach-body">
          <aside class="ach-cats" data-ach="cats"></aside>
          <main class="ach-main" data-ach="main"></main>
        </div>
        <div class="ach-detail hidden" data-ach="detail" role="dialog" aria-label="成就详情"></div>
        <div class="ach-detail hidden" data-ach="board" role="dialog" aria-label="成就榜"></div>
      </div>`;
    this.toastLayer = document.getElementById('ach-toast-layer');
    if (!this.toastLayer) {
      this.toastLayer = document.createElement('div');
      this.toastLayer.id = 'ach-toast-layer';
      document.body.appendChild(this.toastLayer);
    }

    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) { this.close(); return; }
      if (e.target.closest?.('[data-ach-close]')) { this.close(); return; }
      if (e.target.closest?.('[data-ach-detail-close]')) { this.#closeDetail(); return; }
      if (e.target.closest?.('[data-ach-board]')) { this.#renderBoard(); return; }
      if (e.target.closest?.('[data-ach-share]')) { this.#share(); return; }
      const cat = e.target.closest?.('[data-ach-cat]');
      if (cat) {
        this.cat = cat.dataset.achCat;
        audio.play('uiClick', { gap: 0 });
        this.#render();
        return;
      }
      const card = e.target.closest?.('[data-ach-card]');
      if (card) {
        this.detailId = card.dataset.achCard;
        audio.play('uiClick', { gap: 0 });
        this.#renderDetail();
        return;
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen) return;
      if (this.detailId) this.#closeDetail();
      else this.close();
    });

    this.net?.on?.('ach', (e) => this.accept(e.detail));
    this.net?.on?.('achUnlock', (e) => this.acceptUnlock(e.detail));
    const refresh = () => { if (this.isOpen) this.net?.send?.({ t: 'achGet' }); };
    this.net?.on?.('welcome', refresh);
    this.net?.on?.('reconnected', refresh);
    return this;
  }

  get isOpen() {
    return !!this.root && !this.root.classList.contains('hidden');
  }

  #loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) this.data = JSON.parse(raw);
    } catch { /* 隐私模式忽略 */ }
  }

  #saveCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(this.data)); } catch { /* 忽略 */ }
  }

  open() {
    if (!this.root) return;
    if (!getAccountToken()) {
      accountPanel.show(() => this.open());
      return;
    }
    this.root.classList.remove('hidden');
    this.#render();
    audio.play('uiOpen', { gap: 0 });
    if (this.net?.connected) this.net.send({ t: 'achGet' });
    else if (!this.getSolo()) this.net?.send?.({ t: 'achGet' });
  }

  close() {
    this.#closeDetail();
    this.root?.classList.add('hidden');
  }

  #closeDetail() {
    this.detailId = '';
    this.root?.querySelector('[data-ach="detail"]')?.classList.add('hidden');
    this.root?.querySelector('[data-ach="board"]')?.classList.add('hidden');
  }

  accept(snapshot) {
    if (!snapshot || snapshot.ok === false) return;
    this.data = snapshot;
    this.#saveCache();
    if (this.isOpen) this.#render();
  }

  acceptUnlock(detail) {
    if (detail?.snapshot) this.accept(detail.snapshot);
    const items = Array.isArray(detail?.items) ? detail.items : [];
    for (const it of items) {
      const def = ACH_BY_ID[it.id];
      if (!def) continue;
      this.recentUnlocks.push({ ...it, def });
      this.#showToast(def, it);
    }
    if (this.isOpen) this.#render();
    // 结算页已经打开时，迟到的解锁包也要补进汇总。
    if (!document.getElementById('results')?.classList.contains('hidden')) {
      this.renderSummary('results-achievements');
    }
    if (!document.getElementById('boss-end')?.classList.contains('hidden')) {
      this.renderSummary('boss-end-ach');
    }
  }

  #showToast(def, it) {
    if (!this.toastLayer) return;
    const el = document.createElement('div');
    el.className = 'ach-toast';
    el.innerHTML = `
      <div class="ach-toast-ico"><img src="${esc(achIconSrc(def))}" alt=""></div>
      <div class="ach-toast-copy">
        <b>${esc(def.name)}</b>
        <span>+${Number(it.points ?? def.points) || 0} 积分</span>
      </div>`;
    this.toastLayer.appendChild(el);
    audio.play('uiOpen', { gap: 0 });
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 320);
    }, 2600);
  }

  /** 结算页汇总：解锁提示在局内已经弹过，这里再列一遍，避免玩家没看见。 */
  renderSummary(targetId) {
    const box = document.getElementById(targetId);
    if (!box) return;
    if (!this.recentUnlocks.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const list = this.recentUnlocks.slice();
    this.recentUnlocks.length = 0;
    box.innerHTML = `
      <div class="ach-sum-title">本局解锁 ${list.length} 个成就</div>
      <div class="ach-sum-list">
        ${list.map(({ def }) => `
          <div class="ach-sum-item">
            <img src="${esc(achIconSrc(def))}" alt="">
            <span>${esc(def.name)}</span>
            <b>+${def.points}</b>
          </div>`).join('')}
      </div>`;
    box.classList.remove('hidden');
  }

  #render() {
    if (!this.root) return;
    const d = this.data || {};
    const done = Number(d.unlocked) || 0;
    const total = Number(d.total) || ACHIEVEMENTS.length;
    const pct = Math.round((Number(d.completion) || 0) * 100);
    const rank = Number(d.rank) || 0;
    const overview = this.root.querySelector('[data-ach="overview"]');
    if (overview) {
      overview.innerHTML = `
        <span><i>完成度</i><b>${pct}%</b><em>${done}/${total}</em></span>
        <span><i>成就等级</i><b>Lv.${Number(d.level) || 1}</b><em>${Number(d.points) || 0} 点</em></span>
        <span class="ach-rank-card" data-ach-board title="查看成就榜"><i>全服排名</i><b>${rank ? `#${rank}` : '--'}</b><em>${Number(d.totalPlayers) ? `共 ${d.totalPlayers} 人 · 点开榜单` : '联机后统计'}</em></span>`;
    }
    this.#renderTrophy(d);
    this.#renderCats(d);
    this.#renderList(d);
  }

  #renderTrophy(d) {
    const box = this.root.querySelector('[data-ach="trophy"]');
    if (!box) return;
    const items = d.items || {};
    box.innerHTML = `
      <div class="ach-trophy-label">奖杯柜</div>
      <div class="ach-trophy-row">
        ${ACHIEVEMENTS.map((def) => {
    const at = items[def.id]?.at;
    const hidden = def.hidden && !at;
    return `<button class="ach-trophy-slot${at ? ' on' : ''}${hidden ? ' secret' : ''}" type="button"
      data-ach-card="${def.id}" title="${esc(at ? def.name : hidden ? '隐藏成就' : '未解锁')}">
      ${hidden ? '<span>?</span>' : `<img src="${esc(achIconSrc(def))}" alt="">`}
    </button>`;
  }).join('')}
      </div>`;
  }

  #renderCats(d) {
    const box = this.root.querySelector('[data-ach="cats"]');
    if (!box) return;
    const items = d.items || {};
    box.innerHTML = `
      <div class="ach-cat-h">成 就 分 类</div>
      ${ACH_CATEGORIES.map((cat) => {
    const list = ACHIEVEMENTS.filter((a) => a.cat === cat.id);
    const got = list.filter((a) => items[a.id]?.at).length;
    return `<button class="ach-cat${this.cat === cat.id ? ' act' : ''}" type="button" data-ach-cat="${cat.id}">
      <span class="dot" style="background:${cat.color}"></span>${cat.name}<em>${got}/${list.length}</em>
    </button>`;
  }).join('')}`;
  }

  #renderList(d) {
    const box = this.root.querySelector('[data-ach="main"]');
    if (!box) return;
    const items = d.items || {};
    const list = ACHIEVEMENTS.filter((a) => a.cat === this.cat);
    box.innerHTML = `
      <div class="ach-main-head">
        <b>${esc(ACH_CATEGORIES.find((c) => c.id === this.cat)?.name || '')}</b>
        <span>${items && this.cat ? `本分类 ${list.filter((a) => items[a.id]?.at).length}/${list.length}` : ''}</span>
      </div>
      <div class="ach-grid">
        ${list.map((def) => this.#cardHtml(def, items[def.id] || {})).join('')}
      </div>`;
  }

  #cardHtml(def, item) {
    const at = Number(item.at) || 0;
    const hidden = def.hidden && !at;
    const cur = Number(item.cur) || 0;
    const ratio = Math.max(0, Math.min(1, Number(item.p) || 0));
    const name = hidden ? '???' : def.name;
    const desc = hidden ? '隐藏成就，解锁后揭晓' : def.desc;
    return `<article class="ach-card${at ? ' done' : ''}${hidden ? ' secret' : ''}" data-ach-card="${def.id}">
      <div class="ach-card-ico">${hidden ? '<span>?</span>' : `<img src="${esc(achIconSrc(def))}" alt="">`}</div>
      <div class="ach-card-copy">
        <div class="ach-card-top"><b>${esc(name)}</b><em>${at ? '已解锁' : def.hidden ? '隐藏' : '未解锁'}</em></div>
        <p>${esc(desc)}</p>
        <div class="ach-bar"><i style="width:${(ratio * 100).toFixed(1)}%"></i></div>
        <div class="ach-card-meta">
          <span>${hidden ? '奖励待揭晓' : `+${def.points} 积分`}</span>
          <span>${hidden ? progressText(def, item) : (at ? dateText(at) : progressText(def, item))}</span>
        </div>
      </div>
    </article>`;
  }

  #renderDetail() {
    const box = this.root?.querySelector('[data-ach="detail"]');
    const def = ACH_BY_ID[this.detailId];
    if (!box || !def) return;
    const item = this.data?.items?.[def.id] || {};
    const at = Number(item.at) || 0;
    const hidden = def.hidden && !at;
    const ratio = Math.max(0, Math.min(1, Number(item.p) || 0));
    box.innerHTML = `
      <div class="ach-detail-card" role="dialog" aria-label="成就详情">
        <button class="ach-detail-x" type="button" data-ach-detail-close aria-label="关闭">×</button>
        <div class="ach-detail-ico">${hidden ? '<span>?</span>' : `<img src="${esc(achIconSrc(def))}" alt="">`}</div>
        <div class="ach-detail-copy">
          <h3>${esc(hidden ? '???' : def.name)}</h3>
          <p>${esc(hidden ? '隐藏成就，解锁后揭晓' : def.desc)}</p>
          <div class="ach-detail-row"><span>进度</span><b>${esc(hidden ? '???' : progressText(def, item))}</b></div>
          <div class="ach-bar big"><i style="width:${(ratio * 100).toFixed(1)}%"></i></div>
          <div class="ach-detail-row"><span>奖励</span><b>${hidden ? '待揭晓' : `+${def.points} 积分 / 成就点`}</b></div>
          <div class="ach-detail-row"><span>状态</span><b>${esc(statusText(def, item))}</b></div>
          <div class="ach-detail-actions">
            <button class="ach-share" type="button" data-ach-share ${hidden ? 'disabled' : ''}>复制分享文案</button>
            <button class="ach-detail-close" type="button" data-ach-detail-close>关闭</button>
          </div>
        </div>
      </div>`;
    box.classList.remove('hidden');
  }

  #renderBoard() {
    const box = this.root?.querySelector('[data-ach="board"]');
    if (!box) return;
    const d = this.data || {};
    const top = Array.isArray(d.top) ? d.top : [];
    const rank = Number(d.rank) || 0;
    box.innerHTML = `
      <div class="ach-detail-card ach-board-card" role="dialog" aria-label="成就榜">
        <button class="ach-detail-x" type="button" data-ach-detail-close aria-label="关闭">×</button>
        <div class="ach-board-head">
          <h3>成就榜</h3>
          <span>全服前 50 · 按成就点数排序</span>
        </div>
        <div class="ach-board-list">
          ${top.length ? top.map((row) => `
            <div class="ach-board-row${row.me ? ' me' : ''}">
              <b class="rk">#${row.rank}</b>
              <span class="nm">${esc(row.n || '无名船长')}${row.me ? '<em>我</em>' : ''}</span>
              <span class="lv">Lv.${row.level}</span>
              <span class="pt">${row.pts} 点</span>
              <span class="dn">${row.done}/${ACHIEVEMENTS.length}</span>
            </div>`).join('') : '<div class="ach-board-empty">联机完成对局后，这里会开始统计全服排名。</div>'}
        </div>
        ${rank > 50 ? `<div class="ach-board-me">我的排名：#${rank} · ${Number(d.points) || 0} 点</div>` : ''}
      </div>`;
    box.classList.remove('hidden');
  }

  async #share() {
    const def = ACH_BY_ID[this.detailId];
    if (!def) return;
    const item = this.data?.items?.[def.id] || {};
    if (def.hidden && !item.at) return;
    const text = `我在《狂澜竞渡》解锁了成就「${def.name}」：${def.desc}${item.at ? `（${dateText(item.at)}）` : ''}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch { ok = false; }
    }
    const btn = this.root?.querySelector('[data-ach-share]');
    if (btn) btn.textContent = ok ? '已复制' : '复制失败';
    setTimeout(() => { if (btn?.isConnected) btn.textContent = '复制分享文案'; }, 1500);
  }
}

export const achievementPanel = new AchievementPanel();
