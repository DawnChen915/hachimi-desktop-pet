// 渲染进程：按主进程给的姿势画猫。有逐帧动画（assets/clips）的姿势播动画（按需 LRU 载入），
// 没有的用单张图加程序动画让它“活”起来；
// 侧身掉头走 3D 立体过门转身（不压成纸片）；鼠标在附近时视线/身子轻轻跟着偏；
// 判断鼠标是否在猫身上（决定窗口要不要点击穿透）；处理拖动、长按揉脸、滚轮、点击和摸头；放特效和声音。

import {
  initAssets,
  getClipMeta,
  getClip,
  prefetchClip,
  getSprite,
  getFrontHeight,
  clipFrameRect,
  clipFrameMask,
  isOpaqueAt,
} from './sprites.js';
import { startTurn, sampleTurn } from './turn.js';
import * as effects from './effects.js';
import * as sound from './sound.js';

const FOOT_MARGIN = 2; // 脚底离窗口底边的距离，窗口底边贴着任务栏上沿
const DRAG_THRESHOLD = 4; // 按下后移动超过这么多像素才算拖动，否则算单击/长按揉脸
const SQUISH_HOLD_MS = 400; // 按住猫不动这么久进入揉脸/捏团子
const WHEEL_THROTTLE_MS = 70; // 滚轮撸猫节流间隔
const BREATH_PERIOD = 3.2; // 秒
const WALK_CYCLE_HZ = 1.8; // 走路时每秒的步伐周期（每个周期颠两下）

// 设定图里第二行（表情）和第三行（动作）画得比第一行（三视图）小，这里放大回同一比例。
// 数值是把各姿势并排比对头和身体大小后定的。
const ROW_SCALE = { 1: 1, 2: 1.25, 3: 2.05 };

// 语义姿势 → 用哪张图、怎么动。facesLeft 表示原图朝左，朝右时要镜像。
// pop：切换到这个姿势时“弹一下”的力度，让换图不那么生硬。
// once：一次性动作，同一个动作连做两次要从头再来。
// 有同名逐帧动画时用动画代替单张图，程序动画换成 clipAnim（默认不加，动画里已经有了）。
// clip + reverse：借用别的动画倒着播（站起来 = 坐下倒着播）。
// smooth：过渡动作，最后一帧就是下一个姿势，接下一个姿势时不用再弹一下。
// face：不按朝向镜像的姿势里，脸转向哪边（1 右、-1 左），喷鼻气这类特效跟着放。
const POSES = {
  sit: { sprite: 'front', row: 1, anim: 'breathe', pop: 0.8 },
  look: { sprite: 'side', row: 1, anim: 'breathe', facesLeft: true, pop: 0.8 },
  walk: { sprite: 'walk', row: 3, anim: 'walk', facesLeft: true },
  held: { sprite: 'front', row: 1, anim: 'dangle', clipAnim: 'dangle' }, // 被拎着甩的摆动是物理效果，有动画也要
  air: { sprite: 'jump', row: 3, anim: 'air', facesLeft: true, clipAnim: 'air' },
  drowsy: { sprite: 'front', row: 1, anim: 'drowsy' },
  yawn: { sprite: 'front_yawn', row: 1, anim: 'yawn', pop: 0.6, once: true },
  sleep: { sprite: 'sleep', row: 2, anim: 'sleep', zzz: true, pop: 1.6 },
  stretch: { sprite: 'stretch', row: 3, anim: 'stretch', facesLeft: true, pop: 0.8, once: true },
  groom: { sprite: 'front', row: 1, anim: 'groom', pop: 0.6 },
  // 互动（第 4 步及鼠标互动增强）。pop 为负表示弹一下时往上拉长（吓一跳、开心）
  happy: { sprite: 'front_happy', row: 1, anim: 'happy', pop: -1.4, once: true },
  curious: { sprite: 'front_curious', row: 1, anim: 'curious', pop: -0.6 },
  paw: { sprite: 'front_curious', row: 1, anim: 'paw', facesLeft: true, pop: -0.8, once: true },
  nuzzle: { sprite: 'front_happy', row: 1, anim: 'nuzzle', hearts: true, pop: 0.6, once: true, loop: 'purr' },
  squish: { sprite: 'front_happy', row: 1, anim: 'squish', pop: 1.0, loop: 'purr' },
  surprised: { sprite: 'front_surprised', row: 1, anim: 'surprised', pop: -2.4, once: true },
  angry: { sprite: 'front_angry', row: 1, anim: 'angry', pop: 1.4, once: true },
  petted: { sprite: 'front_happy', row: 1, anim: 'purr', hearts: true, pop: 0.6, loop: 'purr' }, // loop：持续的声音
  eat: { sprite: 'front_happy', row: 1, anim: 'chew', pop: 0.6 },
  run: { sprite: 'run', row: 3, anim: 'run', facesLeft: true },
  crouch: { sprite: 'play', row: 3, anim: 'crouch', facesLeft: true, pop: 0.6 },
  // 背视图：生闷气、回头哼一声（回头时脸转向右边）
  pout: { sprite: 'back', row: 1, anim: 'breathe', pop: 0.6 },
  refuse: { sprite: 'back', row: 1, anim: 'breathe', pop: 0.8, once: true, face: 1 },
  dizzy: { sprite: 'front', row: 1, anim: 'dizzy', pop: 1.2, once: true },
  // 过渡动作：只在有动画时才会用到（见 brain.js 的 transitionBefore）
  sitdown: { sprite: 'front', row: 1, anim: 'breathe', once: true, smooth: true },
  standup: { clip: 'sitdown', reverse: true, sprite: 'side', row: 1, anim: 'breathe', facesLeft: true, once: true, smooth: true },
  liedown: { sprite: 'sleep', row: 2, anim: 'sleep', once: true, smooth: true },
  getup: { clip: 'liedown', reverse: true, sprite: 'front', row: 1, anim: 'breathe', once: true, smooth: true },
  // 屏幕互动（第四面墙）：均已配备专属 3D 逐帧动画（climb / slide / rub / scratch / peek / tap），
  // 播放真实动画时不叠加多余程序摇晃，保留精微贴屏光效（爪光、敲屏波纹、轻柔腮红）
  climb: { sprite: 'front', row: 1, anim: 'climb', overlay: 'climb', pop: 0.3 },
  slide: { sprite: 'front_surprised', row: 1, anim: 'slide', overlay: 'slide', pop: -0.4 },
  rub: { sprite: 'front_happy', row: 1, anim: 'rub', overlay: 'rub', hearts: true, pop: 0.4, loop: 'purr' },
  scratch: { sprite: 'front_angry', row: 1, anim: 'scratch', overlay: 'scratch', pop: 0.8, once: true },
  peek: { sprite: 'front_curious', row: 1, anim: 'peek', facesRight: true, pop: 0.3 },
  tap: { sprite: 'front_curious', row: 1, anim: 'tap', overlay: 'tap', pop: 0.3, once: true },
  press: { sprite: 'front_curious', row: 1, anim: 'breathe', pop: 0.3 },
  knead: { sprite: 'front_happy', row: 1, anim: 'purr', hearts: true, pop: 0.4, loop: 'purr' },
};

