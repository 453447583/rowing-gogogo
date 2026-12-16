// LOL 风格血条绘制（嚎哭深渊参考图）：
//   深色描边 + 阵营色填充 + 细高光 + 中间血量数字，塔/水晶更宽更厚。
//   纯 canvas 2D，供玩家头顶血条（ArenaPvpMode）与 NPC 血条（PvpLaneSystem）共用。
//
// 不依赖任何外部图片；传入 ctx 和尺寸即可画。返回是否需要重绘的签名由调用方管。

const TEAM_FILL = {
  blue: { a: '#3f7fd6', b: '#6cb6ff' },
  red: { a: '#b8352c', b: '#ff6a5a' },
  neutral: { a: '#8a929c', b: '#c8d2dc' },
};

/**
 * 画一条 LOL 风格血条。
 * @param ctx CanvasRenderingContext2D
 * @param o {w,h,ratio,team,label,showText,fontPx,border,glow,delayRatio,level}
 *   delayRatio：黄色延迟掉血条（> ratio 时，当前血右侧露出的那段黄色），
 *   level：血条左侧等级数字（头顶血条用）。
 */
export function drawLolBar(ctx, o) {
  const {
    w, h, ratio = 1, team = 'neutral', label = '',
    showText = true, fontPx = 0, border = true, glow = false, padLeft = 0,
    delayRatio = 0, level = null,
  } = o;
  if (!ctx) return;
  const r = Math.max(0, Math.min(1, ratio));
  ctx.clearRect(0, 0, w, h);

  // 外描边（深色底）
  const pad = border ? 2 : 0;
  const bx = pad + padLeft, by = pad, bw = w - pad * 2 - padLeft, bh = h - pad * 2;
  ctx.fillStyle = 'rgba(6,10,18,0.85)';
  ctx.fillRect(bx, by, bw, bh);

  // 填充槽底（未掉血部分的暗色）
  const innerX = bx + 1, innerY = by + 1;
  const innerW = bw - 2, innerH = bh - 2;
  ctx.fillStyle = 'rgba(28,36,48,0.9)';
  ctx.fillRect(innerX, innerY, innerW, innerH);

  // 黄色延迟掉血条：掉血瞬间旧血量那一段先留一秒黄色，再收缩到当前血量（LOL 口径）。
  const dr = Math.max(r, Math.min(1, delayRatio));
  if (dr > r + 0.002) {
    const yellowW = Math.round(innerW * (dr - r));
    const g2 = ctx.createLinearGradient(innerX, innerY, innerX, innerY + innerH);
    g2.addColorStop(0, '#ffe9a8');
    g2.addColorStop(1, '#e0a83c');
    ctx.fillStyle = g2;
    ctx.fillRect(innerX + Math.round(innerW * r), innerY, yellowW, innerH);
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.fillRect(innerX + Math.round(innerW * r), innerY, yellowW, Math.max(1, innerH * 0.18));
  }

  // 当前血量渐变
  const pal = TEAM_FILL[team] || TEAM_FILL.neutral;
  const fillW = Math.max(0, Math.round(innerW * r));
  if (fillW > 0) {
    const grad = ctx.createLinearGradient(innerX, innerY, innerX, innerY + innerH);
    grad.addColorStop(0, pal.b);
    grad.addColorStop(0.5, pal.a);
    grad.addColorStop(1, pal.a);
    ctx.fillStyle = grad;
    ctx.fillRect(innerX, innerY, fillW, innerH);
    // 顶部细高光
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(innerX, innerY, fillW, Math.max(1, innerH * 0.18));
    // 右端亮边
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(innerX + fillW - 1, innerY, 1, innerH);
  }

  // 分段刻度（LOL 血条每 25% 一道细线）
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let i = 1; i < 4; i++) {
    ctx.fillRect(innerX + Math.round(innerW * i / 4), innerY, 1, innerH);
  }

  // 外框线
  if (border) {
    ctx.strokeStyle = glow ? 'rgba(150,205,255,0.85)' : 'rgba(0,0,0,0.9)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx + 0.75, by + 0.75, bw - 1.5, bh - 1.5);
  }

  // 血量数字 / 名称
  if (showText && label) {
    ctx.font = `bold ${fontPx || Math.round(h * 0.62)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(0,0,0,0.9)';
    const textX = padLeft + (w - padLeft) / 2;
    ctx.strokeText(label, textX, h / 2 + 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, textX, h / 2 + 0.5);
  }
}

/** 按队伍取主色（HUD 小图标染色用）。 */
export function teamHex(team) {
  return team === 'red' ? '#ff6a5a' : team === 'blue' ? '#6cb6ff' : '#c8d2dc';
}

// ---- 头像缓存（头顶血条左侧小头像）----
const AVATAR_BY_CHAR = {
  girl01: 'char_cherry.webp',
  boy01: 'char_yinlin.webp',
  yaoshi01: 'char_linglong.webp',
  shushi01: 'char_warlock.webp',
};
const avatarCache = new Map();

/** 取角色头像 Image（异步加载一次后缓存），失败返回 null。 */
export function getAvatar(characterId) {
  const file = AVATAR_BY_CHAR[characterId] || AVATAR_BY_CHAR.girl01;
  if (avatarCache.has(file)) return avatarCache.get(file);
  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.onload = () => avatarCache.set(file, img);
  img.src = `/icons/avatars/${file}`;
  avatarCache.set(file, null); // 先占位，避免重复请求
  return null;
}

/** 在头像右上角画等级徽章（头顶血条左边显示等级，对齐嚎哭深渊参考图）。 */
export function drawLevelBadge(ctx, level, cx, cy) {
  if (!ctx || !Number.isFinite(level)) return;
  const r = 9;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8,16,28,0.95)';
  ctx.fill();
  ctx.strokeStyle = '#ffd98a';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  const t = String(Math.round(level));
  ctx.strokeText(t, cx, cy + 0.5);
  ctx.fillStyle = '#ffe9b3';
  ctx.fillText(t, cx, cy + 0.5);
  ctx.restore();
}

/** 在血条左侧画圆形头像；返回头像占用的宽度。 */
export function drawAvatar(ctx, characterId, cx, cy, r, team) {
  const img = getAvatar(characterId);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8,14,24,0.9)';
  ctx.fill();
  ctx.strokeStyle = team === 'red' ? '#ff6a5a' : '#6cb6ff';
  ctx.lineWidth = 2;
  ctx.stroke();
  if (img && img.complete && img.naturalWidth) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2);
    ctx.clip();
    ctx.drawImage(img, cx - r + 1.5, cy - r + 1.5, (r - 1.5) * 2, (r - 1.5) * 2);
    ctx.restore();
  }
  ctx.restore();
  return r * 2;
}
