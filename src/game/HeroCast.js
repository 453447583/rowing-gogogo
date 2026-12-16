/**
 * 下车角色技能的「动画事件帧」与「施法锁定窗口」。
 *
 * 对齐 3A 做法（UE AnimMontage + AnimNotify / GAS）：
 * 1) 默认站定施法：技能一旦起手，移动/转向/跳跃在本招的主动作窗口内全部锁死，
 *    明确允许位移的招（dashToBoss / leap）由技能自己写位置，不交给 WASD。
 * 2) 特效与伤害挂在「动画时间轴」上，而不是释放瞬间一次性 setTimeout 出来。
 *    GLB 没有 Notify 轨道，这里用 CharacterRig 的 AnimationAction.time（秒）当事件帧，
 *    由 BossMode 每帧比对；动画停/被取消时事件自然不再触发，不会残留刀光。
 * 3) 表现与结算共用同一个事件帧，但结算仍走 BossMode 的权威伤害链路。
 * 4) 2026-12-06：升级为统一时间轴。每招除了 beats，还带 fxEnd / recoverAt / endPolicy：
 *    动作释放点与最后一段特效结束对齐，逃/飞行的飞行体例外（出射后短暂收势即可）。
 *
 * 事件帧只按「主动作窗口」排布，不覆盖 Blender 片段尾部的慢收尾：
 * 之前 1-6 被观感成「没动作」，就是因为时间轴被 2~4s 收尾稀释。
 *
 * 2026-12-10 用户口径：命中帧改为「按动画时长百分比」——
 * 技能数据用 beatPct（0~1）描述命中时刻，换动作/换角色自动适配；
 * 需要精确卡帧的招仍可用 beatAt（秒）覆盖。recoverPct 控制收势至少播到 clip 的多少，
 * 避免长动作在命中后立刻被切回站姿。
 */

/** 生成一招的事件帧（秒，相对动画起点）。 */
export function buildCastBeats(skill, duration, kind = 'melee') {
  const D = Math.max(0.6, Number(duration) || 1.8);
  const hits = Math.max(1, skill.multiHit || 1);
  const beats = [];

  if (kind === 'beam') {
    // 与 ArrowFx.beam / SkillFx.charge 的 0.35s 蓄力对齐：蓄满才出光束。
    // F 协同这种演出技可以显式给 castAt=0.85，等施法动作抬起武器后再出射。
    const at = Number(skill?.castAt ?? Math.min(0.35, D * 0.45));
    beats.push({ at: Math.min(D, Math.max(0, at)), kind: 'beam', index: 0 });
  } else if (kind === 'bow') {
    // 拉弓动作到位后才离弦；飞行体由 ArrowFx 自己推进，命中时再结算。
    const at = skill.beatAt || D * skill.beatPct || Math.min(0.12, D * 0.25);
    beats.push({ at: Math.min(D * 0.95, Math.max(0, at)), kind: 'shoot', index: 0 });
  } else if (kind === 'heal') {
    // 药师：治疗在法杖抬到位后落地（0.35~0.45s），不再开局 0.1s 就结算；
    // 这样杖还没抬起来、治疗光环已经出完的错位不会再出现。
    const at = Number(skill?.beatAt) > 0
      ? Number(skill.beatAt)
      : Math.min(0.45, Math.max(0.35, D * 0.5));
    beats.push({ at: Math.min(D, Math.max(0, at)), kind: 'heal', index: 0 });
  } else if (hits > 1 && skill.hitGap > 0) {
    const clips = skill.comboClips;
    const first = skill.beatAt || 0.08;
    for (let index = 0; index < hits; index++) {
      const at = first + index * skill.hitGap;
      beats.push({ at, kind: 'slash', index, ...(clips?.[index] ? { clip: clips[index] } : {}) });
    }
  } else {
    // 多段斩：把每一刀压进主动作窗口，不再按旧的 0.28/0.34s 均匀铺到收尾里。
    const active = Math.min(D * 0.72, 0.16 + hits * 0.17);
    for (let i = 0; i < hits; i++) {
      // 单段技：优先 beatAt（秒）→ beatPct（动画百分比）→ 默认百分比。
      // 默认百分比按技能类型区分：法术 38%、近战 32%，比固定 0.12s 更贴动作峰值。
      const pct = Number(skill?.beatPct);
      const singleAt = Number(skill?.beatAt) > 0
        ? Math.min(D, Math.max(0, Number(skill.beatAt) || 0))
        : pct > 0
          ? Math.min(D * 0.95, Math.max(D * 0.05, D * pct))
          : Math.min(D * 0.95, D * (skill?.type === 'magic' ? 0.38 : 0.32));
      const at = hits === 1
        ? singleAt
        : 0.06 + (active - 0.06) * (i / (hits - 1));
      beats.push({ at, kind: 'slash', index: i });
    }
  }
  return beats;
}