// 这些清醒正面姿势会在鼠标靠近时顺着鼠标方向微微偏头/倾身
const LOOK_POSES = new Set(['sit', 'curious', 'drowsy', 'groom', 'happy', 'paw']);
// 只有真正的侧身姿势（走/跑/张望/蹲/伸懒腰/腾空）掉头时才走转身模块；paw 属于正面朝向镜像挥爪
const SIDE_TURN_POSES = new Set(['walk', 'run', 'look', 'crouch', 'stretch', 'air']);

function clipNameFor(poseName) {
  if (getClipMeta(poseName)) return poseName;
  return POSES[poseName]?.clip ?? poseName;
}

/** 这个姿势的逐帧动画元数据（没有就是 undefined） */
function clipMetaFor(poseName) {
  return getClipMeta(clipNameFor(poseName));
}

// 有逐帧动画时，特效和声音要等动画演到那一刻再出来（秒，从动作开始算），
// 比如吓一跳的惊吓线等猫蹦起来、哈气等嘴张开。没写的马上出来；没有动画的姿势也马上出来。
const CLIP_CUES = {
  happy: { meow: 0.35, hearts: 0.4 },
  surprised: { yelp: 0.25, shock: 0.27 },
  angry: { anger: 0.4, hiss: 0.45 },
  yawn: { yawn: 0.8 },
  eat: { nom: 0.5 },
  refuse: { huff: 1.45 }, // 回过头来，鼻子一翘的那一下
  dizzy: { dizzy: 0.1 },
  curious: { curious: 0.25 },
  paw: { trill: 0.35, paw: 0.55 }, // 抬爪挥拍高点时弹出爪影星光
  nuzzle: { trill: 0.25, hearts: 0.45 },
  scratch: { anger: 0.2, hiss: 0.35 },
};
const THUD_FROM = 1000; // 落地速度（DIP/秒）超过这个才“咚”一声（双击原地跳落地约 900，不算）

// 摸头的判定：最近 STROKE_WINDOW 秒里，鼠标在猫身上走过的路程够长、来回折返够多次、又不太快
const STROKE_WINDOW = 1.2;
const STROKE_MIN_PATH = 180;
const STROKE_MIN_TURNS = 2;
const STROKE_MAX_SPEED = 1400; // DIP/秒，晃得比这快就不是摸，是在逗它
const STROKE_SEND_EVERY = 0.15;

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const body = document.body;

let catHeight = 150; // 由主进程通过 pet:config 下发（默认 150px，随体型缩放变化）
let clickThrough = false; // 专注穿透模式：为 true 时不响应鼠标悬停、点击和摸头
let dpr = 0;
let winW = 0;
let winH = 0;
let state = { pose: 'sit', facing: -1, seq: 0, lx: 0, ly: 0 };
let poseChanged = true;
let afterTransition = false; // 刚播完一个过渡动作，新姿势接得上，不用再弹一下
let view = null; // 当前画的那一帧：哪张图的哪一块、脚底锚点、缩放、透明度表
let catMatrix = null; // 图片像素坐标 → 窗口坐标，画图和点击判定共用

let active = true; // 窗口可见时为 true；藏起来时暂停 rAF
let rafId = 0;
let dirty = true; // 需要重绘标记
let lastRenderKey = '';
let hadParticles = false;

let flip = 1; // 实际显示的水平朝向（始终为 +1 或 -1，绝不再走 0 压成纸片）
let shownFacing = -1; // 当前画面上已呈现的朝向，用来检测侧身掉头
let prevFacesLeft = false; // 上一个姿势是否侧身，跨侧身动作换向（如 look → walk）也走立体转身
let turnAnim = null; // 立体转身动画状态，见 turn.js
let clipWaitTime = 0; // 等非 pinned 动画异步解码的时长（通常仅 10~25ms）
let walkPhase = 0;
let poseTime = 0; // 当前姿势已经持续了多久（秒），一次性动作（打哈欠、伸懒腰）按它播放
let clipTime = 0; // 动画播到了哪儿（秒）；走路时按速度调快慢，所以和 poseTime 分开算
let lookX = 0; // 平滑后的视线引导（-1~1）
let lookY = 0;
let catRect = null; // 当前那张图在窗口里的位置（不含程序动画的变形），特效以它定位
let lastT = 0;
let lastScreenX = null;
let cues = []; // 等着出来的特效和声音 { at, fire }，at 是从当前动作开始算的秒数
let winVx = 0; // 窗口水平速度（被拎着甩的时候用来算晃荡）

