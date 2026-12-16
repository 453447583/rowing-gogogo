// 账号面板：登录 / 注册 / 备用码重置。用户选择"进游戏强制登录"，所以入口按钮先过这一关。
// 密码只发给服务器存盐 + scrypt 哈希；前端保存的只有登录 token。

import * as THREE from 'three';
import * as UI from './ui.js';
import { audio } from '../audio/AudioEngine.js';
import { CharacterRig } from '../game/CharacterRig.js';
import { CHARACTERS, DEFAULT_CHARACTER_ID } from '../data/characters.js';

const TOKEN_KEY = 'rr-account-token';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function getAccountToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function saveAccountToken(token) {
  try { localStorage.setItem(TOKEN_KEY, token || ''); } catch { /* 隐私模式忽略 */ }
}

export function clearAccountToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* 忽略 */ }
}

export class AccountPanel {
  constructor() {
    this.root = null;
    this.mode = 'login';
    this.pending = null;
    this.onSuccess = () => {};
    this.selectedCharacter = DEFAULT_CHARACTER_ID;
    this._charRig = null;
    this._charRaf = 0;
    this._charMounted = false;
  }

  init(opts = {}) {
    this.onSuccess = opts.onSuccess || this.onSuccess;
    this.root = document.getElementById('account-panel');
    if (!this.root) return this;
    this.root.innerHTML = `
      <div class="ac-card" role="dialog" aria-label="账号登录">
        <div class="ac-phead">
          <div>
            <div class="ac-t1">狂澜竞渡账号</div>
            <div class="ac-t2">积分与兑换物品跟着账号走，换电脑登录也不会丢</div>
          </div>
          <button class="ac-x" type="button" data-ac="close" title="返回主界面（不登录进不了游戏）">✕</button>
        </div>
        <div class="ac-body">
          <div class="ac-navs" data-ac="tabs"></div>
          <div class="ac-pane" data-ac="pane"></div>
        </div>
      </div>`;
    this.root.addEventListener('click', (e) => {
      const tab = e.target.closest?.('[data-ac-tab]');
      if (tab) { this.mode = tab.dataset.acTab; audio.play('uiClick', { gap: 0 }); this.#render(); return; }
      const close = e.target.closest?.('[data-ac="close"]');
      if (close) { this.pending = null; this.backupCode = ''; this.hide(); return; }
      // 小眼睛：切换密码明文，避免手机上输错又看不到
      const eye = e.target.closest?.('[data-ac="eye"]');
      if (eye) {
        const p = this.root.querySelector('[data-ac="pass"]');
        if (p) {
          p.type = p.type === 'password' ? 'text' : 'password';
          eye.classList.toggle('on', p.type === 'text');
        }
        return;
      }
      const pick = e.target.closest?.('[data-char-pick]');
      if (pick) {
        if (pick.disabled) return;
        this.selectedCharacter = pick.dataset.charPick;
        audio.play('uiClick', { gap: 0 });
        this.#render();
        return;
      }
      const submit = e.target.closest?.('[data-ac="submit"]');
      if (submit) { this.#submit(); return; }
      const again = e.target.closest?.('[data-ac="again"]');
      if (again) {
        // 备用码这一屏是「看完才继续」：玩家点掉它，才接着执行原先进游戏的动作
        this.backupCode = '';
        const fn = this.pending;
        this.pending = null;
        this.hide();
        if (fn) fn();
      }
    });
    this.#render();
    return this;
  }

  get isOpen() { return !!this.root && !this.root.classList.contains('hidden'); }

  show(pending = null) {
    if (!this.root) return;
    this.pending = pending;
    this.root.classList.remove('hidden');
    audio.play('uiOpen', { gap: 0 });
    this.#render();
  }

  hide() {
    if (!this.root) return;
    this.root.classList.add('hidden');
    this.#unmountCharPreview();
    audio.play('uiClose', { gap: 0 });
  }

  async #submit() {
    const user = this.root.querySelector('[data-ac="user"]')?.value.trim() || '';
    // 昵称只用于展示（房间 / 右上角）；用户名密码只当登录令牌，不进游戏界面
    const nick = this.root.querySelector('[data-ac="nick"]')?.value.trim() || '';
    const pass = this.root.querySelector('[data-ac="pass"]')?.value || '';
    const code = this.root.querySelector('[data-ac="code"]')?.value.trim() || '';
    const btn = this.root.querySelector('[data-ac="submit"]');
    // 只改 span 里的字：wood-btn 的排版靠 span，整块 textContent 覆盖会把样式冲掉
    const btnText = btn?.querySelector('span') || btn;
    const label = btnText?.textContent || '';
    const action = this.mode === 'register' ? 'register' : this.mode === 'reset' ? 'reset' : 'login';

    // 先做本地校验：不合格直接说明原因，别等服务器回包（旧版这里是"点了没反应"）
    if (!user) { this.#error('请先填用户名'); return; }
    if (this.mode === 'register' && !/^[\u4e00-\u9fa5A-Za-z0-9_]{3,16}$/.test(user)) {
      this.#error('用户名要 3~16 位，只能用中文 / 字母 / 数字 / 下划线');
      return;
    }
    if (this.mode === 'reset' && !code) { this.#error('请填注册时保存的一次性备用码'); return; }
    if (this.mode === 'register' && !nick) { this.#error('请给自己取一个昵称（进游戏显示的名字）'); return; }
    if (this.mode === 'register' && !/^[\u4e00-\u9fa5A-Za-z0-9_]{2,10}$/.test(nick)) {
      this.#error('昵称要 2~10 位，只能用中文 / 字母 / 数字 / 下划线');
      return;
    }
    if (pass.length < 6 || pass.length > 32) { this.#error('密码要 6~32 位'); return; }

    this.#error('');
    if (btn) btn.disabled = true;
    if (btnText) btnText.textContent = '处理中…';
    try {
      const body = action === 'reset' ? { user, code, pass }
        : action === 'register' ? { user, pass, nick, characterId: this.selectedCharacter } : { user, pass };
      const r = await fetch(`/auth/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      // 不是游戏服务器（比如开着 vite 开发服务器）时这里会拿到 404 / HTML，
      // 以前直接 .json() 抛异常，玩家只看到"点了没反应"。
      const text = await r.text();
      let out = null;
      try { out = JSON.parse(text); } catch { out = null; }
      if (!out) {
        this.#error(r.status === 404
          ? '这台服务器还没有账号接口（多半是旧进程）：请关掉服务器窗口，重新运行「启动服务器.bat」或 npm run server，再刷新页面。'
          : `服务器返回了非预期的内容（HTTP ${r.status}），请重启服务器后重试。`);
        return;
      }
      if (!out.ok) { this.#error(out.error || '操作失败'); return; }
      saveAccountToken(out.token);
      this.onSuccess?.(out);
      // 注册会给一枚一次性备用码：必须让玩家先看到它再进游戏。
      // 以前是"先 hide() 再渲染备用码"，码画在隐藏面板里，玩家永远拿不到。
      if (out.backupCode) {
        this.backupCode = out.backupCode;
        this.backupUser = user;
        this.mode = 'register';
        this.#render();
        return; // 等玩家点「我已保存」，由点击回调接着进游戏
      }
      this.hide();
      const fn = this.pending;
      this.pending = null;
      if (fn) fn();
    } catch (err) {
      this.#error(`连不上账号服务器（${err?.message || '网络错误'}）。确认服务器窗口还开着，再刷新页面重试。`);
    } finally {
      const b = this.root.querySelector('[data-ac="submit"]');
      if (b) b.disabled = false;
      const t = this.root.querySelector('[data-ac="submit"] span');
      if (t) t.textContent = label;
    }
  }

  /** 面板内的错误行：比角落 toast 更容易被看到，也不会被自动消失 */
  #error(msg) {
    const el = this.root?.querySelector('[data-ac="err"]');
    if (el) {
      el.textContent = msg || '';
      el.classList.toggle('on', !!msg);
    }
  }

  #render() {
    if (!this.root) return;
    const tabsEl = this.root.querySelector('[data-ac="tabs"]');
    const paneEl = this.root.querySelector('[data-ac="pane"]');
    const tabs = [['login', '登 录'], ['register', '注 册'], ['reset', '备用码找回']];
    tabsEl.innerHTML = tabs.map(([id, name]) => (
      `<button class="ac-nav${id === this.mode ? ' act' : ''}" type="button" data-ac-tab="${id}">${name}</button>`
    )).join('');
    if (this.backupCode) {
      paneEl.innerHTML = `
        <div class="ac-ok">
          <div class="ac-ok-t">注册成功</div>
          <p>请立刻保存这枚一次性备用码，它只能用来重置一次密码：</p>
          <div class="ac-code">${esc(this.backupCode)}</div>
          <p class="ac-note">账号：${esc(this.backupUser || '')}。离开这个页面后不会再显示。</p>
          <button class="wood-btn small" type="button" data-ac="again"><span>我已保存</span></button>
        </div>`;
      return;
    }
    const isReset = this.mode === 'reset';
    paneEl.innerHTML = `
      <div class="ac-form">
        ${this.mode === 'register' ? `
        <div class="ac-char-preview" data-ac="char">
          <div class="ac-char-stage" data-ac="char-stage"></div>
          <div class="ac-char-picks">
            ${Object.values(CHARACTERS).map((c) => `
              <button class="ac-char-pick${c.id === this.selectedCharacter ? ' act' : ''}" type="button"
                data-char-pick="${c.id}" ${c.locked ? 'disabled' : ''} title="${esc(c.desc || '')}">
                ${esc(c.name)}
              </button>`).join('')}
          </div>
        </div>` : ''}
        <div class="ac-lab">用户名</div>
        <div class="ac-field"><input data-ac="user" type="text" maxlength="16" autocomplete="username" placeholder="3~16 位，中文/字母/数字"></div>
        ${this.mode === 'register' ? `
        <div class="ac-lab">昵称</div>
        <div class="ac-field"><input data-ac="nick" type="text" maxlength="10" autocomplete="nickname" placeholder="2~10 位，进游戏显示的名字"></div>` : ''}
        ${isReset ? '<div class="ac-lab">备用码</div><div class="ac-field"><input data-ac="code" type="text" maxlength="16" autocomplete="off" placeholder="注册时保存的一次性备用码"></div>' : ''}
        <div class="ac-lab">${isReset ? '新密码' : '密码'}</div>
        <div class="ac-field">
          <input data-ac="pass" type="password" maxlength="32" autocomplete="${isReset ? 'new-password' : 'current-password'}" placeholder="6~32 位">
          <button class="ac-eye" type="button" data-ac="eye" title="显示 / 隐藏密码" aria-label="显示密码"></button>
        </div>
        <div class="ac-row">
          <button class="ac-btn" type="button" data-ac="submit"><span>${isReset ? '重置并登录' : this.mode === 'register' ? '注册并登录' : '登 录'}</span></button>
          <div class="ac-hint">${isReset ? '备用码用一次即作废' : this.mode === 'register' ? '注册即送备用码' : '首次登录自动建号'}</div>
        </div>
        <div class="ac-err" data-ac="err" role="alert"></div>
        <p class="ac-note">${isReset
          ? '· 备用码用过后立即作废；忘记密码且没有备用码时无法自助找回。'
          : this.mode === 'register'
            ? '· 注册后会给你一枚一次性备用码，请自己保存好 —— 忘记密码时只能靠它重置。'
            : '· 同一个账号在任何设备都能接着玩，积分不会被清空。'}</p>
      </div>`;
    if (this.mode === 'register') this.#mountCharPreview();
    else this.#unmountCharPreview();
  }

  /** 注册页的骨骼选角预览：角色站立/庆祝动作在这里循环播放。 */
  #mountCharPreview() {
    const stage = this.root?.querySelector?.('[data-ac="char-stage"]');
    if (!stage || (this._charStage === stage && this._charRig)) return;
    this.#unmountCharPreview();
    this._charStage = stage;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 190; canvas.height = 230;
      stage.appendChild(canvas);
      const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(190, 230, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a8f, 2.4));
      const dl = new THREE.DirectionalLight(0xffffff, 2.2);
      dl.position.set(2, 3, 3);
      scene.add(dl);
      const camera = new THREE.PerspectiveCamera(34, 190 / 230, 0.01, 50);
      camera.position.set(0, 0.9, 2.55);
      camera.lookAt(0, 0.62, 0);
      const rig = new CharacterRig({ scene, characterId: this.selectedCharacter, slot: 'register', autoAdd: true });
      this._charRig = rig;
      this._charRenderer = renderer;
      this._charScene = scene;
      this._charCamera = camera;
      const loop = () => {
        this._charRaf = requestAnimationFrame(loop);
        if (!this.isOpen || this.mode !== 'register') return;
        const now = performance.now();
        const dt = Math.min(0.05, (now - (this._charLast || now)) / 1000);
        this._charLast = now;
        rig.update(dt);
        renderer.render(scene, camera);
      };
      loop();
    } catch (err) {
      // 没 WebGL / 模型 404 时不能挡住注册流程
      console.warn('[account] 选角预览不可用:', err?.message || err);
      this.#unmountCharPreview();
    }
  }

  #unmountCharPreview() {
    if (this._charRaf) cancelAnimationFrame(this._charRaf);
    this._charRaf = 0;
    this._charRig?.dispose();
    this._charRig = null;
    this._charRenderer?.dispose();
    this._charRenderer = null;
    this._charScene = null;
    this._charCamera = null;
    this._charLast = 0;
    if (this._charStage) this._charStage.innerHTML = '';
    this._charStage = null;
  }
}

export const accountPanel = new AccountPanel();