/** 技能结束策略：align=特效结束即收势；projectile=出射后短收势，飞行体继续；auto=动作自然播完。 */
export const CAST_END = {
  ALIGN: 'align',
  PROJECTILE: 'projectile',
  AUTO: 'auto',
};

function defaultEndPolicy(kind) {
  if (kind === 'bow' || kind === 'heal') return CAST_END.PROJECTILE;
  if (kind === 'beam' || kind === 'melee') return CAST_END.ALIGN;
  return CAST_END.AUTO;
}

function defaultFxLife(kind) {
  if (kind === 'melee') return 0.45;   // 与 hitFx/cone 的短爆点同量级
  if (kind === 'bow') return 0.25;     // 弓只需收弓，箭矢/毒池是独立飞行体
  if (kind === 'heal') return 0.2;     // 治疗光环落在目标身上，不占施法姿态
  return 0.9;
}

/**
 * 统一技能时间轴：beats 管事件，fxEnd 管最后特效，recoverAt 管骨骼动作回基础姿态。
 * 三者同源，避免「光束没了人还举着」或「动作收了特效还在」。
 */
export function buildCastTimeline(skill, duration, kind = 'melee', beatsOverride = null) {
  const beats = beatsOverride || buildCastBeats(skill, duration, kind);
  const lastBeat = beats[beats.length - 1]?.at ?? 0.3;
  const D = beats[0]?.clip && skill.comboClips ? lastBeat + 0.45 : Math.max(0.6, Number(duration) || 1.8);
  const beamLife = Number(skill?.beam?.duration) || 0;
  const fxLife = beamLife || Number(skill?.fxLife) || defaultFxLife(kind);
  const fxEnd = lastBeat + fxLife;
  const endPolicy = skill?.endPolicy || defaultEndPolicy(kind);
  // 收势点（秒）：align 对齐最后一段特效结束；projectile 出射后短暂收势，飞行体继续飞；
  // auto 让骨骼动作自然播完。grace 是收势余量，避免姿态正好卡在特效末帧。
  // 2026-12-10：再叠加 recoverPct（至少播到 clip 的百分之多少），避免长动作在命中后
  // 立刻被切回站姿。默认只对 melee/heal 生效，弓/光束/飞行体仍走各自的短收势。
  // 光束招（玲珑 6 圣光裁决 / 银凛星陨箭）不再留 0.18s 余量：用户口径是
  // 「动作要在技能特效消失的那一帧收势」，所以 recoverAt 直接对齐 fxEnd。
  const grace = kind === 'beam' ? 0 : 0.18;
  const defaultRecoverPct = kind === 'melee'
    ? (skill?.type === 'magic' ? 0.72 : 0.62)
    : (kind === 'heal' ? 0.8 : 0);
  const recoverPct = Number(skill?.recoverPct) > 0
    ? Math.min(1, Number(skill.recoverPct))
    : defaultRecoverPct;
  let recoverAt = endPolicy === CAST_END.AUTO
    ? D
    : Math.max(0.6, (endPolicy === CAST_END.ALIGN ? fxEnd : lastBeat) + grace);
  if (recoverPct > 0) recoverAt = Math.max(recoverAt, Math.min(D, D * recoverPct));
  if (skill?.type === 'guard') recoverAt = Math.max(recoverAt, Number(skill.guard) || 0);
  return {
    beats,
    duration: D,
    lastBeat,
    fxLife,
    fxEnd,
    recoverAt: Math.max(recoverAt, lastBeat + 0.06),
    endPolicy,
    // castLock = 事件/技能节奏锁（多久才能接下一招）；moveLock = 移动锁（到收势点为止）。
    castLock: castLockSeconds(beats, D),
    moveLock: Math.max(recoverAt, castLockSeconds(beats, D)),
  };
}

/**
 * 施法锁定窗口（秒）：锁到最后一刀挥完再留 0.18s 收势，
 * 不锁整段动画——后面的慢收尾锁住会让操作发黏。
 */
export function castLockSeconds(beats, duration) {
  const last = beats[beats.length - 1]?.at ?? 0.3;
  return Math.min(Math.max(0.6, Number(duration) || 1.8), last + 0.18);
}

/** 从 AnimationAction 读当前动作时钟；拿不到时返回 null，交给调用方用累加时间兜底。 */
export function actionTime(rig) {
  const a = rig?.current;
  if (!a || typeof a.time !== 'number') return null;
  return a.time;
}