let ignoring = true; // 与主进程初始状态一致：默认点击穿透
let press = null; // 按下时的屏幕坐标
let dragging = false;
let squishing = false; // 正在长按揉脸
let squishTimer = null;
let grab = null; // 被拎住的点（窗口坐标），晃荡时绕它转
let lastMouse = null; // 最近一次鼠标的屏幕坐标
const strokeTrail = []; // 鼠标在猫身上移动的轨迹 { t, x, y }（屏幕坐标）
let lastStrokeSent = 0;
let lastWheelSent = 0;

// 弹簧：squash > 0 时被压扁（单击、落地），swing 是被拎着时的摆角（度）
const squash = { value: 0, velocity: 0 };
const swing = { value: 0, velocity: 0 };

function resize() {
  dpr = window.devicePixelRatio || 1;
  winW = innerWidth;
  winH = innerHeight;
  canvas.width = Math.round(winW * dpr);
  canvas.height = Math.round(winH * dpr);
  dirty = true;
}

function setIgnore(ignore) {
  if (clickThrough) ignore = true;
  body.classList.toggle('over-cat', !ignore);
  if (ignore === ignoring) return;
  ignoring = ignore;
  window.pet.setIgnoreMouse(ignore);
}

function hitTest(x, y) {
  if (clickThrough || !catMatrix || !view) return false;
  const p = catMatrix.inverse().transformPoint(new DOMPoint(x, y));
  // 先用这一帧猫的紧密外框快速排除，鼠标路过空白边角时不触发昂贵的透明度采样
  const [bx0, by0, bx1, by1] = view.box;
  if (p.x < bx0 || p.x >= bx1 || p.y < by0 || p.y >= by1) return false;
  return isOpaqueAt(view.mask(), p.x, p.y);
}

/** 单张图：脚底在图片底边正中 */
function spriteView(pose) {
  const sp = getSprite(pose.sprite);
  if (!sp) return null;
  const row = sp.name === pose.sprite ? pose.row : 1;
  return {
    id: `s:${sp.name}`,
    img: sp.img, sx: 0, sy: 0, w: sp.w, h: sp.h, ax: sp.w / 2, ay: sp.h,
    scale: (catHeight / getFrontHeight()) * ROW_SCALE[row],
    facesLeft: sp.name === pose.sprite ? !!pose.facesLeft : false,
    box: [0, 0, sp.w, sp.h],
    mask: () => sp.mask,
  };
}

/** 逐帧动画的第 k 帧：脚底锚点和统一尺寸由导入工具算好 */
function clipView(clip, k) {
  const { sx, sy } = clipFrameRect(clip, k);
  return {
    id: `c:${clip.name}:${k}`,
    img: clip.img, sx, sy, w: clip.cellW, h: clip.cellH, ax: clip.anchorX, ay: clip.anchorY,
    scale: catHeight / clip.unit,
    facesLeft: clip.facesLeft,
    box: clip.boxes?.[k] ?? [0, 0, clip.cellW, clip.cellH], // 这一帧里猫的外框
    mask: () => clipFrameMask(clip, k),
  };
}

/**
 * 动画播放速度。走路、跑步的动画量过爪子踩地的速度（groundSpeed，单位/秒），
 * 按猫在屏幕上的实际速度播快一点或慢一点，脚就踩在地上不打滑。
 */
function clipRate(clip) {
  if (clip.name === 'climb' && !state.speed) return 0.22; // 爬到高处悬停张望时放缓喘口气
  if (!clip.groundSpeed || !state.speed) return 1;
  return clamp(state.speed / (clip.groundSpeed * catHeight), 0.5, 2);
}

function springStep(s, target, stiffness, damping, dt) {
  s.velocity += (stiffness * (target - s.value) - damping * s.velocity) * dt;
  s.value += s.velocity * dt;
  // 弹簧接近静止时归零，避免微浮点震荡一直触发重绘
  if (Math.abs(target - s.value) < 1e-4 && Math.abs(s.velocity) < 1e-4) {
    s.value = target;
    s.velocity = 0;
  }
}

function dampTo(cur, target, rate, dt) {
  const next = cur + (target - cur) * Math.min(1, rate * dt);
  return Math.abs(target - next) < 1e-3 ? target : next;
}

function clamp(v, lo, hi) {
  return Math.min(Math.max(v, lo), hi);
}

/** 0→1→0 的平滑包络，用来播放一次性动作。p 是进度 0~1 */
function envelope(p) {
  return Math.sin(Math.PI * clamp(p, 0, 1));
}

