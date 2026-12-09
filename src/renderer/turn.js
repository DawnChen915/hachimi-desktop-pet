// 立体转身控制：彻底替代把 2D 图压成一条线的纸片翻面（scaleX: 1 → 0 → -1）。
// 优先级：
//   1. 已导入专属 turn 逐帧动画：直接正播（左→右）或倒播（右→左）；
//   2. 利用已常驻内存的 sitdown 动画做 3D 过门：播放 0→13 帧（转头看镜头+眨眼）→ 对称正脸处换向 → 13→0 帧转到另一侧；
//   3. 空中反弹或无过渡动画：弹性急转（保持 |sx| >= 0.84，绝不压成纸片）。
// 不依赖 DOM / Electron，方便单独测试。

export const SITDOWN_TURN_PEAK = 13; // sitdown.webp 里最对称的正脸过门帧索引

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

/** 根据当前姿势和可用素材决定采用哪种转身方式 */
export function startTurn({ poseName, fromFacing, toFacing, hasTurnClip = false, turnDuration = 0.65, hasSitdown = false }) {
  if (poseName !== 'air' && hasTurnClip) {
    const duration = poseName === 'run' ? Math.min(turnDuration, 0.26) : Math.min(turnDuration, 0.48);
    return { mode: 'clip', from: fromFacing, to: toFacing, t: 0, duration };
  }
  if (poseName !== 'air' && hasSitdown) {
    const duration = poseName === 'run' ? 0.18 : 0.34;
    return { mode: 'sitdown', from: fromFacing, to: toFacing, t: 0, duration };
  }
  return { mode: 'snap', from: fromFacing, to: toFacing, t: 0, duration: 0.14 };
}

/**
 * 采样当前转身进度对应的帧、镜像朝向和弹性变形。
 * 保证返回的 flip 永远是 +1 或 -1，sx 永远 >= 0.84（永不压扁成纸片）。
 */
export function sampleTurn(turn, clipMeta) {
  const p = clamp(turn.t / Math.max(turn.duration, 1e-4), 0, 1);
  if (turn.mode === 'clip' && clipMeta) {
    const n = clipMeta.frames;
    const idx = Math.min(n - 1, Math.floor(p * n));
    const frame = turn.from < turn.to ? idx : n - 1 - idx;
    return { clipName: 'turn', frame, flip: 1, sx: 1, sy: 1, bob: 0, tilt: 0 };
  }
  if (turn.mode === 'sitdown' && clipMeta) {
    const peak = Math.min(SITDOWN_TURN_PEAK, clipMeta.frames - 1);
    const arc = Math.sin(Math.PI * p);
    const dir = Math.sign(turn.to - turn.from);
    if (p < 0.5) {
      const frame = Math.round(p * 2 * peak);
      return { clipName: 'sitdown', frame, flip: -turn.from, sx: 1, sy: 1, bob: -2 * arc, tilt: dir * 1.4 * arc };
    }
    const frame = Math.round((1 - p) * 2 * peak);
    return { clipName: 'sitdown', frame, flip: -turn.to, sx: 1, sy: 1, bob: -2 * arc, tilt: dir * 1.4 * arc };
  }
  // 弹性急转（空中撞墙或无过渡片段兜底）
  const arc = Math.sin(Math.PI * p);
  return {
    clipName: null,
    frame: 0,
    flip: -turn.to,
    sx: 1 - 0.16 * arc,
    sy: 1 + 0.08 * arc,
    bob: -3 * arc,
    tilt: turn.to * 4 * arc,
  };
}