function smoothstep(p) {
  const x = clamp(p, 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * 鼠标在猫身上移动时调用，判断是不是在“摸头”：来回轻晃，而不是一划而过或者疯狂乱甩。
 * 判定为摸头时，每隔一小段时间告诉主进程一次。
 */
function trackStroke(e, overCat) {
  if (press || clickThrough) {
    strokeTrail.length = 0;
    return;
  }
  // 偶尔滑出猫的轮廓（比如尾巴和后背之间的空隙）不算中断，旧的点会按时间自然过期
  if (!overCat) return;
  const t = performance.now() / 1000;
  strokeTrail.push({ t, x: e.screenX, y: e.screenY });
  while (strokeTrail.length && t - strokeTrail[0].t > STROKE_WINDOW) strokeTrail.shift();

  let path = 0;
  let recent = 0;
  const turns = { x: 0, y: 0 };
  const lastSign = { x: 0, y: 0 };
  for (let i = 1; i < strokeTrail.length; i++) {
    const a = strokeTrail[i - 1];
    const b = strokeTrail[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    path += d;
    if (t - b.t < 0.3) recent += d;
    for (const axis of ['x', 'y']) {
      const delta = b[axis] - a[axis];
      if (Math.abs(delta) < 1.5) continue;
      const sign = Math.sign(delta);
      if (lastSign[axis] && sign !== lastSign[axis]) turns[axis]++;
      lastSign[axis] = sign;
    }
  }
  const stroking =
    path > STROKE_MIN_PATH && Math.max(turns.x, turns.y) >= STROKE_MIN_TURNS && recent / 0.3 < STROKE_MAX_SPEED;
  if (stroking && t - lastStrokeSent > STROKE_SEND_EVERY) {
    lastStrokeSent = t;
    window.pet.stroke();
  }
}

function scheduleNextFrame() {
  if (!active || rafId) return;
  rafId = requestAnimationFrame(frame);
}

function pauseLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  sound.setLoop('purr', false);
}

function frame(t) {
  rafId = 0;
  if (!active) return;

  if (window.devicePixelRatio !== dpr || innerWidth !== winW || innerHeight !== winH) resize();
  const dt = lastT ? Math.min((t - lastT) / 1000, 0.05) : 0;
  lastT = t;
  const time = t / 1000;

  const poseName = POSES[state.pose] ? state.pose : 'sit';
  const pose = POSES[poseName];
  const clipName = clipNameFor(poseName);
  const keep = new Set([clipName]);
  if (state.next) keep.add(state.next);
  const clip = getClip(clipName, keep);
  const hasMeta = Boolean(getClipMeta(clipName));

  // 非 pinned 动画首次切入时异步解码只需十几毫秒（不到 15fps 的一帧），
  // 已有画面时短暂保持上一帧，避免闪一下单张兜底图
  if (hasMeta && !clip && view && clipWaitTime < 0.25) {
    clipWaitTime += dt;
    scheduleNextFrame();
    return;
  }
  clipWaitTime = 0;

  poseTime = poseChanged ? 0 : poseTime + dt;
  if (clip) {
    clipTime = poseChanged ? 0 : clipTime + dt * clipRate(clip);
    const k = Math.floor(clipTime * clip.fps);
    const i = clip.loop ? k % clip.frames : Math.min(k, clip.frames - 1);
    view = clipView(clip, pose.reverse ? clip.frames - 1 - i : i);
  } else {
    view = spriteView(pose);
  }
  if (!view) {
    scheduleNextFrame();
    return;
  }

  let sx = 1;
  let sy = 1;
  let bob = 0;
  let tilt = 0; // 度
  let shakeX = 0; // 左右发抖
  let pivot = null; // null 表示绕脚底转

  // 朝向与立体转身：侧身同姿势或跨侧身姿势（如 look → walk）掉头时走 3D 立体转身，永不压成纸片；
  // facesRight（如 peek 原图扒在左侧边向右探头）在右边偷看（facing = -1）时自动水平镜像贴齐右边框
  const targetFlip = pose.facesRight ? state.facing : view.facesLeft ? -state.facing : 1;
  const isSideTurn = SIDE_TURN_POSES.has(poseName);
  if (poseChanged) {
    const crossSideTurn = prevFacesLeft && isSideTurn && state.facing !== shownFacing;
    if (crossSideTurn) {
      const turnClip = getClip('turn', keep);
      const sitdownClip = getClip('sitdown', keep);
      turnAnim = startTurn({
        poseName,
        fromFacing: shownFacing,
        toFacing: state.facing,
        hasTurnClip: Boolean(turnClip),
        turnDuration: turnClip?.duration ?? 0.65,
        hasSitdown: Boolean(sitdownClip),
      });
    } else {
      turnAnim = null;
      flip = targetFlip;
    }
    shownFacing = state.facing;
    prevFacesLeft = isSideTurn;
    walkPhase = 0;
    swing.value = swing.velocity = 0;
    if (pose.pop && !afterTransition && !crossSideTurn) squash.velocity += pose.pop;
    poseChanged = false;
    dirty = true;
  } else if (isSideTurn && state.facing !== shownFacing) {
    const turnClip = getClip('turn', keep);
    const sitdownClip = getClip('sitdown', keep);
    turnAnim = startTurn({
      poseName,
      fromFacing: shownFacing,
      toFacing: state.facing,
      hasTurnClip: Boolean(turnClip),
      turnDuration: turnClip?.duration ?? 0.65,
      hasSitdown: Boolean(sitdownClip),
    });
    shownFacing = state.facing;
    dirty = true;
  } else if (!isSideTurn) {
    turnAnim = null;
    flip = targetFlip;
    shownFacing = state.facing;
  }

  let turnOverlay = false;
  if (turnAnim) {
    turnAnim.t += dt;
    if (turnAnim.t >= turnAnim.duration) {
      turnAnim = null;
      flip = targetFlip;
      dirty = true;
    } else {
      const turnClip = turnAnim.mode === 'clip' ? getClip('turn', keep) : turnAnim.mode === 'sitdown' ? getClip('sitdown', keep) : null;
      const sample = sampleTurn(turnAnim, turnClip);
      flip = sample.flip;
      sx *= sample.sx;
      sy *= sample.sy;
      bob += sample.bob;
      tilt += sample.tilt;
      if (sample.clipName && turnClip) {
        view = clipView(turnClip, sample.frame);
        turnOverlay = true;
      }
    }
  } else {
    flip = targetFlip;
  }

  const anim = turnOverlay ? undefined : clip ? pose.clipAnim : pose.anim;
  const scale = view.scale;

  // 窗口自身的水平速度（平滑一下，去掉抖动）
  if (lastScreenX !== null && dt > 0) {
    winVx += ((window.screenX - lastScreenX) / dt - winVx) * 0.25;
  }
  lastScreenX = window.screenX;

  switch (anim) {
    case 'breathe': {
      const b = Math.sin((time * 2 * Math.PI) / BREATH_PERIOD);
      sy *= 1 + 0.018 * b;
      sx *= 1 - 0.01 * b;
      break;
    }
    case 'walk': {
      walkPhase += dt * 2 * Math.PI * WALK_CYCLE_HZ;
      const stepUp = Math.abs(Math.sin(walkPhase));
      bob += -2.5 * stepUp;
      tilt += 1.5 * Math.sin(walkPhase);
      sy *= 1 + 0.015 * stepUp;
      sx *= 1 - 0.01 * stepUp;
      break;
    }
    case 'air':
      sy *= 1.03;
      sx *= 0.98;
      break;
    case 'drowsy': {
      // 犯困：身子慢慢往下沉，然后猛地一下“醒”回来，反复
      const u = (poseTime % 2.2) / 2.2;
      const sink = u < 0.82 ? smoothstep(u / 0.82) : 1 - smoothstep((u - 0.82) / 0.18);
      const b = Math.sin((time * 2 * Math.PI) / 4);
      sy *= 1 - 0.04 * sink + 0.01 * b;
      sx *= 1 + 0.012 * sink;
      break;
    }
    case 'yawn': {
      // 打哈欠（2.6 秒）：先微微一缩，再慢慢把身子抻高，最后放松
      const crouch = envelope(poseTime / 0.5) * (poseTime < 0.5 ? 1 : 0);
      const reach = envelope((poseTime - 0.35) / 2.1);
      sy *= 1 - 0.03 * crouch + 0.07 * reach;
      sx *= 1 + 0.015 * crouch - 0.03 * reach;
      break;
    }
    case 'sleep': {
      // 睡觉：又慢又深的呼吸
      const b = Math.sin((time * 2 * Math.PI) / 4.2);
      sy *= 1 + 0.028 * b;
      sx *= 1 - 0.012 * b;
      break;
    }
    case 'stretch': {
      // 伸懒腰（2.4 秒）：身子往前拉长、压低，再收回
      const e = envelope(poseTime / 2.4);
      sx *= 1 + 0.09 * e;
      sy *= 1 - 0.05 * e;
      break;
    }
    case 'groom': {
      // 舔毛洗脸：节奏性地低头舔两下、抬头整整毛
      const u = (poseTime % 2.0) / 2.0;
      const dip = envelope(u / 0.65) * (u < 0.65 ? 1 : 0);
      const lick = dip * Math.sin(time * 2 * Math.PI * 3.5);
      sy *= 1 - 0.04 * dip + 0.012 * lick;
      sx *= 1 + 0.02 * dip;
      tilt += -4.5 * dip + 1.8 * lick;
      break;
    }
    case 'happy': {
      // 开心地原地蹦两下
      const hop = poseTime < 0.9 ? Math.abs(Math.sin((Math.PI * poseTime) / 0.45)) : 0;
      const b = Math.sin((time * 2 * Math.PI) / BREATH_PERIOD);
      bob += -7 * hop;
      sy *= 1 + 0.018 * b + 0.03 * hop;
      sx *= 1 - 0.01 * b;
      break;
    }
    case 'curious': {
      // 好奇歪头盯鼠标：灵动歪头 + 轻快警觉呼吸
      const sway = Math.sin(poseTime * 2.1);
      tilt += state.facing * 4.5 + 2.2 * sway;
      sy *= 1.015 + 0.014 * Math.sin((time * 2 * Math.PI) / 2.4);
      sx *= 0.99 - 0.008 * Math.sin((time * 2 * Math.PI) / 2.4);
      break;
    }
    case 'paw': {
      // 伸爪轻拍两下：朝鼠标方向前探轻蹦
      const b1 = poseTime >= 0.06 && poseTime < 0.42 ? envelope((poseTime - 0.06) / 0.36) : 0;
      const b2 = poseTime >= 0.46 && poseTime < 0.84 ? envelope((poseTime - 0.46) / 0.38) : 0;
      const bat = b1 + 0.85 * b2;
      const dir = state.facing || 1;
      shakeX += dir * 9 * bat;
      tilt += dir * 8.5 * bat;
      bob += -4.5 * bat;
      sy *= 1 + 0.04 * bat;
      sx *= 1 - 0.02 * bat;
      break;
    }
    case 'nuzzle': {
      // 久摸后撒娇蹭蹭：左右慢摇蹭脑袋
      const e = envelope(poseTime / 1.8);
      const rub = Math.sin(poseTime * Math.PI * 2.2) * e;
      tilt += 7.5 * rub;
      shakeX += 5 * rub;
      sy *= 0.96 + 0.015 * Math.abs(rub);
      sx *= 1.035 - 0.01 * Math.abs(rub);
      break;
    }
    case 'squish': {
      // 长按揉脸/捏团子：软糯压扁 + 呼噜轻晃
      const pulse = Math.sin(time * 2 * Math.PI * 2.4);
      sy *= 0.84 + 0.018 * pulse;
      sx *= 1.14 - 0.018 * pulse;
      tilt += 2.6 * Math.sin(time * 4.5);
      break;
    }
    case 'surprised':
      // 吓得一蹦
      bob += -12 * envelope(poseTime / 0.35);
      sy *= 1.02;
      break;
    case 'angry':
      // 气得发抖，身子鼓起来
      shakeX += poseTime < 0.8 ? 1.6 * Math.sin(time * 70) : 0;
      sx *= 1.03;
      sy *= 0.985 + 0.01 * Math.sin((time * 2 * Math.PI) / 1.2);
      break;
    case 'purr': {
      // 被摸：眯眼享受，身子轻轻左右摇，呼噜呼噜地微微震动
      const purr = 0.005 * Math.sin(time * 2 * Math.PI * 22);
      tilt += 2.5 * Math.sin(time * 2 * Math.PI * 0.6);
      sy *= 0.985 + purr;
      sx *= 1.01 - purr;
      break;
    }
    case 'dizzy': {
      // 摔晕（没有动画时）：身子绕小圈晃，越晃越轻，最后甩甩头
      const fade = 1 - smoothstep(poseTime / 2);
      tilt += 5 * fade * Math.sin(time * 2 * Math.PI * 1.4);
      shakeX += 3 * fade * Math.cos(time * 2 * Math.PI * 1.4);
      if (poseTime > 1.8 && poseTime < 2.1) shakeX += 1.5 * Math.sin(time * 60);
      break;
    }
    case 'chew': {
      const c = Math.abs(Math.sin(time * 2 * Math.PI * 2.5));
      sy *= 1 - 0.02 * c;
      sx *= 1 + 0.01 * c;
      break;
    }
    case 'run': {
      // 奔跑：步子更快、颠得更高，身子往前倾
      walkPhase += dt * 2 * Math.PI * 3.2;
      const stepUp = Math.abs(Math.sin(walkPhase));
      bob += -4 * stepUp;
      tilt += 3 * state.facing + 2 * Math.sin(walkPhase);
      sy *= 1 + 0.025 * stepUp;
      sx *= 1 - 0.015 * stepUp;
      break;
    }
    case 'crouch': {
      // 蹲低瞄准，屁股扭扭
      const w = Math.sin(time * 2 * Math.PI * 5);
      sy *= 0.95 + 0.012 * w;
      sx *= 1.03 - 0.008 * w;
      tilt += 1.2 * w;
      break;
    }
    case 'dangle': {
      // 被拎着：往右甩时身体落在后面（向左摆）；拎太久会加速蹬腿抗议
      const wiggle = state.struggling ? 6.5 * Math.sin(time * 14) : 2 * Math.sin(time * 1.7);
      const target = clamp(winVx * 0.02, -28, 28) + wiggle;
      springStep(swing, target, 60, 6, dt);
      tilt += swing.value;
      pivot = grab;
      sy *= state.struggling ? 1.055 + 0.018 * Math.sin(time * 18) : 1.04;
      sx *= 0.98;
      if (state.struggling) bob += 2 * Math.sin(time * 18);
      break;
    }
    case 'climb': {
      // 爬屏幕：speed > 0 时左右爪交替发力往上蹬，一伸一缩；到顶悬停时轻轻晃动张望
      const wallLean = state.wall === 'left' ? -5.5 : state.wall === 'right' ? 5.5 : 0;
      if ((state.speed ?? 0) > 0) {
        const step = Math.sin(poseTime * Math.PI * 2 * 1.45);
        const reach = Math.abs(step);
        sy *= 1.02 + 0.055 * reach;
        sx *= 0.96 - 0.022 * reach;
        tilt += wallLean + 6.0 * step;
        shakeX += 3.2 * step;
        bob += -3.5 * reach;
      } else {
        const sway = Math.sin(time * 2.5);
        sy *= 1.035 + 0.015 * Math.sin(time * 2.1);
        sx *= 0.975;
        tilt += wallLean + 2.8 * sway;
      }
      break;
    }
    case 'slide': {
      // 贴屏滑落：身子略微拉长，带滑稽的玻璃摩擦微振
      const squeak = Math.sin(poseTime * 11);
      sy *= 1.065 + 0.025 * squeak;
      sx *= 0.935 - 0.015 * squeak;
      shakeX += 1.6 * Math.sin(time * 24);
      tilt += 2.2 * Math.sin(time * 5.5);
      break;
    }
    case 'rub': {
      // 贴屏蹭蹭求撸：靠近玻璃微微放大、软糯压扁脸蛋左右蹭，伴随呼噜微振
      const rub = Math.sin(poseTime * Math.PI * 1.85);
      const press = 0.5 + 0.5 * Math.abs(rub);
      const purr = 0.005 * Math.sin(time * 2 * Math.PI * 22);
      sx *= 1.1 + 0.035 * press - purr;
      sy *= 1.04 - 0.03 * press + purr;
      shakeX += 10.5 * rub;
      tilt += 8.5 * rub;
      bob += 2.5 * press;
      break;
    }
    case 'scratch': {
      // 怒挠屏幕：蓄力发抖 → 0.34s 扑爪猛划第 1 下 → 0.92s 反手猛划第 2 下
      const s1 = poseTime >= 0.28 && poseTime <= 0.62 ? envelope((poseTime - 0.28) / 0.34) : 0;
      const s2 = poseTime >= 0.86 && poseTime <= 1.2 ? envelope((poseTime - 0.86) / 0.34) : 0;
      const coil = poseTime < 0.28 ? 1 : 0;
      if (coil) {
        shakeX += 2.2 * Math.sin(time * 75);
        sy *= 0.94;
        sx *= 1.05;
      } else if (s1 > 0) {
        sx *= 1 + 0.13 * s1;
        sy *= 1 + 0.11 * s1;
        bob += -8 * s1;
        tilt += -11.5 * s1;
        shakeX += -9 * s1;
      } else if (s2 > 0) {
        sx *= 1 + 0.15 * s2;
        sy *= 1 + 0.12 * s2;
        bob += -9 * s2;
        tilt += 11.5 * s2;
        shakeX += 9 * s2;
      } else {
        sx *= 1.03;
        sy *= 0.99;
      }
      break;
    }
    case 'peek': {
      // 屏边偷看：从物理屏幕边缘往里歪着探出半个小脑袋好奇打量
      const dir = state.facing >= 0 ? 1 : -1;
      const gentle = Math.sin(time * 2.1);
      tilt += dir * (22 + 3.2 * gentle);
      shakeX += dir * 3.5 * Math.sin(time * 1.5);
      sy *= 1.01 + 0.015 * gentle;
      sx *= 0.99;
      break;
    }
    case 'tap': {
      // 敲屏幕玻璃：0.35s / 0.90s / 1.45s 节奏性前倾轻敲三下
      const times = [0.35, 0.9, 1.45];
      let k = 0;
      let side = -1;
      for (let i = 0; i < times.length; i++) {
        const p = (poseTime - (times[i] - 0.14)) / 0.36;
        if (p >= 0 && p <= 1) {
          k = envelope(p);
          side = i % 2 === 0 ? -1 : 1;
        }
      }
      sx *= 1.04 + 0.07 * k;
      sy *= 1.04 + 0.05 * k;
      bob += -4.5 * k;
      tilt += side * 5.2 * k;
      break;
    }
  }

  // 视线跟随微倾：清醒的正面姿势在鼠标靠近时会轻轻偏向鼠标方向，抬头仰望
  const wantsLook = LOOK_POSES.has(poseName) && !turnOverlay;
  lookX = dampTo(lookX, wantsLook ? state.lx ?? 0 : 0, 8, dt);
  lookY = dampTo(lookY, wantsLook ? state.ly ?? 0 : 0, 8, dt);
  if (wantsLook && (lookX !== 0 || lookY !== 0)) {
    const gain = poseName === 'curious' ? 1.5 : 1;
    tilt += lookX * 3.0 * gain;
    shakeX += lookX * 2.6 * gain;
    if (lookY < 0) {
      sy *= 1 + -lookY * 0.022;
      sx *= 1 - -lookY * 0.01;
    }
  }

  springStep(squash, 0, 260, 12, dt);
  sy -= squash.value;
  sx += squash.value * 0.6;

  const footX = winW / 2;
  const footY = winH - FOOT_MARGIN;
  let m = new DOMMatrix();
  if (pivot) m = m.translate(pivot.x, pivot.y).rotate(tilt).translate(-pivot.x, -pivot.y);
  m = m.translate(footX + shakeX, footY + bob);
  if (!pivot) m = m.rotate(tilt);
  m = m.scale(flip * sx * scale, sy * scale).translate(-view.ax, -view.ay);
  catMatrix = m;

  // 特效按这一帧里猫的外框定位（不含程序动画的变形）。朝向镜像时外框也左右翻过来
  const [bx0, by0, bx1, by1] = view.box;
  const left = flip >= 0 ? (bx0 - view.ax) * scale : (view.ax - bx1) * scale;
  catRect = { x: footX + left, y: footY + (by0 - view.ay) * scale, w: (bx1 - bx0) * scale, h: (by1 - by0) * scale, cx: footX + shakeX, u: catHeight };
  // 等到时候的特效和声音放出来（按这一帧猫的位置）
  const due = cues.filter((c) => poseTime >= c.at);
  if (due.length) cues = cues.filter((c) => poseTime < c.at);
  for (const c of due) c.fire();
  sound.setLoop('purr', pose.loop === 'purr');
  // 侧身的姿势头在前面，特效（💢、喷鼻子）跟着朝向放；正面的姿势 side 为 0
  const hasParticles = effects.update(dt, pose, catRect, { grumpy: state.grumpy && poseName !== 'angry', side: faceSide() });

  // 按需重绘：高刷屏或 15fps 待机动画里，如果画面、变形、粒子和尺寸都没有变化，就跳过清屏和贴图
  const overlayTick = pose.overlay ? Math.floor(poseTime * 60) : 0;
  const renderKey = `${view.id}|${canvas.width}x${canvas.height}|${Math.round(catHeight)}|${Math.round(flip * 1000)}|${Math.round(sx * 1000)}|${Math.round(sy * 1000)}|${Math.round(bob * 10)}|${Math.round(tilt * 100)}|${Math.round(shakeX * 10)}|${overlayTick}|${pivot ? `${Math.round(pivot.x)},${Math.round(pivot.y)}` : ''}`;
  if (dirty || hasParticles || hadParticles || renderKey !== lastRenderKey) {
    if (view.img && view.img.width !== 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(new DOMMatrix([dpr, 0, 0, dpr, 0, 0]).multiply(m));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(view.img, view.sx, view.sy, view.w, view.h, 0, 0, view.w, view.h);
      if (pose.overlay) {
        effects.drawPoseOverlay(ctx, dpr, pose.overlay, poseTime, catRect, state, {
          dedicated: Boolean(getClipMeta(poseName)),
        });
      }
      effects.draw(ctx, dpr);
      lastRenderKey = renderKey;
      hadParticles = hasParticles;
      dirty = false;
    }
  }

  // 猫在走、窗口在动，鼠标不动也可能从猫身上“滑出去”，每帧补一次判定
  if (!ignoring && !press && lastMouse) {
    setIgnore(!hitTest(lastMouse.sx - window.screenX, lastMouse.sy - window.screenY));
  }

  scheduleNextFrame();
}

// ---------- 鼠标 ----------

window.addEventListener('resize', resize);

// 窗口点击穿透时，鼠标移动仍会被转发过来，所以这里能一直知道鼠标是否停在猫身上。
window.addEventListener('mousemove', (e) => {
  lastMouse = { sx: e.screenX, sy: e.screenY };
  if (press || clickThrough) return;
  const over = hitTest(e.clientX, e.clientY);
  setIgnore(!over);
  trackStroke(e, over);
});

document.documentElement.addEventListener('mouseleave', () => {
  lastMouse = null;
  strokeTrail.length = 0;
  if (!press) setIgnore(true);
});

function clearSquishTimer() {
  if (squishTimer) {
    clearTimeout(squishTimer);
    squishTimer = null;
  }
}

canvas.addEventListener('pointerdown', (e) => {
  if (clickThrough || e.button !== 0 || !hitTest(e.clientX, e.clientY)) return;
  press = { x: e.screenX, y: e.screenY };
  grab = { x: e.clientX, y: e.clientY };
  clearSquishTimer();
  // 按住不动超过 400ms 进入揉脸/捏团子；一动就转成拖拽
  squishTimer = setTimeout(() => {
    squishTimer = null;
    if (press && !dragging) {
      squishing = true;
      window.pet.squishStart();
    }
  }, SQUISH_HOLD_MS);
  // 捕获指针：即使鼠标甩出了窗口，松手事件也会回到这里
  canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (!press || dragging) return;
  if (Math.hypot(e.screenX - press.x, e.screenY - press.y) > DRAG_THRESHOLD) {
    clearSquishTimer();
    if (squishing) {
      squishing = false;
      window.pet.squishEnd();
    }
    dragging = true;
    body.classList.add('dragging');
    window.pet.dragStart();
  }
});

function release(e) {
  if (!press) return;
  clearSquishTimer();
  if (dragging) {
    dragging = false;
    body.classList.remove('dragging');
    window.pet.dragEnd();
  } else if (squishing) {
    squishing = false;
    squash.velocity -= 2.4; // 松手时 Q 弹回弹
    window.pet.squishEnd();
  } else if (e.type === 'pointerup') {
    squash.velocity += 2.2; // 单击：先弹一下给个即时反馈，具体反应由大脑决定
    window.pet.click();
  }
  press = null;
  setIgnore(!hitTest(e.clientX, e.clientY));
}

canvas.addEventListener('pointerup', release);
canvas.addEventListener('lostpointercapture', release);

// 滚轮在猫身上滚动：轻滚顺毛撸猫，快滚挠痒拍鼠标
window.addEventListener(
  'wheel',
  (e) => {
    if (clickThrough || press || !hitTest(e.clientX, e.clientY)) return;
    const now = performance.now();
    if (now - lastWheelSent < WHEEL_THROTTLE_MS) return;
    lastWheelSent = now;
    squash.velocity += 0.85;
    dirty = true;
    window.pet.wheel();
  },
  { passive: true }
);

window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (!clickThrough && hitTest(e.clientX, e.clientY)) window.pet.showMenu();
});

// ---------- 主进程发来的状态 ----------

window.pet.onState((next) => {
  if (next.pose !== state.pose) poseChanged = true;
  else if (next.seq !== state.seq && isOnce(next.pose)) poseChanged = true; // 同一个一次性动作又做了一遍
  if (poseChanged) {
    clipWaitTime = 0;
    cues = cues.filter((c) => c.at === 0); // 换动作了，上一个动作还没等到的就不放了
    // 过渡动作播完了才算接得上；播到一半被打断（比如点了它）照样弹一下
    const prev = clipMetaFor(state.pose);
    afterTransition = Boolean(POSES[state.pose]?.smooth && prev && poseTime >= prev.duration - 0.15);
    dirty = true;
  }
  state = next;
  // 提前预热当前与即将切到的动画，切动作时零等待
  const curClip = clipNameFor(state.pose);
  const keep = new Set([curClip]);
  if (state.next) keep.add(state.next);
  prefetchClip(curClip, keep);
  if (state.next) prefetchClip(state.next, keep);
});

function isOnce(poseName) {
  const clip = clipMetaFor(poseName);
  return clip ? !clip.loop : !!POSES[poseName]?.once;
}

// 特效和声音都先排队，下一帧再放：那时页面已经换到新姿势，位置和时间都按新动作来算。
// 主进程同一帧里先发姿势、后发特效，所以排队时 state.pose 已经是这个特效所属的动作。
window.pet.onFx((fx) => {
  if (fx.type === 'land') {
    // 落得越重压得越扁
    squash.velocity += clamp((fx.speed - 200) / 2200, 0, 1) * 3.2;
    dirty = true;
    // 摔得太重的话，大脑会让它晕一会儿（dizzy），星星跟着那个动作出来
    if (fx.speed > THUD_FROM) cue(0, () => sound.play('thud', clamp((fx.speed - THUD_FROM) / 1500, 0.25, 1)));
    return;
  }
  const key = fx.type === 'sound' ? fx.name : fx.type;
  const at = clipMetaFor(state.pose) ? CLIP_CUES[state.pose]?.[key] ?? 0 : 0;
  if (fx.type === 'sound') cue(at, () => sound.play(fx.name, fx.gain ?? 1));
  else cue(at, () => effects.emit(fx.type, catRect, { side: faceSide(fx.type) }));
});

/** 头朝哪边（1 右、-1 左、0 正面），侧身的特效（💢、喷鼻气、爪拍）跟着放 */
function faceSide(fxType) {
  if (fxType === 'paw') return state.facing || 1;
  if (view?.facesLeft) return state.facing;
  return POSES[state.pose]?.face ?? 0;
}

function cue(at, fire) {
  cues.push({ at, fire });
}

window.pet.onVolume(({ volume, log }) => sound.setVolume(volume, log));

window.pet.onConfig((cfg) => {
  if (Number.isFinite(cfg.catHeight) && cfg.catHeight > 0 && cfg.catHeight !== catHeight) {
    catHeight = cfg.catHeight;
    dirty = true;
  }
  if (Number.isFinite(cfg.opacity)) {
    canvas.style.opacity = String(clamp(cfg.opacity, 0.1, 1));
  }
  if (typeof cfg.clickThrough === 'boolean') {
    clickThrough = cfg.clickThrough;
    if (clickThrough) {
      clearSquishTimer();
      press = null;
      dragging = false;
      squishing = false;
      strokeTrail.length = 0;
      body.classList.remove('dragging', 'over-cat');
      ignoring = true;
    }
  }
});

window.pet.onActive((isActive) => {
  active = Boolean(isActive);
  if (active) {
    lastT = 0;
    dirty = true;
    scheduleNextFrame();
  } else {
    pauseLoop();
  }
});

// ---------- 启动 ----------

async function main() {
  const [assets, sounds] = await Promise.all([
    initAssets({
      onReady: () => {
        dirty = true;
      },
    }),
    sound.loadSounds(),
  ]);
  if (assets.clipNames.length) {
    const mb = (assets.cache.bytes / 1024 / 1024).toFixed(1);
    console.log(`逐帧动画：共 ${assets.clipNames.length} 套，启动常驻 ${assets.cache.count} 套（约 ${mb} MB）`);
  }
  if (sounds.length) console.log(`音效：${sounds.sort().join(', ')}（声音引擎 ${sound.engineState()}）`);
  resize();
  rafId = requestAnimationFrame((t) => {
    lastT = t;
    frame(t);
    window.pet.ready();
  });
}

main().catch((err) => console.error('启动失败:', err));
